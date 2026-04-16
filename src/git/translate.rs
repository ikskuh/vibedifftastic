use std::collections::{HashMap, HashSet};

use super::difftastic::{DifftasticFile, DifftasticSide};
use super::types::*;

/// Convert a difftastic result into our FileDiff type.
///
/// `old_lines` and `new_lines` provide the full file content so we can
/// populate context lines and get the real line text (difftastic only
/// reports the changed spans, not unchanged parts of a line).
pub fn translate_difftastic_file(
    dft: &DifftasticFile,
    file_path: &str,
    old_lines: Option<&[String]>,
    new_lines: Option<&[String]>,
    old_path: Option<&str>,
    status_override: Option<FileStatus>,
) -> FileDiff {
    let status = status_override.unwrap_or(match dft.status.as_str() {
        "created" => FileStatus::Added,
        "deleted" => FileStatus::Deleted,
        _ => FileStatus::Modified,
    });

    if dft.aligned_lines.is_empty() {
        return FileDiff {
            path: file_path.to_string(),
            old_path: old_path.map(String::from),
            status,
            additions: 0,
            deletions: 0,
            is_binary: false,
            error: None,
            chunks: Vec::new(),
        };
    }

    // Build lookup: line_number -> change spans for each side from all chunks.
    let mut lhs_changes: HashMap<u32, Vec<ChangeSpan>> = HashMap::new();
    let mut rhs_changes: HashMap<u32, Vec<ChangeSpan>> = HashMap::new();
    let mut changed_lhs: HashSet<u32> = HashSet::new();
    let mut changed_rhs: HashSet<u32> = HashSet::new();

    for chunk in &dft.chunks {
        for cl in chunk {
            if let Some(ref lhs) = cl.lhs {
                changed_lhs.insert(lhs.line_number);
                lhs_changes.insert(lhs.line_number, extract_spans(lhs));
            }
            if let Some(ref rhs) = cl.rhs {
                changed_rhs.insert(rhs.line_number);
                rhs_changes.insert(rhs.line_number, extract_spans(rhs));
            }
        }
    }

    // Walk aligned_lines to build all DiffLines.
    let mut all_lines: Vec<(DiffLine, bool)> = Vec::new(); // (line, is_changed)

    for &(lhs_opt, rhs_opt) in &dft.aligned_lines {
        let lhs_changed = lhs_opt.is_some_and(|n| changed_lhs.contains(&n));
        let rhs_changed = rhs_opt.is_some_and(|n| changed_rhs.contains(&n));
        let is_changed = lhs_changed || rhs_changed || lhs_opt.is_none() || rhs_opt.is_none();

        let diff_line = match (lhs_opt, rhs_opt) {
            (Some(old_idx), Some(new_idx)) => {
                let old_num = old_idx as i32 + 1;
                let new_num = new_idx as i32 + 1;
                let old_content = get_line(old_lines, old_idx);
                let new_content = get_line(new_lines, new_idx);

                if lhs_changed || rhs_changed {
                    // Modified line — both sides present but content differs
                    DiffLine {
                        line_type: LineType::Modified,
                        lhs: Some(LineSide {
                            line_number: old_num,
                            content: old_content,
                            changes: lhs_changes.remove(&old_idx).unwrap_or_default(),
                        }),
                        rhs: Some(LineSide {
                            line_number: new_num,
                            content: new_content,
                            changes: rhs_changes.remove(&new_idx).unwrap_or_default(),
                        }),
                    }
                } else {
                    // Context line — same on both sides
                    DiffLine {
                        line_type: LineType::Context,
                        lhs: Some(LineSide {
                            line_number: old_num,
                            content: old_content.clone(),
                            changes: Vec::new(),
                        }),
                        rhs: Some(LineSide {
                            line_number: new_num,
                            content: new_content,
                            changes: Vec::new(),
                        }),
                    }
                }
            }
            (Some(old_idx), None) => {
                let old_num = old_idx as i32 + 1;
                let old_content = get_line(old_lines, old_idx);
                DiffLine {
                    line_type: LineType::Deleted,
                    lhs: Some(LineSide {
                        line_number: old_num,
                        content: old_content,
                        changes: Vec::new(),
                    }),
                    rhs: None,
                }
            }
            (None, Some(new_idx)) => {
                let new_num = new_idx as i32 + 1;
                let new_content = get_line(new_lines, new_idx);
                DiffLine {
                    line_type: LineType::Added,
                    lhs: None,
                    rhs: Some(LineSide {
                        line_number: new_num,
                        content: new_content,
                        changes: Vec::new(),
                    }),
                }
            }
            (None, None) => continue,
        };

        all_lines.push((diff_line, is_changed));
    }

    // Group into chunks with context lines around changes.
    let context = 3usize;
    let chunks = group_into_chunks(&all_lines, context);

    // Count additions/deletions.
    let mut additions = 0i32;
    let mut deletions = 0i32;
    for chunk in &chunks {
        for line in &chunk.lines {
            match line.line_type {
                LineType::Added => additions += 1,
                LineType::Deleted => deletions += 1,
                LineType::Modified => {
                    additions += 1;
                    deletions += 1;
                }
                LineType::Context => {}
            }
        }
    }

    FileDiff {
        path: file_path.to_string(),
        old_path: old_path.map(String::from),
        status,
        additions,
        deletions,
        is_binary: false,
        error: None,
        chunks,
    }
}

/// Extract ChangeSpan positions from a difftastic side.
fn extract_spans(side: &DifftasticSide) -> Vec<ChangeSpan> {
    side.changes
        .iter()
        .map(|c| ChangeSpan {
            start: c.start,
            end: c.end,
        })
        .collect()
}

/// Get a line from file content by 0-indexed line number.
fn get_line(lines: Option<&[String]>, idx: u32) -> String {
    lines
        .and_then(|l| l.get(idx as usize))
        .cloned()
        .unwrap_or_default()
}

/// Group a flat list of (DiffLine, is_changed) into DiffChunks,
/// including `context` lines of surrounding context around changes.
fn group_into_chunks(all_lines: &[(DiffLine, bool)], context: usize) -> Vec<DiffChunk> {
    if all_lines.is_empty() {
        return Vec::new();
    }

    // Find indices of changed lines.
    let changed_indices: Vec<usize> = all_lines
        .iter()
        .enumerate()
        .filter(|(_, (_, changed))| *changed)
        .map(|(i, _)| i)
        .collect();

    if changed_indices.is_empty() {
        return Vec::new();
    }

    // Build ranges: each changed line expands to [max(0, i-context), min(len-1, i+context)].
    // Merge overlapping ranges into groups.
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for &idx in &changed_indices {
        let start = idx.saturating_sub(context);
        let end = (idx + context).min(all_lines.len() - 1);

        if let Some(last) = ranges.last_mut() {
            if start <= last.1 + 1 {
                last.1 = end;
                continue;
            }
        }
        ranges.push((start, end));
    }

    // Build chunks from ranges.
    let mut chunks = Vec::new();
    for (start, end) in ranges {
        let lines: Vec<DiffLine> = all_lines[start..=end]
            .iter()
            .map(|(line, _)| line.clone())
            .collect();

        // Build header from first/last line numbers.
        let old_start = lines
            .iter()
            .filter_map(|l| l.lhs.as_ref().map(|s| s.line_number))
            .min()
            .unwrap_or(0);
        let new_start = lines
            .iter()
            .filter_map(|l| l.rhs.as_ref().map(|s| s.line_number))
            .min()
            .unwrap_or(0);
        let old_count = lines
            .iter()
            .filter(|l| l.lhs.is_some())
            .count() as i32;
        let new_count = lines
            .iter()
            .filter(|l| l.rhs.is_some())
            .count() as i32;

        let header = format!(
            "@@ -{},{} +{},{} @@",
            old_start, old_count, new_start, new_count
        );

        chunks.push(DiffChunk { header, lines });
    }

    chunks
}

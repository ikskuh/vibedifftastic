use std::process::Command;

use super::parser::DiffParser;
use super::types::*;

pub struct Service {
    diff_target: Option<String>,
}

impl Service {
    pub fn new() -> Self {
        Self { diff_target: None }
    }

    pub fn set_diff_target(&mut self, target: Option<String>) {
        self.diff_target = target;
    }

    pub fn get_diff(
        &self,
        diff_type: DiffType,
        context_lines: Option<i32>,
    ) -> Result<DiffResult, String> {
        let context = context_lines.unwrap_or(3);

        let mut args: Vec<String> = if let Some(ref target) = self.diff_target {
            vec![
                "diff".into(),
                target.clone(),
                "--no-color".into(),
                "--no-ext-diff".into(),
            ]
        } else {
            match diff_type {
                DiffType::Staged => vec![
                    "diff".into(),
                    "--cached".into(),
                    "--no-color".into(),
                    "--no-ext-diff".into(),
                ],
                DiffType::Unstaged => {
                    vec!["diff".into(), "--no-color".into(), "--no-ext-diff".into()]
                }
                DiffType::All => vec![
                    "diff".into(),
                    "HEAD".into(),
                    "--no-color".into(),
                    "--no-ext-diff".into(),
                ],
            }
        };

        if context >= 0 {
            args.push(format!("-U{}", context));
        }

        let output = run_git_command(&args)?;
        let mut files = parse_diff(&output);

        // Get untracked files and add them to the diff
        if diff_type == DiffType::Unstaged || diff_type == DiffType::All {
            if let Ok(untracked) = self.get_untracked_files() {
                for filepath in untracked {
                    if let Ok(file_diff) = get_untracked_file_diff(&filepath, context) {
                        files.push(file_diff);
                    }
                }
            }
        }

        Ok(DiffResult {
            files,
            diff_type,
        })
    }

    pub fn get_status(&self) -> Result<Vec<String>, String> {
        let output = run_git_command(&["status", "--porcelain"])?;
        let files: Vec<String> = output
            .trim()
            .lines()
            .filter(|line| line.len() > 3)
            .map(|line| line[3..].trim().to_string())
            .collect();
        Ok(files)
    }

    pub fn get_file_content(&self, file_path: &str) -> Result<String, String> {
        // First try to get from HEAD
        let head_path = format!("HEAD:{}", file_path);
        match run_git_command(&["show", &head_path]) {
            Ok(content) => Ok(content),
            Err(_) => {
                // Fallback: read from filesystem
                std::fs::read_to_string(file_path)
                    .map_err(|e| format!("failed to read file: {}", e))
            }
        }
    }

    pub fn get_file_diff(
        &self,
        filename: &str,
        diff_type: DiffType,
        context_lines: Option<i32>,
    ) -> Result<FileDiff, String> {
        // Check if it's an untracked file
        if let Ok(untracked) = self.get_untracked_files() {
            for f in &untracked {
                if f == filename {
                    let context = context_lines.unwrap_or(3);
                    return get_untracked_file_diff(filename, context);
                }
            }
        }

        // Otherwise get from regular diff
        let diff = self.get_diff(diff_type, context_lines)?;
        diff.files
            .into_iter()
            .find(|f| f.path == filename)
            .ok_or_else(|| format!("file not found in diff: {}", filename))
    }

    pub fn get_file_diff_with_full_context(
        &self,
        filename: &str,
        diff_type: DiffType,
    ) -> Result<FileDiff, String> {
        self.get_file_diff(filename, diff_type, Some(999999))
    }

    fn get_untracked_files(&self) -> Result<Vec<String>, String> {
        let output = run_git_command(&["ls-files", "--others", "--exclude-standard"])?;
        if output.is_empty() {
            return Ok(Vec::new());
        }
        Ok(output
            .trim()
            .lines()
            .filter(|l| !l.is_empty())
            .map(String::from)
            .collect())
    }
}

fn run_git_command<I, S>(args: I) -> Result<String, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let output = Command::new("git")
        .args(args)
        .output()
        .map_err(|e| format!("failed to run git command: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("git command failed: {}", stderr));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn parse_diff(diff_output: &str) -> Vec<FileDiff> {
    if diff_output.is_empty() {
        return Vec::new();
    }
    DiffParser::new(diff_output).parse()
}

fn get_untracked_file_diff(filepath: &str, _context_lines: i32) -> Result<FileDiff, String> {
    let content =
        std::fs::read_to_string(filepath).map_err(|e| format!("failed to read file: {}", e))?;

    let lines: Vec<&str> = content.split('\n').collect();
    let num_lines = lines.len() as i32;

    let diff_lines: Vec<Line> = lines
        .iter()
        .enumerate()
        .map(|(i, line)| Line {
            line_type: LineType::Added,
            old_number: None,
            new_number: Some(i as i32 + 1),
            content: line.to_string(),
        })
        .collect();

    Ok(FileDiff {
        path: filepath.to_string(),
        old_path: None,
        status: FileStatus::Added,
        additions: num_lines,
        deletions: 0,
        is_binary: false,
        hunks: vec![Hunk {
            old_start: 0,
            old_lines: 0,
            new_start: 1,
            new_lines: num_lines,
            header: format!("@@ -0,0 +1,{} @@", num_lines),
            lines: diff_lines,
        }],
    })
}

use regex::Regex;

use super::types::*;

pub struct DiffParser {
    lines: Vec<String>,
    current: usize,
}

impl DiffParser {
    pub fn new(diff: &str) -> Self {
        Self {
            lines: diff.lines().map(String::from).collect(),
            current: 0,
        }
    }

    pub fn parse(&mut self) -> Vec<FileDiff> {
        let mut files = Vec::new();

        while self.current < self.lines.len() {
            let line = &self.lines[self.current];

            if line.starts_with("diff --git") {
                if let Some(file) = self.parse_file() {
                    files.push(file);
                }
            } else {
                self.current += 1;
            }
        }

        files
    }

    fn parse_file(&mut self) -> Option<FileDiff> {
        let diff_line = &self.lines[self.current];
        let re = Regex::new(r"diff --git [a-z]/(.*) [a-z]/(.*)").unwrap();
        let caps = re.captures(diff_line);

        let (old_path, path) = match caps {
            Some(c) => (
                c.get(1).map(|m| m.as_str().to_string()),
                c.get(2).map(|m| m.as_str().to_string()).unwrap_or_default(),
            ),
            None => (None, String::new()),
        };

        let mut file = FileDiff {
            path,
            old_path,
            status: FileStatus::Modified, // default
            additions: 0,
            deletions: 0,
            is_binary: false,
            chunks: Vec::new(),
        };

        self.current += 1;

        while self.current < self.lines.len()
            && !self.lines[self.current].starts_with("diff --git")
        {
            let line = &self.lines[self.current];

            if line.starts_with("new file") {
                file.status = FileStatus::Added;
            } else if line.starts_with("deleted file") {
                file.status = FileStatus::Deleted;
            } else if line.starts_with("rename from") {
                file.status = FileStatus::Renamed;
                file.old_path = Some(line.trim_start_matches("rename from ").to_string());
            } else if line.starts_with("Binary files") {
                file.is_binary = true;
            } else if line.starts_with("@@") {
                if let Some(chunk) = self.parse_chunk() {
                    file.chunks.push(chunk);
                    continue;
                }
            }
            self.current += 1;
        }

        // Count additions and deletions
        for chunk in &file.chunks {
            for line in &chunk.lines {
                match line.line_type {
                    LineType::Added => file.additions += 1,
                    LineType::Deleted => file.deletions += 1,
                    _ => {}
                }
            }
        }

        Some(file)
    }

    fn parse_chunk(&mut self) -> Option<DiffChunk> {
        let header = self.lines[self.current].clone();
        let re = Regex::new(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)").unwrap();
        let caps = re.captures(&header)?;

        let old_start: i32 = caps.get(1)?.as_str().parse().ok()?;
        let new_start: i32 = caps.get(3)?.as_str().parse().ok()?;

        let mut chunk = DiffChunk {
            header,
            lines: Vec::new(),
        };

        self.current += 1;

        let mut old_line = old_start;
        let mut new_line = new_start;

        while self.current < self.lines.len() {
            let line = &self.lines[self.current];

            if line.starts_with("@@") || line.starts_with("diff --git") {
                break;
            }

            if line.is_empty() {
                self.current += 1;
                continue;
            }

            let first_char = line.as_bytes()[0];
            let content = if line.len() > 1 {
                &line[1..]
            } else {
                ""
            };

            match first_char {
                b'+' => {
                    chunk.lines.push(DiffLine {
                        line_type: LineType::Added,
                        lhs: None,
                        rhs: Some(LineSide {
                            line_number: new_line,
                            content: content.to_string(),
                            changes: Vec::new(),
                        }),
                    });
                    new_line += 1;
                }
                b'-' => {
                    chunk.lines.push(DiffLine {
                        line_type: LineType::Deleted,
                        lhs: Some(LineSide {
                            line_number: old_line,
                            content: content.to_string(),
                            changes: Vec::new(),
                        }),
                        rhs: None,
                    });
                    old_line += 1;
                }
                b' ' => {
                    chunk.lines.push(DiffLine {
                        line_type: LineType::Context,
                        lhs: Some(LineSide {
                            line_number: old_line,
                            content: content.to_string(),
                            changes: Vec::new(),
                        }),
                        rhs: Some(LineSide {
                            line_number: new_line,
                            content: content.to_string(),
                            changes: Vec::new(),
                        }),
                    });
                    old_line += 1;
                    new_line += 1;
                }
                b'\\' => {
                    self.current += 1;
                    continue;
                }
                _ => {
                    self.current += 1;
                    continue;
                }
            }

            self.current += 1;
        }

        Some(chunk)
    }
}

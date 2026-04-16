use std::process::Command;

use super::difftastic;
use super::parser::DiffParser;
use super::translate;
use super::types::*;

pub struct Service {
    diff_target: Option<String>,
}

impl Service {
    pub fn new() -> Self {
        Self {
            diff_target: None,
        }
    }

    pub fn set_diff_target(&mut self, target: Option<String>) {
        self.diff_target = target;
    }

    pub fn get_diff(
        &self,
        diff_type: DiffType,
        context_lines: Option<i32>,
    ) -> Result<DiffResult, String> {
        let _ = context_lines;
        self.get_diff_difftastic(diff_type)
    }

    fn get_diff_git(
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

    /// Get changed files with their status using git diff --name-status.
    fn get_changed_file_entries(
        &self,
        diff_type: &DiffType,
    ) -> Result<Vec<(String, String)>, String> {
        let mut args: Vec<String> = if let Some(ref target) = self.diff_target {
            vec![
                "diff".into(),
                "--name-status".into(),
                target.clone(),
            ]
        } else {
            match diff_type {
                DiffType::Staged => vec![
                    "diff".into(),
                    "--name-status".into(),
                    "--cached".into(),
                ],
                DiffType::Unstaged => {
                    vec!["diff".into(), "--name-status".into()]
                }
                DiffType::All => vec![
                    "diff".into(),
                    "--name-status".into(),
                    "HEAD".into(),
                ],
            }
        };

        args.push("--no-renames".into()); // Simplify: treat renames as add+delete

        let output = run_git_command(&args)?;
        let mut entries = Vec::new();

        for line in output.trim().lines() {
            if line.is_empty() {
                continue;
            }
            let parts: Vec<&str> = line.splitn(2, '\t').collect();
            if parts.len() == 2 {
                entries.push((parts[0].trim().to_string(), parts[1].trim().to_string()));
            }
        }
        Ok(entries)
    }

    /// Get the old (HEAD/target) version of a file content.
    fn get_old_file_content(&self, path: &str) -> Result<String, String> {
        let ref_prefix = self
            .diff_target
            .as_deref()
            .unwrap_or("HEAD");
        let spec = format!("{}:{}", ref_prefix, path);
        run_git_command(&["show", &spec])
    }

    /// Perform diff using difftastic for all changed files.
    fn get_diff_difftastic(&self, diff_type: DiffType) -> Result<DiffResult, String> {
        let entries = self.get_changed_file_entries(&diff_type)?;
        let mut files = Vec::new();

        for (status_code, file_path) in &entries {
            let file_diff = self.difftastic_file_diff(status_code, file_path)?;
            files.push(file_diff);
        }

        // Get untracked files
        if diff_type == DiffType::Unstaged || diff_type == DiffType::All {
            let untracked = self.get_untracked_files()?;
            for filepath in untracked {
                let file_diff = self.difftastic_new_file(&filepath)?;
                files.push(file_diff);
            }
        }

        Ok(DiffResult { files, diff_type })
    }

    /// Run difftastic on a single changed file.
    fn difftastic_file_diff(&self, status_code: &str, file_path: &str) -> Result<FileDiff, String> {
        let tmp_dir = std::env::temp_dir().join("vibediff");
        std::fs::create_dir_all(&tmp_dir)
            .map_err(|e| format!("failed to create temp dir: {}", e))?;

        match status_code {
            "A" => self.difftastic_new_file(file_path),
            "D" => self.difftastic_deleted_file(file_path),
            _ => {
                // Modified (M) or other
                let old_content = self.get_old_file_content(file_path)?;
                let new_content = std::fs::read_to_string(file_path)
                    .map_err(|e| format!("failed to read file: {}", e))?;
                let old_file = tmp_dir.join(format!("old_{}", sanitize_filename(file_path)));
                std::fs::write(&old_file, &old_content)
                    .map_err(|e| format!("failed to write temp file: {}", e))?;

                let old_lines: Vec<String> = old_content.lines().map(String::from).collect();
                let new_lines: Vec<String> = new_content.lines().map(String::from).collect();

                let dft = difftastic::run_difft(&old_file, std::path::Path::new(file_path))?;
                let fd = translate::translate_difftastic_file(
                    &dft,
                    file_path,
                    Some(&old_lines),
                    Some(&new_lines),
                    None,
                    None,
                );

                let _ = std::fs::remove_file(&old_file);
                Ok(fd)
            }
        }
    }

    /// Run difftastic for a newly created/untracked file.
    fn difftastic_new_file(&self, file_path: &str) -> Result<FileDiff, String> {
        let dev_null = std::path::Path::new("/dev/null");
        let dft = difftastic::run_difft(dev_null, std::path::Path::new(file_path))?;

        // If difftastic returns no chunks (e.g. for created files), build manually
        if dft.chunks.is_empty() && dft.aligned_lines.is_empty() {
            return get_untracked_file_diff(file_path, 3);
        }

        let new_content = std::fs::read_to_string(file_path)
            .map_err(|e| format!("failed to read file: {}", e))?;
        let new_lines: Vec<String> = new_content.lines().map(String::from).collect();

        Ok(translate::translate_difftastic_file(
            &dft,
            file_path,
            None,
            Some(&new_lines),
            None,
            Some(FileStatus::Added),
        ))
    }

    /// Run difftastic for a deleted file.
    fn difftastic_deleted_file(&self, file_path: &str) -> Result<FileDiff, String> {
        let old_content = self.get_old_file_content(file_path)?;
        let tmp_dir = std::env::temp_dir().join("vibediff");
        std::fs::create_dir_all(&tmp_dir)
            .map_err(|e| format!("failed to create temp dir: {}", e))?;

        let old_file = tmp_dir.join(format!("old_{}", sanitize_filename(file_path)));
        std::fs::write(&old_file, &old_content)
            .map_err(|e| format!("failed to write temp file: {}", e))?;

        let old_lines: Vec<String> = old_content.lines().map(String::from).collect();

        let dev_null = std::path::Path::new("/dev/null");
        let dft = difftastic::run_difft(&old_file, dev_null)?;
        let fd = translate::translate_difftastic_file(
            &dft,
            file_path,
            Some(&old_lines),
            None,
            None,
            Some(FileStatus::Deleted),
        );

        let _ = std::fs::remove_file(&old_file);
        Ok(fd)
    }

}

fn sanitize_filename(path: &str) -> String {
    path.replace('/', "_").replace('\\', "_")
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

    let diff_lines: Vec<DiffLine> = lines
        .iter()
        .enumerate()
        .map(|(i, line)| DiffLine {
            line_type: LineType::Added,
            lhs: None,
            rhs: Some(LineSide {
                line_number: i as i32 + 1,
                content: line.to_string(),
                changes: Vec::new(),
            }),
        })
        .collect();

    Ok(FileDiff {
        path: filepath.to_string(),
        old_path: None,
        status: FileStatus::Added,
        additions: num_lines,
        deletions: 0,
        is_binary: false,
        chunks: vec![DiffChunk {
            header: format!("@@ -0,0 +1,{} @@", num_lines),
            lines: diff_lines,
        }],
    })
}

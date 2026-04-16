use std::path::Path;
use std::process::Command;

use serde::Deserialize;

/// Represents a single file result from difftastic's JSON output.
#[derive(Debug, Clone, Deserialize)]
pub struct DifftasticFile {
    pub language: String,
    pub path: String,
    pub status: String,
    #[serde(default)]
    pub aligned_lines: Vec<(Option<u32>, Option<u32>)>,
    #[serde(default)]
    pub chunks: Vec<Vec<DifftasticChunkLine>>,
}

/// A single line entry within a chunk.
#[derive(Debug, Clone, Deserialize)]
pub struct DifftasticChunkLine {
    pub lhs: Option<DifftasticSide>,
    pub rhs: Option<DifftasticSide>,
}

/// One side (old or new) of a changed line.
#[derive(Debug, Clone, Deserialize)]
pub struct DifftasticSide {
    pub line_number: u32,
    pub changes: Vec<DifftasticChange>,
}

/// An intra-line change span.
#[derive(Debug, Clone, Deserialize)]
pub struct DifftasticChange {
    pub start: u32,
    pub end: u32,
    pub content: String,
    pub highlight: String,
}

/// Run difftastic on two files and return parsed JSON output.
///
/// For new files, pass `/dev/null` as `old_path`.
/// For deleted files, pass `/dev/null` as `new_path`.
pub fn run_difft(old_path: &Path, new_path: &Path) -> Result<DifftasticFile, String> {
    let output = Command::new("difft")
        .arg("--display")
        .arg("json")
        .arg(old_path)
        .arg(new_path)
        .env("DFT_UNSTABLE", "yes")
        .output()
        .map_err(|e| format!("failed to run difft: {}", e))?;

    // difft exits 0 for no changes, 1 for changes found — both are fine
    if !output.status.success() && output.status.code() != Some(1) {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("difft failed: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    if stdout.trim().is_empty() {
        return Err("difft produced no output".to_string());
    }

    serde_json::from_str::<DifftasticFile>(stdout.trim())
        .map_err(|e| format!("failed to parse difft JSON: {}", e))
}

/// Check if the `difft` binary is available on PATH.
pub fn is_difft_available() -> bool {
    Command::new("difft")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

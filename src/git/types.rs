use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum DiffType {
    Unstaged,
    Staged,
    #[default]
    All,
}

impl DiffType {
    pub fn from_str_opt(s: &str) -> Self {
        match s {
            "unstaged" => DiffType::Unstaged,
            "staged" => DiffType::Staged,
            _ => DiffType::All,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum FileStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum LineType {
    Context,
    Added,
    Deleted,
    Modified,
}

/// A single file's diff result.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub status: FileStatus,
    pub additions: i32,
    pub deletions: i32,
    pub is_binary: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub chunks: Vec<DiffChunk>,
}

/// A group of related diff lines (replaces Hunk).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffChunk {
    pub header: String,
    pub lines: Vec<DiffLine>,
}

/// A two-sided diff line with optional intra-line change spans.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    #[serde(rename = "type")]
    pub line_type: LineType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lhs: Option<LineSide>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rhs: Option<LineSide>,
}

/// One side (old or new) of a diff line.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineSide {
    pub line_number: i32,
    pub content: String,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub changes: Vec<ChangeSpan>,
}

/// An intra-line change span marking a range of characters that differ.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSpan {
    pub start: u32,
    pub end: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffResult {
    pub files: Vec<FileDiff>,
    #[serde(rename = "type")]
    pub diff_type: DiffType,
}

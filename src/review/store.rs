use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use chrono::{DateTime, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    #[serde(default)]
    pub id: String,
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_end: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub side: Option<String>,
    pub content: String,
    #[serde(default = "Utc::now")]
    pub created_at: DateTime<Utc>,
}

#[derive(Clone)]
pub struct Store {
    comments: Arc<RwLock<HashMap<String, Comment>>>,
}

impl Store {
    pub fn new() -> Self {
        Self {
            comments: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub fn add_comment(&self, mut comment: Comment) -> Comment {
        let mut comments = self.comments.write().unwrap();
        comment.id = generate_id();
        comment.created_at = Utc::now();
        comments.insert(comment.id.clone(), comment.clone());
        comment
    }

    pub fn get_comments(&self, file: &str) -> Vec<Comment> {
        let comments = self.comments.read().unwrap();
        comments
            .values()
            .filter(|c| c.file == file)
            .cloned()
            .collect()
    }

    pub fn get_all_comments(&self) -> Vec<Comment> {
        let comments = self.comments.read().unwrap();
        comments.values().cloned().collect()
    }

    pub fn delete_comment(&self, id: &str) -> bool {
        let mut comments = self.comments.write().unwrap();
        comments.remove(id).is_some()
    }
}

fn generate_id() -> String {
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill(&mut bytes);
    hex::encode(bytes)
}

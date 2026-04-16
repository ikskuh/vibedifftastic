use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use serde::Deserialize;
use tokio::sync::broadcast;
use tracing::error;

use crate::git::{self, DiffType};
use crate::review::{Comment, Store as ReviewStore};
use crate::watcher::ChangeEvent;

#[derive(Clone)]
pub struct AppState {
    pub git_service: Arc<git::Service>,
    pub review_store: ReviewStore,
    pub format: String,
    pub change_tx: Arc<broadcast::Sender<ChangeEvent>>,
}

#[derive(Deserialize)]
pub struct DiffQuery {
    #[serde(rename = "type", default)]
    pub diff_type: Option<String>,
}

#[derive(Deserialize)]
pub struct CommentsQuery {
    pub file: Option<String>,
}

#[derive(Deserialize)]
pub struct FileContentQuery {
    pub path: String,
}

fn internal_server_error(message: &str, error_message: &str) -> axum::response::Response {
    error!(error = error_message, "{}", message);
    println!("ERROR: {}\n{}", message, error_message);
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        format!("{}\n\n{}", message, error_message),
    )
        .into_response()
}

pub async fn get_diff(
    State(state): State<AppState>,
    Query(query): Query<DiffQuery>,
) -> impl IntoResponse {
    let diff_type = query
        .diff_type
        .map(|t| DiffType::from_str_opt(&t))
        .unwrap_or(DiffType::All);

    match state.git_service.get_diff(diff_type.clone(), None) {
        Ok(diff) => {
            let result = serde_json::json!({
                "files": diff.files,
                "type": diff_type,
            });
            Json(result).into_response()
        }
        Err(e) => internal_server_error(
            &format!("Failed to load diff for type {:?}", diff_type),
            &e,
        ),
    }
}

pub async fn get_file_diff_or_full(
    State(state): State<AppState>,
    Path(raw_path): Path<String>,
    Query(query): Query<DiffQuery>,
) -> impl IntoResponse {
    let (filename, full) = if let Some(stripped) = raw_path.strip_suffix("/full") {
        (stripped.to_string(), true)
    } else {
        (raw_path, false)
    };

    let filename = urlencoding::decode(&filename)
        .unwrap_or(filename.clone().into())
        .to_string();

    let diff_type = query
        .diff_type
        .map(|t| DiffType::from_str_opt(&t))
        .unwrap_or(DiffType::All);

    let result = if full {
        state
            .git_service
            .get_file_diff_with_full_context(&filename, diff_type)
    } else {
        state.git_service.get_file_diff(&filename, diff_type, None)
    };

    match result {
        Ok(diff) => Json(serde_json::to_value(diff).unwrap()).into_response(),
        Err(e) => internal_server_error(
            &format!(
                "Failed to load {}diff for file {}",
                if full { "full " } else { "" },
                filename
            ),
            &e,
        ),
    }
}

pub async fn add_comment(
    State(state): State<AppState>,
    Json(comment): Json<Comment>,
) -> impl IntoResponse {
    // Print immediately in text format
    if state.format == "text" {
        let line = comment.line.unwrap_or(0);
        let line_end = comment.line_end.unwrap_or(0);
        if line_end != 0 && line_end != line {
            println!("\n{}:{}-{}", comment.file, line, line_end);
        } else {
            println!("\n{}:{}", comment.file, line);
        }
        println!("{}", comment.content);
    }

    let comment = state.review_store.add_comment(comment);
    Json(serde_json::to_value(comment).unwrap()).into_response()
}

pub async fn get_comments(
    State(state): State<AppState>,
    Query(query): Query<CommentsQuery>,
) -> impl IntoResponse {
    let comments = if let Some(file) = query.file {
        state.review_store.get_comments(&file)
    } else {
        state.review_store.get_all_comments()
    };

    Json(serde_json::to_value(comments).unwrap()).into_response()
}

pub async fn delete_comment(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if state.review_store.delete_comment(&id) {
        StatusCode::NO_CONTENT.into_response()
    } else {
        (StatusCode::NOT_FOUND, "Comment not found").into_response()
    }
}

pub async fn get_file_content(
    State(state): State<AppState>,
    Query(query): Query<FileContentQuery>,
) -> impl IntoResponse {
    match state.git_service.get_file_content(&query.path) {
        Ok(content) => (
            [(axum::http::header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            content,
        )
            .into_response(),
        Err(e) => internal_server_error(
            &format!("Failed to read file content for {}", query.path),
            &e,
        ),
    }
}

mod git;
mod handlers;
mod review;
mod watcher;

use std::sync::Arc;

use axum::http::{header, StatusCode, Uri};
use axum::response::IntoResponse;
use axum::routing::{delete, get, post};
use axum::Router;
use clap::Parser;
use rust_embed::Embed;
use tokio::signal;
use tokio::sync::broadcast;

use handlers::handlers as api;
use handlers::websocket;
use handlers::AppState;


#[derive(Embed)]
#[folder = "web/dist"]
#[allow(dead_code)]
struct WebAssets;

#[derive(Parser)]
#[command(name = "vibediff", version)]
struct Cli {
    /// Host to bind the server to
    #[arg(long, default_value = "localhost")]
    host: String,

    /// Port to bind the server to
    #[arg(long, default_value_t = 8888)]
    port: u16,

    /// Enable debug logging
    #[arg(long)]
    debug: bool,

    /// Output format for review comments (text or json)
    #[arg(long, default_value = "text")]
    format: String,

    /// Disable automatic browser opening
    #[arg(long)]
    no_open: bool,

    /// Diff target (e.g., "main", "HEAD~1", commit hash)
    target: Option<String>,
}

fn open_browser(url: &str) -> Result<(), std::io::Error> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(url).spawn()?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/c", "start", url])
            .spawn()?;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::process::Command::new("xdg-open").arg(url).spawn()?;
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();

    // Validate format flag
    if cli.format != "text" && cli.format != "json" {
        eprintln!("Invalid format: {}. Must be 'text' or 'json'", cli.format);
        std::process::exit(1);
    }

    // Configure logging
    if cli.debug {
        std::env::set_var("VIBEDIFF_DEBUG", "true");
        tracing_subscriber::fmt()
            .with_env_filter(tracing_subscriber::EnvFilter::new("debug"))
            .with_writer(std::io::stderr)
            .init();
    } else {
        tracing_subscriber::fmt()
            .with_env_filter(tracing_subscriber::EnvFilter::new("warn"))
            .with_writer(std::io::stderr)
            .init();
    }

    let review_store = review::Store::new();

    let mut git_service = git::Service::new();
    git_service.set_diff_target(cli.target);
    if !git::difftastic::is_difft_available() {
        eprintln!("Error: `difft` must be installed and on PATH");
        eprintln!("Install it from: https://github.com/Wilfred/difftastic");
        std::process::exit(1);
    }
    eprintln!("Using difftastic for structural diffs");
    let git_service = Arc::new(git_service);

    // Create broadcast channel for WebSocket change notifications
    let (change_tx, _) = broadcast::channel::<watcher::ChangeEvent>(256);
    let change_tx = Arc::new(change_tx);

    // Start file watcher
    let git_watcher = watcher::GitWatcher::new(change_tx.clone());
    git_watcher.start();

    let app_state = AppState {
        git_service: git_service.clone(),
        review_store: review_store.clone(),
        format: cli.format.clone(),
        change_tx: change_tx.clone(),
    };

    let app = Router::new()
        .route("/api/diff", get(api::get_diff))
        .route("/api/diff/{*file}", get(api::get_file_diff_or_full))
        .route("/api/review/comment", post(api::add_comment))
        .route("/api/review/comments", get(api::get_comments))
        .route("/api/review/comment/{id}", delete(api::delete_comment))
        .route("/api/ws", get(websocket::handle_websocket))
        .route("/api/file", get(api::get_file_content))
        .fallback(static_handler)
        .with_state(app_state);

    let addr = format!("{}:{}", cli.host, cli.port);
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();

    eprintln!("Starting VibeDiff server on http://{}", addr);

    // Open browser if enabled
    let should_open =
        !cli.no_open && std::env::var("VIBEDIFF_NO_OPEN").unwrap_or_default().is_empty();
    if should_open {
        let url = format!("http://{}", addr);
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            if let Err(e) = open_browser(&url) {
                tracing::warn!("Failed to open browser: {}", e);
            } else {
                eprintln!("Opening browser at {}", url);
            }
        });
    }

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal(git_watcher))
        .await
        .unwrap();
}

async fn shutdown_signal(git_watcher: watcher::GitWatcher) {
    let ctrl_c = async {
        signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        signal::unix::signal(signal::unix::SignalKind::terminate())
            .expect("failed to install signal handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }

    eprintln!("\nShutting down server...");
    git_watcher.stop();
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
}

async fn static_handler(uri: Uri) -> impl IntoResponse {
    let path = uri.path().trim_start_matches('/');

    // Try to serve the exact file
    if let Some(content) = WebAssets::get(path) {
        let mime = mime_guess::from_path(path).first_or_octet_stream();
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, mime.as_ref().to_string())],
            content.data.to_vec(),
        )
            .into_response();
    }

    // Fallback to index.html for SPA routing
    match WebAssets::get("index.html") {
        Some(content) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8".to_string())],
            content.data.to_vec(),
        )
            .into_response(),
        None => (StatusCode::NOT_FOUND, "Application not found").into_response(),
    }
}

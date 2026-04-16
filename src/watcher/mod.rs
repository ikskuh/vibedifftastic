use std::process::Command;
use std::sync::Arc;

use tokio::sync::broadcast;
use tokio::time::{self, Duration};
use tracing::{debug, warn};

pub struct GitWatcher {
    notifier: Arc<broadcast::Sender<ChangeEvent>>,
    shutdown: tokio::sync::watch::Sender<bool>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ChangeEvent {
    #[serde(rename = "type")]
    pub change_type: String,
    pub timestamp: i64,
}

impl GitWatcher {
    pub fn new(notifier: Arc<broadcast::Sender<ChangeEvent>>) -> Self {
        let (shutdown_tx, _) = tokio::sync::watch::channel(false);
        Self {
            notifier,
            shutdown: shutdown_tx,
        }
    }

    pub fn start(&self) {
        let notifier = self.notifier.clone();
        let mut shutdown_rx = self.shutdown.subscribe();

        tokio::spawn(async move {
            let mut interval = time::interval(Duration::from_secs(1));
            let mut last_status = String::new();

            loop {
                tokio::select! {
                    _ = interval.tick() => {
                        if let Some(event) = check_for_changes(&mut last_status) {
                            if notifier.send(event).is_err() {
                                debug!("No WebSocket receivers active");
                            }
                        }
                    }
                    _ = shutdown_rx.changed() => {
                        debug!("Git watcher stopped");
                        return;
                    }
                }
            }
        });
    }

    pub fn stop(&self) {
        let _ = self.shutdown.send(true);
    }
}

fn check_for_changes(last_status: &mut String) -> Option<ChangeEvent> {
    let output = Command::new("git")
        .args(["status", "--porcelain"])
        .output();

    let output = match output {
        Ok(o) => o,
        Err(e) => {
            warn!("Error checking git status: {}", e);
            return None;
        }
    };

    let current_status = String::from_utf8_lossy(&output.stdout).to_string();

    if current_status != *last_status {
        *last_status = current_status.clone();

        let change_type = if current_status.contains("??") {
            "file_added"
        } else if current_status.contains(" D ") {
            "file_deleted"
        } else {
            "file_changed"
        };

        Some(ChangeEvent {
            change_type: change_type.to_string(),
            timestamp: chrono::Utc::now().timestamp(),
        })
    } else {
        None
    }
}

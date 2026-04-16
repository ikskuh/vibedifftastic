use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket};
use axum::extract::{State, WebSocketUpgrade};
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use tokio::sync::broadcast;
use tracing::debug;

use crate::watcher::ChangeEvent;

use super::handlers::AppState;

pub async fn handle_websocket(
    State(state): State<AppState>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state.change_tx.clone()))
}

async fn handle_socket(socket: WebSocket, change_tx: Arc<broadcast::Sender<ChangeEvent>>) {
    let (mut sender, mut receiver) = socket.split();
    let mut change_rx = change_tx.subscribe();

    // Send initial connection message
    let initial_msg = serde_json::json!({"type": "connected"});
    if let Err(e) = sender
        .send(Message::Text(initial_msg.to_string().into()))
        .await
    {
        debug!("Failed to send initial WS message: {}", e);
        return;
    }

    // Spawn a task to forward change events to the WebSocket
    let mut send_task = tokio::spawn(async move {
        loop {
            match change_rx.recv().await {
                Ok(event) => {
                    if let Ok(json) = serde_json::to_string(&event) {
                        if sender.send(Message::Text(json.into())).await.is_err() {
                            break;
                        }
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    // Spawn a task to read from the WebSocket (keeps connection alive)
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(_msg)) = receiver.next().await {
            // We don't process incoming messages for now
        }
    });

    // Wait for either task to finish
    tokio::select! {
        _ = &mut send_task => {
            recv_task.abort();
        }
        _ = &mut recv_task => {
            send_task.abort();
        }
    }
}

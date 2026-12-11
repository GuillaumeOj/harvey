//! SPIKE(#27): the stdio MCP server (`rmcp`), one read-only tool `spike_ping`.
//!
//! stdout carries only JSON-RPC (rmcp's stdio transport). Diagnostics go through
//! [`crate::spike::log`] to stderr.

use rmcp::model::{CallToolResult, ContentBlock};
use rmcp::transport::stdio;
use rmcp::{ServerHandler, ServiceExt, tool, tool_handler, tool_router};
use serde_json::json;

use crate::spike::env::log_startup;
use crate::spike::log::{Value, log};
use crate::spike::paths::{self, DbPath, PathError};
use crate::spike::{MSG_NO_PATH, db};

/// The spike server. The DB path is resolved once at start; the DB is opened on each call.
#[derive(Debug, Clone)]
pub struct SpikeServer {
    db: Result<DbPath, PathError>,
}

#[tool_router]
impl SpikeServer {
    /// Server for a resolved (or unresolvable) path.
    pub fn new(db: Result<DbPath, PathError>) -> Self {
        Self { db }
    }

    /// Returns `{ schema_version, row_count }` read from the Harvey spike database.
    #[tool(
        name = "spike_ping",
        annotations(title = "Harvey spike ping", read_only_hint = true)
    )]
    async fn spike_ping(&self) -> CallToolResult {
        log("tool_call", Value::Word("spike_ping"));
        let db = match &self.db {
            Ok(db) => db,
            Err(_) => return error(MSG_NO_PATH),
        };
        match db::ping(&db.db).await {
            Ok(p) => {
                log("tool_result", Value::Word("ok"));
                CallToolResult::structured(
                    json!({ "schema_version": p.schema_version, "row_count": p.row_count }),
                )
            }
            Err(e) => {
                log("tool_result", Value::Word("error"));
                error(e.message())
            }
        }
    }
}

fn error(message: &'static str) -> CallToolResult {
    CallToolResult::error(vec![ContentBlock::text(message)])
}

#[tool_handler(name = "harvey-mcp-spike")]
impl ServerHandler for SpikeServer {}

/// Resolves the DB path, logs the environment, and serves on stdio until the client closes it.
pub async fn serve() -> Result<(), &'static str> {
    let resolved = paths::resolve();
    log_startup(&resolved);
    let service = SpikeServer::new(resolved)
        .serve(stdio())
        .await
        .map_err(|_| "initialize-failed")?;
    log("server", Value::Word("ready"));
    let reason = service.waiting().await.map_err(|_| "join-failed")?;
    log(
        "server_stopped",
        Value::Word(if matches!(reason, rmcp::service::QuitReason::Closed) {
            "closed"
        } else {
            "other"
        }),
    );
    Ok(())
}

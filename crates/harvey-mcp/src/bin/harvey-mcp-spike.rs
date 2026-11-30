//! SPIKE(#27): throwaway spike binary. No argument: stdio MCP server. With a sub-command: the
//! app-side helper (`seed`, `hold`, `bump-version`, `where`). Never shipped: the release pipeline
//! copies only `harvey-mcp`.

use std::process::ExitCode;

use harvey_mcp::spike::helper::{self, HelperError};
use harvey_mcp::spike::log::{Value, log};
use harvey_mcp::spike::server;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        log("runtime", Value::Word("build-failed"));
        return ExitCode::FAILURE;
    };
    let Some((cmd, rest)) = args.split_first() else {
        return match runtime.block_on(server::serve()) {
            Ok(()) => ExitCode::SUCCESS,
            Err(reason) => {
                log("server_error", Value::Word(reason));
                ExitCode::FAILURE
            }
        };
    };
    match runtime.block_on(helper::run(cmd, rest)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(HelperError::Usage) => {
            eprintln!("{}", helper::USAGE);
            ExitCode::from(2)
        }
        Err(e) => {
            let word = match e {
                HelperError::Usage => "usage",
                HelperError::Path(w) | HelperError::Sqlite(w) => w,
                HelperError::CreateDir => "create-dir",
                HelperError::Missing => "db-missing",
            };
            log("helper_error", Value::Word(word));
            ExitCode::FAILURE
        }
    }
}

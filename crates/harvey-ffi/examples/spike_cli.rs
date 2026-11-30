// SPIKE(#26): replaced by #87.

//! CLI stand-in for `harvey-mcp` (a non-sandboxed process). It resolves the App Group data dir
//! from `$HOME` and `$HARVEY_TEAM_ID`, prints it, then prints or increments the counter.
//!
//! `HARVEY_TEAM_ID=… cargo run -p harvey-ffi --example spike_cli -- [get|increment]`

use std::path::PathBuf;
use std::process::ExitCode;

use harvey_ffi::{spike_counter_get, spike_counter_increment, spike_open};

const GROUP_SUFFIX: &str = "com.harvey.dev";
const DATA_DIR: &str = "Harvey-spike";

fn data_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
    let team = std::env::var("HARVEY_TEAM_ID").map_err(|_| "HARVEY_TEAM_ID is not set")?;
    if team.is_empty() || !team.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("HARVEY_TEAM_ID must be the alphanumeric Team ID".to_owned());
    }
    Ok(PathBuf::from(home)
        .join("Library/Group Containers")
        .join(format!("{team}.{GROUP_SUFFIX}"))
        .join(DATA_DIR))
}

fn main() -> ExitCode {
    let command = std::env::args().nth(1).unwrap_or_else(|| "get".to_owned());
    if command != "get" && command != "increment" {
        eprintln!("usage: spike_cli [get|increment]");
        return ExitCode::from(2);
    }
    let dir = match data_dir() {
        Ok(dir) => dir,
        Err(message) => {
            eprintln!("spike_cli: {message}");
            return ExitCode::from(2);
        }
    };
    println!("path: {}", dir.display());
    let Some(dir) = dir.to_str() else {
        eprintln!("spike_cli: the data dir is not valid UTF-8");
        return ExitCode::from(2);
    };
    let result = spike_open(dir.to_owned()).and_then(|()| {
        if command == "increment" {
            spike_counter_increment()
        } else {
            spike_counter_get()
        }
    });
    match result {
        Ok(value) => {
            println!("counter: {value}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("spike_cli: {error} ({error:?})");
            ExitCode::FAILURE
        }
    }
}

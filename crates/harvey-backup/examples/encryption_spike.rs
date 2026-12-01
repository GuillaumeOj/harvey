//! Backup encryption spike (#30, ADR-007). Throwaway prototype: see
//! `examples/encryption_spike/README.md`. It never ships in a release build of
//! the app: examples are not part of `harvey-backup`'s library.
//!
//! Option A uses the `age` crate, option B AES-256-GCM STREAM. Both wrap the
//! same ustar container (`manifest.json`, then `harvey.sqlite`).
//!
//! ```text
//! encryption_spike gen <size> <path>
//! encryption_spike encrypt --opt a|b --key <file> <in> <out>
//! encryption_spike decrypt --opt a|b --key <file> [--tmp-dir <dir>] <in> <out>
//! encryption_spike bench [--sizes 200M,2G] [--runs 3] [--dir <dir>] [--timer rusage|time-l]
//! encryption_spike interop [--dir <dir>]
//! encryption_spike keychain-probe [--keep yes]   (macOS only)
//! ```

// `bench` reaps its children with `wait4(2)` and the macOS keychain probe
// calls the Security framework; every `unsafe` block has a `// SAFETY:`
// comment. This allow is for this example only: the workspace keeps
// `unsafe_code = "deny"`.
#![allow(unsafe_code)]

#[path = "encryption_spike/bench.rs"]
mod bench;
#[path = "encryption_spike/cli.rs"]
mod cli;
#[path = "encryption_spike/container.rs"]
mod container;
#[path = "encryption_spike/error.rs"]
mod error;
#[path = "encryption_spike/interop.rs"]
mod interop;
#[cfg(target_os = "macos")]
#[path = "encryption_spike/keychain.rs"]
mod keychain;
#[path = "encryption_spike/opt_a.rs"]
mod opt_a;
#[path = "encryption_spike/opt_b.rs"]
mod opt_b;
#[path = "encryption_spike/output.rs"]
mod output;
#[path = "encryption_spike/recovery.rs"]
mod recovery;
#[cfg(test)]
#[path = "encryption_spike/tests.rs"]
mod tests;

fn main() -> std::process::ExitCode {
    cli::main()
}

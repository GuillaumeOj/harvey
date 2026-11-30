//! Caller side: a Tokio current-thread runtime standing in for the Tauri
//! main thread. It only awaits replies from the actor; the heartbeat task on
//! the same thread proves it never blocks.

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use objc2_foundation::{NSBundle, NSProcessInfo};
use tokio::sync::mpsc;
use tokio::time::timeout;

use crate::actor::{Actor, Handle};
use crate::cli::{self, Cli, Command};
use crate::ek::{self, Fact, Facts, StoreRefresh};
use crate::heartbeat::Heartbeat;
use crate::redact::Redactor;
use crate::report::{Header, Report};
use crate::{debounce, mapping};

/// Completion handlers that never fire must not hang the spike.
const ASYNC_TIMEOUT: Duration = Duration::from_secs(30);
/// An access request waits for a person to answer the TCC prompt: 30 s fired
/// before the answer in the manual session (ADR-002, step 4).
const REQUEST_TIMEOUT: Duration = Duration::from_secs(300);
const POLL_EVERY: Duration = Duration::from_secs(2);

pub fn main() -> ExitCode {
    let cli = match cli::parse(std::env::args().skip(1)) {
        Ok(cli) => cli,
        Err(e) => {
            eprintln!("error: {e}\n\n{}", cli::USAGE);
            return ExitCode::from(2);
        }
    };
    let header = header(&cli);
    println!(
        "macOS {} · {} · runloop={}",
        header.macos,
        if header.bundled {
            "bundled"
        } else {
            "unbundled"
        },
        header.runloop
    );
    let mut out = Output {
        redactor: Redactor::new(cli.show_titles),
        report: Report::new(header),
        failed: false,
    };

    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("tokio runtime");
    let actor = Actor::spawn(cli.runloop);
    let handle = actor.handle();
    let result = runtime.block_on(async {
        let heartbeat = Heartbeat::start();
        let result = run(&cli, &handle, &mut out).await;
        let stats = heartbeat.stop();
        out.emit(vec![
            Fact::Section("Caller heartbeat".into()),
            Fact::Text("max tick delay".into(), stats.summary()),
            Fact::Text("over-target ticks at".into(), stats.outliers()),
        ]);
        result
    });
    drop(handle);
    drop(runtime);
    actor.join();

    if let Err(e) = &result {
        out.emit(vec![Fact::Text("ERROR".into(), e.clone())]);
    }
    if let Some(path) = &cli.report {
        match out.report.write(path) {
            Ok(()) => println!("report written to {}", path.display()),
            Err(e) => eprintln!("cannot write report {}: {e}", path.display()),
        }
    }
    if result.is_err() || out.failed {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

fn header(cli: &Cli) -> Header {
    let v = NSProcessInfo::processInfo().operatingSystemVersion();
    Header {
        macos: format!("{}.{}.{}", v.majorVersion, v.minorVersion, v.patchVersion),
        // A bare terminal binary has no bundle identifier.
        bundled: NSBundle::mainBundle().bundleIdentifier().is_some(),
        runloop: cli.runloop.label(),
        command: cli.command.label().to_owned(),
    }
}

/// Prints to the terminal and appends to the report, redacting as it goes.
struct Output {
    redactor: Redactor,
    report: Report,
    failed: bool,
}

impl Output {
    fn emit(&mut self, facts: Facts) {
        for fact in facts {
            match fact {
                Fact::Section(title) => {
                    println!("\n== {title} ==");
                    self.report.section(&title);
                }
                Fact::Text(key, value) => {
                    self.failed |= key.contains("FAILED");
                    println!("{key}: {value}");
                    self.report.line(format!("{key}: {value}"));
                }
                Fact::Id(key, value) => {
                    let value = self.redactor.opt_id(value.as_deref());
                    println!("{key}: {value}");
                    self.report.line(format!("{key}: {value}"));
                }
                Fact::Title(key, value) => {
                    println!("{key}: {}", self.redactor.title(&value));
                    let redacted = self.redactor.title_redacted(&value);
                    self.report.line(format!("{key}: {redacted}"));
                }
            }
        }
    }

    fn text(&mut self, key: &str, value: impl Into<String>) {
        self.emit(vec![Fact::Text(key.into(), value.into())]);
    }
}

async fn run(cli: &Cli, h: &Handle, out: &mut Output) -> Result<(), String> {
    match cli.command {
        Command::Status => status(h, out).await,
        Command::Request => request(cli, h, out).await,
        Command::Sources => out.emit(h.call(ek::sources_facts).await),
        Command::Roundtrip => roundtrip(cli, h, out).await,
        Command::Keep => keep(cli, h, out).await?,
        Command::CheckUrl => check_url(cli, h, out).await?,
        Command::Cleanup => cleanup(h, out).await,
        Command::Watch => watch(cli, h, out).await,
        Command::Bench => bench(cli, h, out, true).await?,
        Command::All => {
            status(h, out).await;
            request(cli, h, out).await;
            out.emit(h.call(ek::sources_facts).await);
            roundtrip(cli, h, out).await;
            bench(cli, h, out, false).await?;
            cleanup(h, out).await;
        }
    }
    Ok(())
}

async fn status(h: &Handle, out: &mut Output) {
    let mut facts = vec![Fact::Section("Authorization status".into())];
    facts.extend(h.call(|_| ek::status_facts()).await);
    facts.push(Fact::Text(
        "actor job ran on".into(),
        h.call(|_| ek::thread_info()).await,
    ));
    out.emit(facts);
}

async fn request(cli: &Cli, h: &Handle, out: &mut Output) {
    out.emit(vec![Fact::Section("Request full access".into())]);
    for kind in ek::Kind::BOTH {
        let raw = h.call(move |_| ek::status_raw(kind)).await;
        if cli.no_prompt && raw == 0 {
            out.text(
                kind.label(),
                "skipped: notDetermined and --no-prompt (would show TCC prompt)",
            );
            continue;
        }
        let reply = h.call_async(move |ctx, reply| ek::request_access(ctx, kind, reply));
        match timeout(REQUEST_TIMEOUT, reply).await {
            Ok(Ok(facts)) => out.emit(facts),
            Ok(Err(e)) => out.text(&format!("{} request FAILED", kind.label()), e),
            Err(_) => out.text(
                &format!("{} request FAILED", kind.label()),
                format!("no completion within {REQUEST_TIMEOUT:?}"),
            ),
        }
        let after = h.call(move |_| ek::status_raw(kind)).await;
        out.text(
            &format!("{} status after", kind.label()),
            mapping::authorization(after).0,
        );
    }
}

async fn roundtrip(cli: &Cli, h: &Handle, out: &mut Output) {
    let source = cli.source;
    out.emit(h.call(move |ctx| ek::roundtrip_event(ctx, source)).await);
    let (facts, item_id) = h.call(move |ctx| ek::reminder_create(ctx, source)).await;
    out.emit(facts);
    let Some(item_id) = item_id else { return };
    reminder_fetch(h, out, "reminder predicate fetch").await;
    out.emit(
        h.call(move |ctx| ek::reminder_finish(ctx, source, &item_id))
            .await,
    );
}

async fn reminder_fetch(h: &Handle, out: &mut Output, label: &'static str) {
    let reply = h.call_async(move |ctx, reply| ek::fetch_spike_reminders(ctx, label.into(), reply));
    match timeout(ASYNC_TIMEOUT, reply).await {
        Ok(Ok(facts)) => out.emit(facts),
        Ok(Err(e)) => out.text(&format!("{label} FAILED"), e),
        Err(_) => out.text(
            &format!("{label} FAILED"),
            format!("no completion within {ASYNC_TIMEOUT:?}"),
        ),
    }
}

/// Raw ids of `keep` items, for `check-url` without arguments. Local only:
/// never paste this file anywhere.
fn keep_state() -> PathBuf {
    std::env::temp_dir().join("harvey-eventkit-spike-keep.txt")
}

async fn keep(cli: &Cli, h: &Handle, out: &mut Output) -> Result<(), String> {
    let source = cli.source;
    let (facts, ids) = h.call(move |ctx| ek::keep(ctx, source)).await;
    out.emit(facts);
    let path = keep_state();
    if ids.is_empty() {
        // Never leave a previous run's ids for `check-url` to pick up.
        let _ = std::fs::remove_file(&path);
    } else {
        std::fs::write(&path, ids.join("\n"))
            .map_err(|e| format!("write {}: {e}", path.display()))?;
        println!(
            "raw ids saved locally to {} (for check-url)",
            path.display()
        );
    }
    Ok(())
}

async fn check_url(cli: &Cli, h: &Handle, out: &mut Output) -> Result<(), String> {
    let ids = if cli.ids.is_empty() {
        let path = keep_state();
        std::fs::read_to_string(&path)
            .map(|s| s.lines().map(str::to_owned).collect())
            .map_err(|e| format!("no ids given and cannot read {}: {e}", path.display()))?
    } else {
        cli.ids.clone()
    };
    for refresh in [
        StoreRefresh::None,
        StoreRefresh::Sources,
        StoreRefresh::Reset,
    ] {
        let ids = ids.clone();
        out.emit(h.call(move |ctx| ek::check_url(ctx, &ids, refresh)).await);
        reminder_fetch(h, out, "reminder scan").await;
    }
    Ok(())
}

async fn cleanup(h: &Handle, out: &mut Output) {
    out.emit(h.call(ek::cleanup).await);
    let _ = std::fs::remove_file(keep_state());
}

async fn watch(cli: &Cli, h: &Handle, out: &mut Output) {
    out.emit(vec![Fact::Section(format!(
        "Watch EKEventStoreChangedNotification ({} s, debounce {:?})",
        cli.secs,
        debounce::WINDOW
    ))]);
    let (raw_tx, mut raw_rx) = mpsc::unbounded_channel::<String>();
    h.call(move |ctx| ek::observe_changes(ctx, raw_tx)).await;
    let (tick_tx, tick_rx) = mpsc::unbounded_channel::<()>();
    let (coalesced_tx, mut coalesced_rx) = mpsc::unbounded_channel();
    tokio::spawn(debounce::run(tick_rx, debounce::WINDOW, coalesced_tx));

    let started = tokio::time::Instant::now();
    let deadline = tokio::time::sleep(Duration::from_secs(cli.secs));
    tokio::pin!(deadline);
    let mut poll = tokio::time::interval(POLL_EVERY);
    let (mut raw_total, mut bursts) = (0_usize, 0_usize);
    loop {
        tokio::select! {
            () = &mut deadline => break,
            Some(line) = raw_rx.recv() => {
                raw_total += 1;
                let _ = tick_tx.send(());
                out.text(&format!("+{:.3}s raw notification", started.elapsed().as_secs_f64()), line);
            }
            Some(burst) = coalesced_rx.recv() => {
                bursts += 1;
                out.text(
                    &format!("+{:.3}s debounced", started.elapsed().as_secs_f64()),
                    format!("{} raw → 1 forward", burst.raw_count),
                );
            }
            _ = poll.tick() => {
                let line = h.call(ek::poll).await;
                out.text(&format!("+{:.3}s poll", started.elapsed().as_secs_f64()), line);
            }
        }
    }
    h.call(ek::remove_observers).await;
    // Closing the input flushes a burst still inside its window.
    drop(tick_tx);
    while let Some(burst) = coalesced_rx.recv().await {
        bursts += 1;
        out.text(
            &format!(
                "+{:.3}s debounced (flushed at end)",
                started.elapsed().as_secs_f64()
            ),
            format!("{} raw → 1 forward", burst.raw_count),
        );
    }
    out.text(
        "watch total",
        format!("{raw_total} raw notification(s), {bursts} debounced forward(s)"),
    );
}

async fn bench(cli: &Cli, h: &Handle, out: &mut Output, standalone: bool) -> Result<(), String> {
    let (source, n) = (cli.source, cli.n);
    let local = h.call(move |ctx| ek::source_is_local(ctx, source)).await;
    match local {
        Ok(false) if !cli.yes => {
            let msg = format!(
                "the chosen source is not local: {n} events would sync to iCloud and the iPhone. \
                 Re-run with --yes to accept (they are deleted at the end)."
            );
            if standalone {
                return Err(msg);
            }
            out.emit(vec![
                Fact::Section("Bench".into()),
                Fact::Text("bench skipped".into(), msg),
            ]);
            Ok(())
        }
        Err(e) if standalone => Err(e),
        Err(e) => {
            out.emit(vec![
                Fact::Section("Bench".into()),
                Fact::Text("bench FAILED".into(), e),
            ]);
            Ok(())
        }
        Ok(_) => {
            out.emit(h.call(move |ctx| ek::bench(ctx, source, n)).await);
            Ok(())
        }
    }
}

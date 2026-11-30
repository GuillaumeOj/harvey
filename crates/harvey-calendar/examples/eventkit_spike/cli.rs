//! Hand-rolled argument parsing (no CLI dependency for a throwaway spike).

use std::path::PathBuf;

pub const USAGE: &str = "\
usage: eventkit_spike <command> [options]

commands:
  status              authorization status for events and reminders
  request             request full access to events, then reminders
  sources             list sources, calendars and reminder lists (redacted)
  roundtrip           create/fetch/update/move/delete one event and one reminder
  keep                leave one event and one reminder with a harvey:// URL
  check-url [ids...]  re-read kept items (by id, and by URL in spike calendars)
  cleanup             delete the spike calendars and reminder lists
  watch               observe EKEventStoreChangedNotification (debounced)
  bench               seed N events, time list/create/fetch, delete them
  all                 status, request, sources, roundtrip, bench, cleanup

options:
  --report <path>     write a redacted Markdown report
  --show-titles       show real calendar/source titles (never in reports)
  --runloop <mode>    actor thread: `none` (block on channel, default) or
                      `pump` (run CFRunLoop, wake on command)
  --source <index>    source to use (index from `sources`); default: local,
                      else CalDAV titled iCloud
  --secs <n>          `watch` duration in seconds (default 60)
  --n <n>             `bench` event count (default 1000)
  --yes               confirm `bench` on a non-local (syncing) source
  --no-prompt         `request`: skip when status is notDetermined (no TCC prompt)
";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    Status,
    Request,
    Sources,
    Roundtrip,
    Keep,
    CheckUrl,
    Cleanup,
    Watch,
    Bench,
    All,
}

impl Command {
    /// The name typed on the command line (`check-url`, not `checkurl`).
    pub fn label(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Request => "request",
            Self::Sources => "sources",
            Self::Roundtrip => "roundtrip",
            Self::Keep => "keep",
            Self::CheckUrl => "check-url",
            Self::Cleanup => "cleanup",
            Self::Watch => "watch",
            Self::Bench => "bench",
            Self::All => "all",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RunLoopMode {
    /// The actor blocks on `mpsc::Receiver::recv`; no run loop ever runs.
    #[default]
    None,
    /// The actor runs `CFRunLoopRunInMode` and drains commands between runs.
    Pump,
}

impl RunLoopMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Pump => "pump",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cli {
    pub command: Command,
    pub ids: Vec<String>,
    pub report: Option<PathBuf>,
    pub show_titles: bool,
    pub runloop: RunLoopMode,
    pub source: Option<usize>,
    pub secs: u64,
    pub n: usize,
    pub yes: bool,
    pub no_prompt: bool,
}

pub fn parse<I: IntoIterator<Item = String>>(args: I) -> Result<Cli, String> {
    let mut args = args.into_iter();
    let command = match args.next().as_deref() {
        Some("status") => Command::Status,
        Some("request") => Command::Request,
        Some("sources") => Command::Sources,
        Some("roundtrip") => Command::Roundtrip,
        Some("keep") => Command::Keep,
        Some("check-url") => Command::CheckUrl,
        Some("cleanup") => Command::Cleanup,
        Some("watch") => Command::Watch,
        Some("bench") => Command::Bench,
        Some("all") => Command::All,
        Some(other) => return Err(format!("unknown command `{other}`")),
        None => return Err("missing command".into()),
    };
    let mut cli = Cli {
        command,
        ids: Vec::new(),
        report: None,
        show_titles: false,
        runloop: RunLoopMode::None,
        source: None,
        secs: 60,
        n: 1000,
        yes: false,
        no_prompt: false,
    };
    while let Some(arg) = args.next() {
        let mut value = |flag: &str| {
            args.next()
                .filter(|v| !v.starts_with("--"))
                .ok_or(format!("{flag} needs a value"))
        };
        match arg.as_str() {
            "--report" => cli.report = Some(PathBuf::from(value("--report")?)),
            "--show-titles" => cli.show_titles = true,
            "--yes" => cli.yes = true,
            "--no-prompt" => cli.no_prompt = true,
            "--runloop" => {
                cli.runloop = match value("--runloop")?.as_str() {
                    "none" => RunLoopMode::None,
                    "pump" => RunLoopMode::Pump,
                    other => return Err(format!("--runloop: unknown mode `{other}`")),
                }
            }
            "--source" => cli.source = Some(number("--source", &value("--source")?)?),
            "--secs" => cli.secs = number("--secs", &value("--secs")?)?,
            "--n" => cli.n = number("--n", &value("--n")?)?,
            flag if flag.starts_with("--") => return Err(format!("unknown option `{flag}`")),
            id if command == Command::CheckUrl => cli.ids.push(id.to_owned()),
            other => return Err(format!("unexpected argument `{other}`")),
        }
    }
    Ok(cli)
}

fn number<T: std::str::FromStr>(flag: &str, raw: &str) -> Result<T, String> {
    raw.parse()
        .map_err(|_| format!("{flag}: `{raw}` is not a number"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_str(line: &str) -> Result<Cli, String> {
        parse(line.split_whitespace().map(str::to_owned))
    }

    #[test]
    fn defaults() {
        let cli = parse_str("status").unwrap();
        assert_eq!(cli.command, Command::Status);
        assert_eq!(cli.runloop, RunLoopMode::None);
        assert!(!cli.show_titles && !cli.yes && !cli.no_prompt);
        assert_eq!((cli.secs, cli.n, cli.source), (60, 1000, None));
    }

    #[test]
    fn options() {
        let cli = parse_str(
            "bench --n 50 --source 2 --yes --runloop pump --report /tmp/r.md --show-titles",
        )
        .unwrap();
        assert_eq!(cli.command, Command::Bench);
        assert_eq!(cli.n, 50);
        assert_eq!(cli.source, Some(2));
        assert!(cli.yes && cli.show_titles);
        assert_eq!(cli.runloop, RunLoopMode::Pump);
        assert_eq!(cli.report, Some(PathBuf::from("/tmp/r.md")));
    }

    #[test]
    fn check_url_takes_ids() {
        let cli = parse_str("check-url A-1 B-2 --secs 3").unwrap();
        assert_eq!(cli.ids, ["A-1", "B-2"]);
        assert_eq!(cli.secs, 3);
        assert_eq!(cli.command.label(), "check-url");
    }

    #[test]
    fn errors() {
        assert!(parse_str("").is_err());
        assert!(parse_str("nope").is_err());
        assert!(parse_str("status extra").is_err());
        assert!(parse_str("status --bogus").is_err());
        assert!(parse_str("watch --secs").is_err());
        assert!(parse_str("all --report --show-titles").is_err());
        assert!(parse_str("watch --secs x").is_err());
        assert!(parse_str("status --runloop main").is_err());
    }
}

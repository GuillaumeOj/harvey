//! Redacted Markdown report (`--report <path>`).
//!
//! Only redacted strings go in: callers pass values through
//! [`crate::redact::Redactor`] (`title_redacted`, `id`). The header lists
//! the macOS version, bundled or not, the run-loop mode and crate versions;
//! nothing else that identifies the machine (no hostname, no account name).

use std::fmt::Write as _;
use std::path::Path;

/// Exact pins from the workspace `Cargo.toml`.
pub const CRATES: &[(&str, &str)] = &[
    ("objc2", "0.6.5"),
    ("objc2-foundation", "0.3.2"),
    ("objc2-event-kit", "0.3.2"),
    ("objc2-core-foundation", "0.3.2"),
    ("objc2-core-graphics", "0.3.2"),
    ("block2", "0.6.2"),
    ("tokio", "1.54.1"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Header {
    pub macos: String,
    pub bundled: bool,
    pub runloop: &'static str,
    pub command: String,
}

#[derive(Debug)]
pub struct Report {
    header: Header,
    sections: Vec<(String, Vec<String>)>,
}

impl Report {
    pub fn new(header: Header) -> Self {
        Self {
            header,
            sections: Vec::new(),
        }
    }

    pub fn section(&mut self, title: &str) {
        self.sections.push((title.to_owned(), Vec::new()));
    }

    /// Appends a line to the current section (opens "Log" if none).
    pub fn line(&mut self, line: impl Into<String>) {
        if self.sections.is_empty() {
            self.section("Log");
        }
        if let Some((_, lines)) = self.sections.last_mut() {
            lines.push(line.into());
        }
    }

    pub fn render(&self) -> String {
        let h = &self.header;
        let mut out = String::from("# EventKit spike report (redacted)\n\n");
        let _ = writeln!(out, "- macOS: {}", h.macos);
        let _ = writeln!(
            out,
            "- Run: {}",
            if h.bundled {
                "bundled (.app)"
            } else {
                "unbundled (terminal binary)"
            }
        );
        let _ = writeln!(out, "- Run-loop mode: `{}`", h.runloop);
        let _ = writeln!(out, "- Command: `{}`", h.command);
        let crates: Vec<String> = CRATES.iter().map(|(n, v)| format!("{n} {v}")).collect();
        let _ = writeln!(out, "- Crates: {}", crates.join(", "));
        for (title, lines) in &self.sections {
            let _ = write!(out, "\n## {title}\n\n");
            for line in lines {
                let _ = writeln!(out, "- {line}");
            }
        }
        out
    }

    pub fn write(&self, path: &Path) -> std::io::Result<()> {
        std::fs::write(path, self.render())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_header_and_sections() {
        let mut report = Report::new(Header {
            macos: "27.0.1".into(),
            bundled: false,
            runloop: "none",
            command: "status".into(),
        });
        report.line("before any section");
        report.section("Status");
        report.line("events: denied");
        let text = report.render();
        assert!(text.starts_with("# EventKit spike report (redacted)\n"));
        assert!(text.contains("- macOS: 27.0.1\n"));
        assert!(text.contains("- Run: unbundled (terminal binary)\n"));
        assert!(text.contains("objc2-event-kit 0.3.2"));
        assert!(text.contains("## Log\n\n- before any section\n"));
        assert!(text.contains("## Status\n\n- events: denied\n"));
    }
}

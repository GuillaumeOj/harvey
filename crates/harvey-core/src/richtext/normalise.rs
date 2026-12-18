//! Normalisation (idempotent), applied to every document whatever its source: ids, text cleaning, style and run
//! merging, link allowlist.

use std::collections::HashSet;

use super::model::{Block, BlockKind, InlineContent, Link, LinkText, StyledText, Styles};
use super::parse::is_valid_block_id;
use crate::Id;
use crate::links::is_allowed_href;

/// Normalises `blocks` in place. `seen` holds the ids already used in the document (for `append`).
pub(super) fn normalise_blocks(blocks: &mut [Block], seen: &mut HashSet<String>) {
    for block in blocks {
        if !is_valid_block_id(&block.id) || !seen.insert(block.id.clone()) {
            block.id = fresh_id(seen);
        }
        match &mut block.kind {
            BlockKind::Table { content, .. } => {
                for cell in content.rows.iter_mut().flat_map(|r| r.cells.iter_mut()) {
                    normalise_inline(&mut cell.content, false);
                }
            }
            BlockKind::CodeBlock { content, .. } => normalise_inline(content, true),
            kind => {
                if let Some(content) = kind.inline_mut() {
                    normalise_inline(content, false);
                }
            }
        }
        normalise_blocks(&mut block.children, seen);
    }
}

/// A new UUIDv7 id not in `seen` (and now in it).
pub(super) fn fresh_id(seen: &mut HashSet<String>) -> String {
    loop {
        let id = Id::new().to_string();
        if seen.insert(id.clone()) {
            return id;
        }
    }
}

/// Whether `text` holds a C0 control other than `\n` and `\t` (`\r` included).
fn has_stray_controls(text: &str) -> bool {
    text.bytes().any(|b| b < 0x20 && b != b'\n' && b != b'\t')
}

/// `\r\n` and `\r` → `\n`; C0 controls other than `\n` and `\t` removed (U+0000 included).
pub(super) fn clean_text(text: &str) -> String {
    if !has_stray_controls(text) {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push('\n');
            }
            '\n' | '\t' => out.push(c),
            c if u32::from(c) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

/// A mention label: every control char removed, line breaks become spaces.
pub(crate) fn clean_label(label: &str) -> String {
    label
        .chars()
        .filter_map(|c| match c {
            '\n' | '\r' | '\t' => Some(' '),
            c if c.is_control() => None,
            c => Some(c),
        })
        .collect()
}

fn clean_styles(styles: Styles, code: bool) -> Styles {
    if code {
        return Styles::default();
    }
    let not_default = |c: Option<super::Colour>| c.filter(|c| *c != super::Colour::Default);
    Styles {
        text_color: not_default(styles.text_color),
        background_color: not_default(styles.background_color),
        ..styles
    }
}

/// Appends a run to `runs`, merged into the last one when the styles are equal; empty runs are dropped.
fn push_run(runs: &mut Vec<StyledText>, run: StyledText) {
    if run.text.is_empty() {
        return;
    }
    match runs.last_mut() {
        Some(last) if last.styles == run.styles => last.text.push_str(&run.text),
        _ => runs.push(run),
    }
}

fn clean_run(run: StyledText, code: bool) -> StyledText {
    StyledText {
        text: if has_stray_controls(&run.text) {
            clean_text(&run.text)
        } else {
            run.text
        },
        styles: clean_styles(run.styles, code),
    }
}

/// Normalises one inline array: cleaned text, merged runs (inside links too), refused or empty links unwrapped or
/// dropped.
pub(super) fn normalise_inline(items: &mut Vec<InlineContent>, code: bool) {
    let mut out: Vec<InlineContent> = Vec::with_capacity(items.len());
    let push_text = |out: &mut Vec<InlineContent>, run: StyledText| {
        if run.text.is_empty() {
            return;
        }
        if let Some(InlineContent::Text(last)) = out.last_mut()
            && last.styles == run.styles
        {
            last.text.push_str(&run.text);
            return;
        }
        out.push(InlineContent::Text(run));
    };
    for item in items.drain(..) {
        match item {
            InlineContent::Text(run) => push_text(&mut out, clean_run(run, code)),
            InlineContent::Link(Link { href, content }) => {
                let mut runs = Vec::with_capacity(content.len());
                for LinkText::Text(run) in content {
                    push_run(&mut runs, clean_run(run, code));
                }
                if !is_allowed_href(&href) {
                    for run in runs {
                        push_text(&mut out, run);
                    }
                } else if !runs.is_empty() {
                    out.push(InlineContent::Link(Link {
                        href,
                        content: runs.into_iter().map(LinkText::Text).collect(),
                    }));
                }
            }
            InlineContent::Mention { mut props } => {
                props.label = clean_label(&props.label);
                out.push(InlineContent::Mention { props });
            }
            date @ InlineContent::Date { .. } => out.push(date),
        }
    }
    *items = out;
}

//! The plain text of a document, for search, export and previews. Mirrors `ui/spike/editor/serialise.ts` (ADR-006)
//! plus the whitespace rules of `spec.md` ("Plain text").

use super::model::{Block, BlockKind, InlineContent, TableCell, TableContent};

/// One output line and whether it is code (kept verbatim).
struct Line {
    text: String,
    code: bool,
}

/// The plain text of `blocks`.
pub(super) fn plain_text(blocks: &[Block]) -> String {
    let mut lines = Vec::new();
    level(blocks, 0, &mut lines);
    assemble(lines)
}

/// `YYYY-MM-DD` → `jj/mm/aaaa`. Dates are validated, so the slices always exist.
pub(super) fn format_date(iso: &str) -> String {
    match (iso.get(0..4), iso.get(5..7), iso.get(8..10)) {
        (Some(y), Some(m), Some(d)) => format!("{d}/{m}/{y}"),
        _ => iso.to_owned(),
    }
}

/// The raw text of inline content: links by their text, `@label` for mentions, `jj/mm/aaaa` for dates.
pub(super) fn inline_text(items: &[InlineContent]) -> String {
    let mut out = String::new();
    for item in items {
        match item {
            InlineContent::Text(run) => out.push_str(&run.text),
            InlineContent::Link(link) => {
                for run in &link.content {
                    out.push_str(&run.run().text);
                }
            }
            InlineContent::Mention { props } => {
                out.push('@');
                out.push_str(&props.label);
            }
            InlineContent::Date { props } => out.push_str(&format_date(&props.date)),
        }
    }
    out
}

/// Non-breaking spaces → spaces; runs of spaces and tabs → one space. Line breaks are kept.
fn collapse(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for c in text.chars() {
        if matches!(c, ' ' | '\t' | '\u{a0}') {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

fn level(blocks: &[Block], depth: usize, lines: &mut Vec<Line>) {
    let indent = "  ".repeat(depth);
    let mut number: u64 = 0;
    for block in blocks {
        if let BlockKind::NumberedListItem { props, .. } = &block.kind {
            number = match (number, props.start) {
                (0, Some(start)) => u64::from(start),
                _ => number + 1,
            };
        } else {
            number = 0;
        }
        block_lines(block, number, &indent, lines);
        level(&block.children, depth + 1, lines);
    }
}

fn push_item(lines: &mut Vec<Line>, indent: &str, marker: &str, text: &str) {
    let hang = " ".repeat(marker.chars().count());
    for (i, line) in text.split('\n').enumerate() {
        let lead = if i == 0 { marker } else { hang.as_str() };
        lines.push(Line {
            text: format!("{indent}{lead}{line}"),
            code: false,
        });
    }
}

fn block_lines(block: &Block, number: u64, indent: &str, lines: &mut Vec<Line>) {
    match &block.kind {
        BlockKind::Table { content, .. } => {
            for row in table_grid(content) {
                let cells: Vec<String> = row
                    .iter()
                    .map(|cell| {
                        cell.map_or_else(String::new, |cell| {
                            collapse(&inline_text(&cell.content).replace(['\n', '\t'], " "))
                        })
                    })
                    .collect();
                lines.push(Line {
                    text: format!("{indent}{}", cells.join("\t")),
                    code: false,
                });
            }
        }
        BlockKind::Divider { .. } => lines.push(Line {
            text: format!("{indent}---"),
            code: false,
        }),
        BlockKind::CodeBlock { content, .. } => {
            for line in inline_text(content).split('\n') {
                lines.push(Line {
                    text: format!("{indent}{line}"),
                    code: true,
                });
            }
        }
        kind => {
            let text = collapse(&inline_text(kind.inline().unwrap_or_default()));
            let marker = match kind {
                BlockKind::BulletListItem { .. } => "- ".to_owned(),
                BlockKind::NumberedListItem { .. } => format!("{number}. "),
                BlockKind::CheckListItem { props, .. } => {
                    if props.checked { "[x] " } else { "[ ] " }.to_owned()
                }
                _ => String::new(),
            };
            push_item(lines, indent, &marker, &text);
        }
    }
}

/// The rows of a validated table laid out on its grid: `None` where a cell above or to the left spans over the
/// position, so every cell stays in its own column once spans are dropped.
pub(super) fn table_grid(content: &TableContent) -> Vec<Vec<Option<&TableCell>>> {
    // Per column: how many more rows (this one included) a cell placed above still covers.
    let mut covered: Vec<u32> = Vec::new();
    let mut grid = Vec::with_capacity(content.rows.len());
    for row in &content.rows {
        let mut out = Vec::new();
        let mut col = 0usize;
        let skip_covered = |col: &mut usize, out: &mut Vec<Option<&TableCell>>, covered: &[u32]| {
            while covered.get(*col).is_some_and(|c| *c > 0) {
                out.push(None);
                *col += 1;
            }
        };
        for cell in &row.cells {
            skip_covered(&mut col, &mut out, &covered);
            let span = (cell.props.colspan as usize).max(1);
            out.push(Some(cell));
            out.extend(std::iter::repeat_n(None, span - 1));
            if covered.len() < col + span {
                covered.resize(col + span, 0);
            }
            for slot in &mut covered[col..col + span] {
                *slot = cell.props.rowspan;
            }
            col += span;
        }
        skip_covered(&mut col, &mut out, &covered);
        for slot in &mut covered {
            *slot = slot.saturating_sub(1);
        }
        grid.push(out);
    }
    grid
}

/// Trailing spaces trimmed (outside code), runs of blank lines collapsed to one, leading and trailing blank lines
/// removed.
fn assemble(lines: Vec<Line>) -> String {
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut prev_blank = true;
    for Line { text, code } in lines {
        if code {
            prev_blank = text.trim().is_empty();
            out.push(text);
            continue;
        }
        let text = text.trim_end_matches(' ');
        if text.trim().is_empty() {
            if !prev_blank {
                out.push(String::new());
            }
            prev_blank = true;
        } else {
            out.push(text.to_owned());
            prev_blank = false;
        }
    }
    let start = out
        .iter()
        .position(|l| !l.trim().is_empty())
        .unwrap_or(out.len());
    let end = out
        .iter()
        .rposition(|l| !l.trim().is_empty())
        .map_or(start, |i| i + 1);
    out[start..end].join("\n")
}

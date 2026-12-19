//! Untrusted JSON → typed [`Document`]: size check, nesting guard, `serde_json::Value`, then a hand-written walk that
//! picks the error key. serde's own messages (which quote the input) never leave this file.

use std::str::FromStr;

use serde_json::{Map, Value};

use super::model::{
    Block, BlockKind, CalloutProps, CalloutVariant, CheckListItemProps, CodeBlockProps, Colour,
    DateProps, DividerProps, HeadingProps, InlineContent, Link, LinkText, MentionEntity,
    MentionProps, NumberedListItemProps, QuoteProps, StyledText, Styles, TableCell, TableCellProps,
    TableCellType, TableContent, TableContentType, TableProps, TableRow, TextAlignment,
    TextBlockProps,
};
use super::normalise::clean_label;
use super::{
    Document, MAX_BLOCKS, MAX_DEPTH, MAX_TABLE_CELLS, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS,
    RichTextError as E,
};
use crate::LocalDate;

/// The deepest JSON nesting a valid document reaches: the `styles` of a link run inside a table cell of a block at
/// `MAX_DEPTH` is at `2 * MAX_DEPTH + 10`. Anything deeper is refused before serde builds a `Value` (serde's own limit
/// is 128, and the walk below recurses once per block level).
const MAX_JSON_NESTING: usize = 2 * MAX_DEPTH + 10;

/// The longest mention label, in chars.
pub(super) const MAX_LABEL_CHARS: usize = 200;

/// Parses and validates `raw`. Ids may be missing (empty) or duplicated: normalisation assigns them.
/// `max_bytes` is [`super::MAX_JSON_BYTES`] for input, [`super::MAX_STORED_JSON_BYTES`] for a stored column.
pub(super) fn parse(raw: &str, max_bytes: usize) -> Result<Document, E> {
    if raw.len() > max_bytes {
        return Err(E::TOO_LARGE);
    }
    if nesting_exceeds(raw.as_bytes(), MAX_JSON_NESTING) {
        return Err(E::TOO_DEEP);
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| E::INVALID_JSON)?;
    let mut walker = Walker { blocks: 0 };
    walker.blocks(&value, 1).map(Document)
}

/// Whether `[`/`{` nesting outside strings goes deeper than `max`. Malformed input is left to serde.
fn nesting_exceeds(bytes: &[u8], max: usize) -> bool {
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for &b in bytes {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'[' | b'{' => {
                depth += 1;
                if depth > max {
                    return true;
                }
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    false
}

struct Walker {
    blocks: usize,
}

fn object(v: &Value) -> Result<&Map<String, Value>, E> {
    v.as_object().ok_or(E::INVALID_JSON)
}

fn only_keys(map: &Map<String, Value>, allowed: &[&str], err: E) -> Result<(), E> {
    if map.keys().all(|k| allowed.contains(&k.as_str())) {
        Ok(())
    } else {
        Err(err)
    }
}

impl Walker {
    fn blocks(&mut self, v: &Value, depth: usize) -> Result<Vec<Block>, E> {
        let items = v.as_array().ok_or(E::INVALID_JSON)?;
        if depth > MAX_DEPTH && !items.is_empty() {
            return Err(E::TOO_DEEP);
        }
        items.iter().map(|b| self.block(b, depth)).collect()
    }

    fn block(&mut self, v: &Value, depth: usize) -> Result<Block, E> {
        self.blocks += 1;
        if self.blocks > MAX_BLOCKS {
            return Err(E::TOO_LARGE);
        }
        let map = object(v)?;
        only_keys(
            map,
            &["id", "type", "props", "content", "children"],
            E::INVALID_JSON,
        )?;
        let ty = map
            .get("type")
            .and_then(Value::as_str)
            .ok_or(E::INVALID_JSON)?;
        let id = match map.get("id") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(id)) if is_valid_block_id(id) => id.clone(),
            Some(_) => return Err(E::INVALID_BLOCK_ID),
        };
        let empty = Map::new();
        let props = match map.get("props") {
            None => &empty,
            Some(p) => p.as_object().ok_or(E::INVALID_PROPS)?,
        };
        let content = map.get("content");
        let kind = self.kind(ty, props, content)?;
        let children = match map.get("children") {
            None => Vec::new(),
            Some(c) => self.blocks(c, depth + 1)?,
        };
        Ok(Block { id, kind, children })
    }

    fn kind(
        &mut self,
        ty: &str,
        p: &Map<String, Value>,
        content: Option<&Value>,
    ) -> Result<BlockKind, E> {
        Ok(match ty {
            "paragraph" => BlockKind::Paragraph {
                props: text_block_props(p)?,
                content: inline_list(content, false)?,
            },
            "bulletListItem" => BlockKind::BulletListItem {
                props: text_block_props(p)?,
                content: inline_list(content, false)?,
            },
            "toggleListItem" => BlockKind::ToggleListItem {
                props: text_block_props(p)?,
                content: inline_list(content, false)?,
            },
            "heading" => {
                only_keys(
                    p,
                    &[
                        "backgroundColor",
                        "textColor",
                        "textAlignment",
                        "level",
                        "isToggleable",
                    ],
                    E::INVALID_PROPS,
                )?;
                let level = match p.get("level") {
                    None => 1,
                    Some(v) => {
                        let n = v.as_u64().ok_or(E::INVALID_PROPS)?;
                        u8::try_from(n)
                            .ok()
                            .filter(|l| (1..=3).contains(l))
                            .ok_or(E::INVALID_HEADING_LEVEL)?
                    }
                };
                BlockKind::Heading {
                    props: HeadingProps {
                        background_color: colour(p, "backgroundColor")?,
                        text_color: colour(p, "textColor")?,
                        text_alignment: alignment(p)?,
                        level,
                        is_toggleable: boolean(p, "isToggleable")?,
                    },
                    content: inline_list(content, false)?,
                }
            }
            "numberedListItem" => {
                only_keys(
                    p,
                    &["backgroundColor", "textColor", "textAlignment", "start"],
                    E::INVALID_PROPS,
                )?;
                // `null` reads as unset: `document.ts` types the optional props as `T | null`.
                let start = match p.get("start") {
                    None | Some(Value::Null) => None,
                    Some(v) => Some(
                        v.as_u64()
                            .filter(|n| *n >= 1)
                            .and_then(|n| u32::try_from(n).ok())
                            .ok_or(E::INVALID_PROPS)?,
                    ),
                };
                BlockKind::NumberedListItem {
                    props: NumberedListItemProps {
                        background_color: colour(p, "backgroundColor")?,
                        text_color: colour(p, "textColor")?,
                        text_alignment: alignment(p)?,
                        start,
                    },
                    content: inline_list(content, false)?,
                }
            }
            "checkListItem" => {
                only_keys(
                    p,
                    &["backgroundColor", "textColor", "textAlignment", "checked"],
                    E::INVALID_PROPS,
                )?;
                BlockKind::CheckListItem {
                    props: CheckListItemProps {
                        background_color: colour(p, "backgroundColor")?,
                        text_color: colour(p, "textColor")?,
                        text_alignment: alignment(p)?,
                        checked: boolean(p, "checked")?,
                    },
                    content: inline_list(content, false)?,
                }
            }
            "quote" => {
                only_keys(p, &["backgroundColor", "textColor"], E::INVALID_PROPS)?;
                BlockKind::Quote {
                    props: QuoteProps {
                        background_color: colour(p, "backgroundColor")?,
                        text_color: colour(p, "textColor")?,
                    },
                    content: inline_list(content, false)?,
                }
            }
            "callout" => {
                only_keys(p, &["variant"], E::INVALID_PROPS)?;
                let variant = match p.get("variant") {
                    None => CalloutVariant::default(),
                    Some(v) => v
                        .as_str()
                        .and_then(CalloutVariant::parse)
                        .ok_or(E::INVALID_PROPS)?,
                };
                BlockKind::Callout {
                    props: CalloutProps { variant },
                    content: inline_list(content, false)?,
                }
            }
            "codeBlock" => {
                only_keys(p, &["language"], E::INVALID_PROPS)?;
                let props = match p.get("language") {
                    None => CodeBlockProps::default(),
                    Some(v) => CodeBlockProps {
                        language: v
                            .as_str()
                            .filter(|l| is_valid_language(l))
                            .ok_or(E::INVALID_PROPS)?
                            .to_owned(),
                    },
                };
                BlockKind::CodeBlock {
                    props,
                    content: inline_list(content, true)?,
                }
            }
            "table" => {
                only_keys(p, &["textColor"], E::INVALID_PROPS)?;
                BlockKind::Table {
                    props: TableProps {
                        text_color: colour(p, "textColor")?,
                    },
                    content: table(content.ok_or(E::INVALID_TABLE)?)?,
                }
            }
            "divider" => {
                if !p.is_empty() {
                    return Err(E::INVALID_PROPS);
                }
                if content.is_some_and(|c| !c.is_null()) {
                    return Err(E::INVALID_JSON);
                }
                BlockKind::Divider {
                    props: DividerProps {},
                }
            }
            _ => return Err(E::UNSUPPORTED_BLOCK),
        })
    }
}

/// 1–64 chars of `[A-Za-z0-9_-]`.
pub(super) fn is_valid_block_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `[a-z0-9+#._-]{1,32}`.
pub(super) fn is_valid_language(language: &str) -> bool {
    (1..=32).contains(&language.len())
        && language.bytes().all(|b| {
            b.is_ascii_lowercase()
                || b.is_ascii_digit()
                || matches!(b, b'+' | b'#' | b'.' | b'_' | b'-')
        })
}

/// The canonical (lower-case) text of an entity id: a UUIDv7 in hyphenated text, any case. Anything else, a v4
/// included, can never point at an entity.
pub(super) fn canonical_id(s: &str) -> Option<String> {
    let lower = s.to_ascii_lowercase();
    lower.parse::<crate::Id>().is_ok().then_some(lower)
}

fn text_block_props(p: &Map<String, Value>) -> Result<TextBlockProps, E> {
    only_keys(
        p,
        &["backgroundColor", "textColor", "textAlignment"],
        E::INVALID_PROPS,
    )?;
    Ok(TextBlockProps {
        background_color: colour(p, "backgroundColor")?,
        text_color: colour(p, "textColor")?,
        text_alignment: alignment(p)?,
    })
}

fn colour(p: &Map<String, Value>, key: &str) -> Result<Colour, E> {
    p.get(key).map_or(Ok(Colour::Default), |v| {
        v.as_str().and_then(Colour::parse).ok_or(E::INVALID_PROPS)
    })
}

fn alignment(p: &Map<String, Value>) -> Result<TextAlignment, E> {
    p.get("textAlignment").map_or(Ok(TextAlignment::Left), |v| {
        v.as_str()
            .and_then(TextAlignment::parse)
            .ok_or(E::INVALID_PROPS)
    })
}

fn boolean(p: &Map<String, Value>, key: &str) -> Result<bool, E> {
    p.get(key)
        .map_or(Ok(false), |v| v.as_bool().ok_or(E::INVALID_PROPS))
}

fn inline_list(content: Option<&Value>, code: bool) -> Result<Vec<InlineContent>, E> {
    let Some(content) = content else {
        return Ok(Vec::new());
    };
    let items = content.as_array().ok_or(E::INVALID_JSON)?;
    items
        .iter()
        .map(|item| {
            let inline = inline(item)?;
            if code && !matches!(inline, InlineContent::Text(_)) {
                return Err(E::UNSUPPORTED_INLINE);
            }
            Ok(inline)
        })
        .collect()
}

fn inline(v: &Value) -> Result<InlineContent, E> {
    let map = object(v)?;
    let ty = map
        .get("type")
        .and_then(Value::as_str)
        .ok_or(E::INVALID_JSON)?;
    match ty {
        "text" => text_run(map).map(InlineContent::Text),
        "link" => {
            only_keys(map, &["type", "href", "content"], E::INVALID_JSON)?;
            let href = map
                .get("href")
                .and_then(Value::as_str)
                .ok_or(E::INVALID_JSON)?;
            let runs = map.get("content").map_or(Ok(&[][..]), |c| {
                c.as_array().map(Vec::as_slice).ok_or(E::INVALID_JSON)
            })?;
            let content = runs
                .iter()
                .map(|run| {
                    let run = object(run)?;
                    match run.get("type").and_then(Value::as_str) {
                        Some("text") => text_run(run).map(LinkText::Text),
                        Some(_) => Err(E::UNSUPPORTED_INLINE),
                        None => Err(E::INVALID_JSON),
                    }
                })
                .collect::<Result<_, _>>()?;
            Ok(InlineContent::Link(Link {
                href: href.to_owned(),
                content,
            }))
        }
        "mention" => {
            only_keys(map, &["type", "props"], E::INVALID_JSON)?;
            let p = map
                .get("props")
                .and_then(Value::as_object)
                .ok_or(E::INVALID_MENTION)?;
            only_keys(p, &["entity", "id", "label"], E::INVALID_MENTION)?;
            let entity = p
                .get("entity")
                .and_then(Value::as_str)
                .and_then(MentionEntity::parse)
                .ok_or(E::INVALID_MENTION)?;
            let id = p
                .get("id")
                .and_then(Value::as_str)
                .and_then(canonical_id)
                .ok_or(E::INVALID_MENTION)?;
            let label = p
                .get("label")
                .and_then(Value::as_str)
                .map(clean_label)
                .filter(|l| is_valid_label(l))
                .ok_or(E::INVALID_MENTION)?;
            Ok(InlineContent::Mention {
                props: MentionProps { entity, id, label },
            })
        }
        "date" => {
            only_keys(map, &["type", "props"], E::INVALID_JSON)?;
            let date = map
                .get("props")
                .and_then(Value::as_object)
                .filter(|p| p.len() == 1)
                .and_then(|p| p.get("date"))
                .and_then(Value::as_str)
                .filter(|d| is_valid_date(d))
                .ok_or(E::INVALID_DATE)?;
            Ok(InlineContent::Date {
                props: DateProps {
                    date: date.to_owned(),
                },
            })
        }
        _ => Err(E::UNSUPPORTED_INLINE),
    }
}

/// A non-empty label of at most [`MAX_LABEL_CHARS`] chars.
pub(super) fn is_valid_label(label: &str) -> bool {
    !label.is_empty() && label.chars().count() <= MAX_LABEL_CHARS
}

/// A real `YYYY-MM-DD` date.
pub(super) fn is_valid_date(date: &str) -> bool {
    LocalDate::from_str(date).is_ok()
}

fn text_run(map: &Map<String, Value>) -> Result<StyledText, E> {
    only_keys(map, &["type", "text", "styles"], E::INVALID_JSON)?;
    let text = map
        .get("text")
        .and_then(Value::as_str)
        .ok_or(E::INVALID_JSON)?;
    let styles = match map.get("styles") {
        None => Styles::default(),
        Some(s) => styles(s.as_object().ok_or(E::INVALID_PROPS)?)?,
    };
    Ok(StyledText::new(text, styles))
}

fn styles(map: &Map<String, Value>) -> Result<Styles, E> {
    let mut styles = Styles::default();
    for (key, value) in map {
        let flag = || value.as_bool().ok_or(E::INVALID_PROPS);
        // `null` reads as unset, as `document.ts` allows.
        let colour = || {
            if value.is_null() {
                return Ok(None);
            }
            value
                .as_str()
                .and_then(Colour::parse)
                .map(Some)
                .ok_or(E::INVALID_PROPS)
        };
        match key.as_str() {
            "bold" => styles.bold = flag()?,
            "italic" => styles.italic = flag()?,
            "underline" => styles.underline = flag()?,
            "strike" => styles.strike = flag()?,
            "code" => styles.code = flag()?,
            "textColor" => styles.text_color = colour()?,
            "backgroundColor" => styles.background_color = colour()?,
            _ => return Err(E::INVALID_PROPS),
        }
    }
    Ok(styles)
}

fn table(v: &Value) -> Result<TableContent, E> {
    let map = v.as_object().ok_or(E::INVALID_TABLE)?;
    only_keys(
        map,
        &["type", "columnWidths", "headerRows", "headerCols", "rows"],
        E::INVALID_TABLE,
    )?;
    if map
        .get("type")
        .is_some_and(|t| t.as_str() != Some("tableContent"))
    {
        return Err(E::INVALID_TABLE);
    }
    let rows_json = map
        .get("rows")
        .and_then(Value::as_array)
        .ok_or(E::INVALID_TABLE)?;
    if rows_json.len() > MAX_TABLE_ROWS {
        return Err(E::TABLE_TOO_LARGE);
    }
    let mut cell_count = 0usize;
    let mut rows = Vec::with_capacity(rows_json.len());
    for row in rows_json {
        let row = row.as_object().ok_or(E::INVALID_TABLE)?;
        only_keys(row, &["cells"], E::INVALID_TABLE)?;
        let cells_json = row
            .get("cells")
            .and_then(Value::as_array)
            .ok_or(E::INVALID_TABLE)?;
        cell_count += cells_json.len();
        if cell_count > MAX_TABLE_CELLS {
            return Err(E::TABLE_TOO_LARGE);
        }
        let cells = cells_json
            .iter()
            .map(table_cell)
            .collect::<Result<_, _>>()?;
        rows.push(TableRow { cells });
    }
    let width = table_width(&rows)?;
    let column_widths = match map.get("columnWidths") {
        None => vec![None; width],
        Some(w) => {
            let w = w.as_array().ok_or(E::INVALID_TABLE)?;
            if w.len() != width {
                return Err(E::INVALID_TABLE);
            }
            w.iter()
                .map(|w| match w {
                    Value::Null => Ok(None),
                    Value::Number(n) => n
                        .as_f64()
                        .filter(|f| f.is_finite() && *f >= 0.0)
                        .map(Some)
                        .ok_or(E::INVALID_TABLE),
                    _ => Err(E::INVALID_TABLE),
                })
                .collect::<Result<_, _>>()?
        }
    };
    // BlockNote writes these only when a header row or column is toggled; `null` reads as unset.
    let header = |key: &str, max: usize| -> Result<Option<u32>, E> {
        match map.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v
                .as_u64()
                .filter(|n| usize::try_from(*n).is_ok_and(|n| n <= max))
                .and_then(|n| u32::try_from(n).ok())
                .map(Some)
                .ok_or(E::INVALID_TABLE),
        }
    };
    Ok(TableContent {
        kind: TableContentType::TableContent,
        header_rows: header("headerRows", rows.len())?,
        header_cols: header("headerCols", width)?,
        column_widths,
        rows,
    })
}

fn table_cell(v: &Value) -> Result<TableCell, E> {
    // BlockNote also accepts a bare inline array as a cell (partial blocks): it gets default props.
    if v.is_array() {
        return Ok(TableCell {
            kind: TableCellType::TableCell,
            content: inline_list(Some(v), false)?,
            props: TableCellProps::default(),
        });
    }
    let map = v.as_object().ok_or(E::INVALID_TABLE)?;
    only_keys(map, &["type", "content", "props"], E::INVALID_TABLE)?;
    if map
        .get("type")
        .is_some_and(|t| t.as_str() != Some("tableCell"))
    {
        return Err(E::INVALID_TABLE);
    }
    let empty = Map::new();
    let p = match map.get("props") {
        None => &empty,
        Some(p) => p.as_object().ok_or(E::INVALID_PROPS)?,
    };
    only_keys(
        p,
        &[
            "colspan",
            "rowspan",
            "backgroundColor",
            "textColor",
            "textAlignment",
        ],
        E::INVALID_PROPS,
    )?;
    let span = |key: &str| -> Result<u32, E> {
        match p.get(key) {
            None => Ok(1),
            Some(v) => {
                let n = v.as_u64().ok_or(E::INVALID_PROPS)?;
                u32::try_from(n)
                    .ok()
                    .filter(|n| *n >= 1)
                    .ok_or(E::INVALID_TABLE)
            }
        }
    };
    Ok(TableCell {
        kind: TableCellType::TableCell,
        content: inline_list(map.get("content"), false)?,
        props: TableCellProps {
            colspan: span("colspan")?,
            rowspan: span("rowspan")?,
            background_color: colour(p, "backgroundColor")?,
            text_color: colour(p, "textColor")?,
            text_alignment: alignment(p)?,
        },
    })
}

/// The table's column count, once colspans and rowspans are laid out on a grid. Every row must cover the same
/// columns with no hole or overlap, and no rowspan may run past the last row.
fn table_width(rows: &[TableRow]) -> Result<usize, E> {
    // Per column: how many more rows (this one included) a cell placed above still covers.
    let mut covered: Vec<u32> = Vec::new();
    let mut width = None;
    for row in rows {
        let mut col = 0usize;
        for cell in &row.cells {
            while covered.get(col).is_some_and(|c| *c > 0) {
                col += 1;
            }
            let span = cell.props.colspan as usize;
            let end = col.checked_add(span).ok_or(E::TABLE_TOO_LARGE)?;
            if end > MAX_TABLE_COLUMNS {
                return Err(E::TABLE_TOO_LARGE);
            }
            if covered.len() < end {
                covered.resize(end, 0);
            }
            for slot in &mut covered[col..end] {
                if *slot > 0 {
                    return Err(E::INVALID_TABLE);
                }
                *slot = cell.props.rowspan;
            }
            col = end;
        }
        if covered.contains(&0) {
            return Err(E::INVALID_TABLE);
        }
        if *width.get_or_insert(covered.len()) != covered.len() {
            return Err(E::INVALID_TABLE);
        }
        for slot in &mut covered {
            *slot -= 1;
        }
    }
    if covered.iter().any(|c| *c > 0) {
        return Err(E::INVALID_TABLE);
    }
    Ok(width.unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::nesting_exceeds;

    #[test]
    fn nesting_ignores_brackets_in_strings() {
        assert!(!nesting_exceeds(br#"[["[[[[\"[[[["]]"#, 2));
        assert!(nesting_exceeds(b"[[[", 2));
        assert!(!nesting_exceeds(b"[[]][[]]", 2));
    }
}

//! Markdown in (`pulldown-cmark`, CommonMark + GFM) and out (hand-written writer). Rules in `spec.md` ("Markdown").

use pulldown_cmark::{
    BlockQuoteKind, CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd,
};

use super::model::{
    Block, BlockKind, CalloutProps, CalloutVariant, CheckListItemProps, CodeBlockProps,
    DividerProps, HeadingProps, InlineContent, Link, LinkText, MentionEntity, MentionProps,
    NumberedListItemProps, QuoteProps, StyledText, Styles, TableCell, TableCellProps,
    TableCellType, TableContent, TableContentType, TableProps, TableRow, TextBlockProps,
};
use super::parse::{is_uuid, is_valid_label, is_valid_language};
use super::text::format_date;
use super::{
    MAX_BLOCKS, MAX_DEPTH, MAX_JSON_BYTES, MAX_TABLE_CELLS, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS,
    RichTextError as E,
};
use crate::richtext::Document;

// ---- Reader ----

/// Parses Markdown into a document (ids empty: normalisation assigns them).
pub(super) fn parse(md: &str) -> Result<Document, E> {
    if md.len() > MAX_JSON_BYTES {
        return Err(E::TOO_LARGE);
    }
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_GFM;
    let mut reader = Reader::default();
    for event in Parser::new_ext(md, options) {
        reader.event(event)?;
    }
    reader.finish()
}

#[derive(Clone, Copy)]
enum ItemKind {
    Bullet,
    Numbered(Option<u32>),
    Check(bool),
}

struct Item {
    kind: ItemKind,
    content: Option<Vec<InlineContent>>,
    children: Vec<Block>,
}

struct List {
    /// The next number of an ordered list (`None` for a bullet list).
    next: Option<u64>,
    /// No item read yet: only the first item of a list carries `start`.
    first: bool,
}

struct Quote {
    kind: Option<BlockQuoteKind>,
    /// Nested quotes inside it (flattened).
    nested: usize,
    /// Inside a code block of the quote: its lines keep their line breaks.
    code: bool,
    parts: Vec<Vec<InlineContent>>,
}

#[derive(Default)]
struct Table {
    rows: Vec<Vec<Vec<InlineContent>>>,
    row: Vec<Vec<InlineContent>>,
}

enum Container {
    Item(Item),
    List(List),
}

struct LinkBuf {
    href: String,
    runs: Vec<StyledText>,
}

#[derive(Default)]
struct Reader {
    blocks: Vec<Block>,
    stack: Vec<Container>,
    quote: Option<Quote>,
    table: Option<Table>,
    /// The inline content being collected (paragraph, heading, cell, tight list item).
    inline: Option<Vec<InlineContent>>,
    link: Option<LinkBuf>,
    code: Option<(String, String)>,
    bold: usize,
    italic: usize,
    strike: usize,
    count: usize,
}

fn text_props() -> TextBlockProps {
    TextBlockProps::default()
}

fn block(kind: BlockKind) -> Block {
    Block {
        id: String::new(),
        kind,
        children: Vec::new(),
    }
}

/// A Markdown info string → a Shiki language id: its first word, lower case, invalid chars removed.
fn language(info: &str) -> String {
    let word: String = info
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "+#._-".contains(*c))
        .take(32)
        .collect();
    if is_valid_language(&word) {
        word
    } else {
        "text".to_owned()
    }
}

impl Reader {
    fn styles(&self, code: bool) -> Styles {
        Styles {
            bold: self.bold > 0,
            italic: self.italic > 0,
            strike: self.strike > 0,
            code,
            ..Styles::default()
        }
    }

    fn text(&mut self, text: &str, code: bool) {
        if let Some((_, buf)) = &mut self.code {
            buf.push_str(text);
            return;
        }
        let run = StyledText::new(text, self.styles(code));
        if let Some(link) = &mut self.link {
            link.runs.push(run);
        } else {
            self.inline
                .get_or_insert_with(Vec::new)
                .push(InlineContent::Text(run));
        }
    }

    fn push_inline(&mut self, item: InlineContent) {
        self.inline.get_or_insert_with(Vec::new).push(item);
    }

    /// Item nesting depth of the next block.
    fn depth(&self) -> usize {
        1 + self
            .stack
            .iter()
            .filter(|c| matches!(c, Container::Item(_)))
            .count()
    }

    fn push_block(&mut self, block: Block) -> Result<(), E> {
        self.count += 1;
        if self.count > MAX_BLOCKS {
            return Err(E::TOO_LARGE);
        }
        // A paragraph, code block, quote or table inside an item at `MAX_DEPTH` would be one level deeper.
        if self.depth() > MAX_DEPTH {
            return Err(E::TOO_DEEP);
        }
        for container in self.stack.iter_mut().rev() {
            if let Container::Item(item) = container {
                item.children.push(block);
                return Ok(());
            }
        }
        self.blocks.push(block);
        Ok(())
    }

    /// Delivers the open inline content as a paragraph: a quote part, a list item's content (its first
    /// paragraph) or a paragraph block.
    fn flush(&mut self) -> Result<(), E> {
        let Some(content) = self.inline.take() else {
            return Ok(());
        };
        if let Some(quote) = &mut self.quote {
            quote.parts.push(content);
            return Ok(());
        }
        if let Some(Container::Item(item)) = self.stack.last_mut()
            && item.content.is_none()
        {
            item.content = Some(content);
            return Ok(());
        }
        self.push_block(block(BlockKind::Paragraph {
            props: text_props(),
            content,
        }))
    }

    fn event(&mut self, event: Event<'_>) -> Result<(), E> {
        if self.quote.is_some() {
            return self.quote_event(event);
        }
        match event {
            Event::Start(tag) => self.start(tag)?,
            Event::End(tag) => self.end(tag)?,
            Event::Text(t) => self.text(&t, false),
            Event::Code(t) => self.text(&t, true),
            Event::InlineMath(t) | Event::DisplayMath(t) | Event::FootnoteReference(t) => {
                self.text(&t, false);
            }
            Event::SoftBreak => self.text(" ", false),
            Event::HardBreak => self.text("\n", false),
            Event::Rule => {
                self.flush()?;
                self.push_block(block(BlockKind::Divider {
                    props: DividerProps {},
                }))?;
            }
            Event::TaskListMarker(checked) => {
                if let Some(Container::Item(item)) = self.stack.last_mut() {
                    item.kind = ItemKind::Check(checked);
                }
            }
            Event::Html(_) | Event::InlineHtml(_) => {}
        }
        Ok(())
    }

    /// Inside a block quote: every block boundary ends a part, everything else is text.
    fn quote_event(&mut self, event: Event<'_>) -> Result<(), E> {
        match event {
            Event::Start(Tag::BlockQuote(_)) => {
                self.flush()?;
                if let Some(q) = &mut self.quote {
                    q.nested += 1;
                }
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                self.flush()?;
                let nested = self.quote.as_ref().map_or(0, |q| q.nested);
                if nested > 0 {
                    if let Some(q) = &mut self.quote {
                        q.nested -= 1;
                    }
                } else if let Some(quote) = self.quote.take() {
                    self.finish_quote(quote)?;
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => self.start_link(&dest_url),
            Event::End(TagEnd::Link) => self.end_link(),
            Event::Start(Tag::Emphasis) => self.italic += 1,
            Event::End(TagEnd::Emphasis) => self.italic = self.italic.saturating_sub(1),
            Event::Start(Tag::Strong) => self.bold += 1,
            Event::End(TagEnd::Strong) => self.bold = self.bold.saturating_sub(1),
            Event::Start(Tag::Strikethrough) => self.strike += 1,
            Event::End(TagEnd::Strikethrough) => self.strike = self.strike.saturating_sub(1),
            Event::Start(Tag::Image { .. } | Tag::HtmlBlock)
            | Event::End(TagEnd::Image | TagEnd::HtmlBlock)
            | Event::Html(_)
            | Event::InlineHtml(_)
            | Event::TaskListMarker(_) => {}
            Event::Start(Tag::TableCell) => {}
            Event::End(TagEnd::TableCell) => self.text(" ", false),
            Event::Start(Tag::CodeBlock(_)) => {
                self.flush()?;
                if let Some(q) = &mut self.quote {
                    q.code = true;
                }
            }
            Event::End(TagEnd::CodeBlock) => {
                // Each code line is a text event ending in `\n`: only the last line break goes.
                if let Some(InlineContent::Text(run)) =
                    self.inline.as_mut().and_then(|i| i.last_mut())
                    && run.text.ends_with('\n')
                {
                    run.text.pop();
                }
                if let Some(q) = &mut self.quote {
                    q.code = false;
                }
                self.flush()?;
            }
            Event::Start(_) | Event::End(_) | Event::Rule => self.flush()?,
            Event::Text(t) => {
                if self.quote.as_ref().is_some_and(|q| q.code) {
                    self.text(&t, false);
                } else {
                    self.text(t.strip_suffix('\n').unwrap_or(&t), false);
                }
            }
            Event::Code(t) => self.text(&t, true),
            Event::InlineMath(t) | Event::DisplayMath(t) | Event::FootnoteReference(t) => {
                self.text(&t, false);
            }
            Event::SoftBreak => self.text(" ", false),
            Event::HardBreak => self.text("\n", false),
        }
        Ok(())
    }

    fn finish_quote(&mut self, quote: Quote) -> Result<(), E> {
        let parts = quote.parts.into_iter().filter(|p| !p.is_empty());
        match quote.kind {
            None => {
                for content in parts {
                    self.push_block(block(BlockKind::Quote {
                        props: QuoteProps::default(),
                        content,
                    }))?;
                }
            }
            Some(kind) => {
                let variant = match kind {
                    BlockQuoteKind::Note | BlockQuoteKind::Important => CalloutVariant::Info,
                    BlockQuoteKind::Tip => CalloutVariant::Success,
                    BlockQuoteKind::Warning => CalloutVariant::Warning,
                    BlockQuoteKind::Caution => CalloutVariant::Error,
                };
                let mut content = Vec::new();
                for (i, part) in parts.enumerate() {
                    if i > 0 {
                        content.push(InlineContent::Text(StyledText::new(
                            "\n",
                            Styles::default(),
                        )));
                    }
                    content.extend(part);
                }
                self.push_block(block(BlockKind::Callout {
                    props: CalloutProps { variant },
                    content,
                }))?;
            }
        }
        Ok(())
    }

    fn start_link(&mut self, href: &str) {
        self.link = Some(LinkBuf {
            href: href.to_owned(),
            runs: Vec::new(),
        });
    }

    fn end_link(&mut self) {
        let Some(LinkBuf { href, runs }) = self.link.take() else {
            return;
        };
        if let Some(mention) = mention(&href, &runs) {
            self.push_inline(mention);
            return;
        }
        self.push_inline(InlineContent::Link(Link {
            href,
            content: runs.into_iter().map(LinkText::Text).collect(),
        }));
    }

    fn start(&mut self, tag: Tag<'_>) -> Result<(), E> {
        match tag {
            Tag::Paragraph | Tag::HtmlBlock => self.flush()?,
            Tag::Heading { .. } => self.flush()?,
            Tag::BlockQuote(kind) => {
                self.flush()?;
                self.quote = Some(Quote {
                    kind,
                    nested: 0,
                    code: false,
                    parts: Vec::new(),
                });
            }
            Tag::CodeBlock(kind) => {
                self.flush()?;
                let lang = match kind {
                    CodeBlockKind::Fenced(info) => language(&info),
                    CodeBlockKind::Indented => "text".to_owned(),
                };
                self.code = Some((lang, String::new()));
            }
            Tag::List(start) => {
                self.flush()?;
                self.stack.push(Container::List(List {
                    next: start,
                    first: true,
                }));
            }
            Tag::Item => {
                self.flush()?;
                if self.depth() > MAX_DEPTH {
                    return Err(E::TOO_DEEP);
                }
                let kind = match self.stack.last_mut() {
                    Some(Container::List(List {
                        next: Some(n),
                        first,
                    })) => {
                        let start = std::mem::replace(first, false)
                            .then_some(*n)
                            .filter(|n| *n > 1)
                            .map(|n| u32::try_from(n).unwrap_or(u32::MAX));
                        *n = n.saturating_add(1);
                        ItemKind::Numbered(start)
                    }
                    _ => ItemKind::Bullet,
                };
                self.stack.push(Container::Item(Item {
                    kind,
                    content: None,
                    children: Vec::new(),
                }));
            }
            Tag::Table(_) => {
                self.flush()?;
                self.table = Some(Table::default());
            }
            Tag::TableHead | Tag::TableRow => {
                if let Some(t) = &mut self.table {
                    t.row = Vec::new();
                }
            }
            Tag::TableCell => self.inline = Some(Vec::new()),
            Tag::Emphasis => self.italic += 1,
            Tag::Strong => self.bold += 1,
            Tag::Strikethrough => self.strike += 1,
            Tag::Link { dest_url, .. } => self.start_link(&dest_url),
            Tag::Image { .. }
            | Tag::Superscript
            | Tag::Subscript
            | Tag::FootnoteDefinition(_)
            | Tag::DefinitionList
            | Tag::DefinitionListTitle
            | Tag::DefinitionListDefinition
            | Tag::MetadataBlock(_) => {}
        }
        Ok(())
    }

    fn end(&mut self, tag: TagEnd) -> Result<(), E> {
        match tag {
            TagEnd::Paragraph => self.flush()?,
            TagEnd::Heading(level) => {
                let content = self.inline.take().unwrap_or_default();
                let level = match level {
                    HeadingLevel::H1 => 1,
                    HeadingLevel::H2 => 2,
                    _ => 3,
                };
                let content = content
                    .into_iter()
                    .map(|item| match item {
                        InlineContent::Text(mut run) if run.text.contains('\n') => {
                            run.text = run.text.replace('\n', " ");
                            InlineContent::Text(run)
                        }
                        other => other,
                    })
                    .collect();
                self.push_block(block(BlockKind::Heading {
                    props: HeadingProps {
                        level,
                        ..HeadingProps::default()
                    },
                    content,
                }))?;
            }
            TagEnd::CodeBlock => {
                if let Some((language, mut code)) = self.code.take() {
                    if code.ends_with('\n') {
                        code.pop();
                    }
                    let content = vec![InlineContent::Text(StyledText::new(
                        code,
                        Styles::default(),
                    ))];
                    self.push_block(block(BlockKind::CodeBlock {
                        props: CodeBlockProps { language },
                        content,
                    }))?;
                }
            }
            TagEnd::List(_) => {
                self.flush()?;
                self.stack.pop();
            }
            TagEnd::Item => {
                self.flush()?;
                if let Some(Container::Item(item)) = self.stack.pop() {
                    let content = item.content.unwrap_or_default();
                    let kind = match item.kind {
                        ItemKind::Bullet => BlockKind::BulletListItem {
                            props: text_props(),
                            content,
                        },
                        ItemKind::Numbered(start) => BlockKind::NumberedListItem {
                            props: NumberedListItemProps {
                                start,
                                ..NumberedListItemProps::default()
                            },
                            content,
                        },
                        ItemKind::Check(checked) => BlockKind::CheckListItem {
                            props: CheckListItemProps {
                                checked,
                                ..CheckListItemProps::default()
                            },
                            content,
                        },
                    };
                    self.push_block(Block {
                        id: String::new(),
                        kind,
                        children: item.children,
                    })?;
                }
            }
            TagEnd::TableCell => {
                let cell = self.inline.take().unwrap_or_default();
                if let Some(t) = &mut self.table {
                    t.row.push(cell);
                }
            }
            TagEnd::TableHead | TagEnd::TableRow => {
                if let Some(t) = &mut self.table {
                    let row = std::mem::take(&mut t.row);
                    t.rows.push(row);
                }
            }
            TagEnd::Table => {
                if let Some(t) = self.table.take() {
                    let table = table_block(t)?;
                    self.push_block(table)?;
                }
            }
            TagEnd::Emphasis => self.italic = self.italic.saturating_sub(1),
            TagEnd::Strong => self.bold = self.bold.saturating_sub(1),
            TagEnd::Strikethrough => self.strike = self.strike.saturating_sub(1),
            TagEnd::Link => self.end_link(),
            TagEnd::HtmlBlock
            | TagEnd::BlockQuote(_)
            | TagEnd::Image
            | TagEnd::Superscript
            | TagEnd::Subscript
            | TagEnd::FootnoteDefinition
            | TagEnd::DefinitionList
            | TagEnd::DefinitionListTitle
            | TagEnd::DefinitionListDefinition
            | TagEnd::MetadataBlock(_) => {}
        }
        Ok(())
    }

    fn finish(mut self) -> Result<Document, E> {
        self.flush()?;
        if let Some(quote) = self.quote.take() {
            self.finish_quote(quote)?;
        }
        Ok(Document(self.blocks))
    }
}

/// `[@label](harvey://{entity}/{uuid})` → a mention.
fn mention(href: &str, runs: &[StyledText]) -> Option<InlineContent> {
    let rest = href.strip_prefix("harvey://")?;
    let (entity, id) = rest.split_once('/')?;
    let entity = MentionEntity::parse(entity)?;
    if !is_uuid(id) {
        return None;
    }
    let text: String = runs.iter().map(|r| r.text.as_str()).collect();
    let label = super::normalise::clean_label(text.strip_prefix('@')?);
    is_valid_label(&label).then(|| InlineContent::Mention {
        props: MentionProps {
            entity,
            id: id.to_ascii_lowercase(),
            label,
        },
    })
}

fn table_block(t: Table) -> Result<Block, E> {
    let width = t.rows.first().map_or(0, Vec::len);
    if width > MAX_TABLE_COLUMNS
        || t.rows.len() > MAX_TABLE_ROWS
        || width.saturating_mul(t.rows.len()) > MAX_TABLE_CELLS
    {
        return Err(E::TABLE_TOO_LARGE);
    }
    let rows = t
        .rows
        .into_iter()
        .map(|mut cells| {
            cells.resize_with(width, Vec::new);
            TableRow {
                cells: cells
                    .into_iter()
                    .map(|content| TableCell {
                        kind: TableCellType::TableCell,
                        content,
                        props: TableCellProps::default(),
                    })
                    .collect(),
            }
        })
        .collect();
    Ok(block(BlockKind::Table {
        props: TableProps::default(),
        content: TableContent {
            kind: TableContentType::TableContent,
            column_widths: vec![None; width],
            rows,
        },
    }))
}

// ---- Writer ----

/// CommonMark + GFM for `blocks`.
pub(super) fn write(blocks: &[Block]) -> String {
    let mut out = String::new();
    write_blocks(blocks, "", &mut out);
    while out.ends_with('\n') {
        out.pop();
    }
    if !out.is_empty() {
        out.push('\n');
    }
    out
}

/// The list a list item belongs to in Markdown: `-` items (bullet, check, toggle) or numbered items.
fn list_marker(kind: &BlockKind) -> Option<bool> {
    match kind {
        BlockKind::BulletListItem { .. }
        | BlockKind::CheckListItem { .. }
        | BlockKind::ToggleListItem { .. } => Some(false),
        BlockKind::NumberedListItem { .. } => Some(true),
        _ => None,
    }
}

fn write_blocks(blocks: &[Block], indent: &str, out: &mut String) {
    // The marker of the previous block when it was a list item: items of the same list are written tight; any
    // other boundary gets a blank line (an ordered list not starting at 1 cannot interrupt a paragraph).
    let mut prev: Option<bool> = None;
    let mut number: u64 = 0;
    let mut first = true;
    for block in blocks {
        let marker = list_marker(&block.kind);
        if let BlockKind::NumberedListItem { props, .. } = &block.kind {
            number = match (number, props.start) {
                (0, Some(start)) => u64::from(start),
                (0, None) => 1,
                (n, _) => n + 1,
            };
        } else {
            number = 0;
        }
        let skip =
            matches!(&block.kind, BlockKind::Paragraph { content, .. } if content.is_empty());
        if !skip {
            if !first && !(marker.is_some() && marker == prev) {
                out.push('\n');
            }
            write_block(block, number, indent, out);
            first = false;
            prev = marker;
        }
        if marker.is_none() && !block.children.is_empty() {
            // Markdown cannot nest under a non-list block: its children follow it.
            if !first {
                out.push('\n');
            }
            write_blocks(&block.children, indent, out);
            first = false;
            prev = None;
        }
    }
}

fn write_block(block: &Block, number: u64, indent: &str, out: &mut String) {
    match &block.kind {
        BlockKind::Paragraph { content, .. } => {
            let cont = indent.to_owned();
            line(out, indent, &inline_md(content, &cont));
        }
        BlockKind::Heading { props, content } => {
            let text = inline_md(content, indent).replace(&format!("\\\n{indent}"), " ");
            let hashes = "#".repeat(usize::from(props.level));
            line(out, indent, &format!("{hashes} {text}"));
        }
        BlockKind::BulletListItem { content, .. } | BlockKind::ToggleListItem { content, .. } => {
            item(out, indent, "- ", content, &block.children);
        }
        BlockKind::NumberedListItem { content, .. } => {
            item(
                out,
                indent,
                &format!("{number}. "),
                content,
                &block.children,
            );
        }
        BlockKind::CheckListItem { props, content } => {
            let marker = if props.checked { "- [x] " } else { "- [ ] " };
            item(out, indent, marker, content, &block.children);
        }
        BlockKind::Quote { content, .. } => {
            let cont = format!("{indent}> ");
            line(out, &cont, &inline_md(content, &cont));
        }
        BlockKind::Callout { props, content } => {
            let alert = match props.variant {
                CalloutVariant::Info => "NOTE",
                CalloutVariant::Success => "TIP",
                CalloutVariant::Warning => "WARNING",
                CalloutVariant::Error => "CAUTION",
            };
            line(out, indent, &format!("> [!{alert}]"));
            let cont = format!("{indent}> ");
            if !content.is_empty() {
                line(out, &cont, &inline_md(content, &cont));
            }
        }
        BlockKind::CodeBlock { props, content } => {
            let code = super::text::inline_text(content);
            let fence = "`".repeat((longest_run(&code, '`') + 1).max(3));
            line(out, indent, &format!("{fence}{}", props.language));
            for l in code.split('\n') {
                if l.is_empty() {
                    out.push('\n');
                } else {
                    line(out, indent, l);
                }
            }
            line(out, indent, &fence);
        }
        BlockKind::Table { content, .. } => write_table(content, indent, out),
        BlockKind::Divider { .. } => line(out, indent, "---"),
    }
}

fn line(out: &mut String, prefix: &str, text: &str) {
    out.push_str(prefix);
    out.push_str(text);
    out.push('\n');
}

fn item(
    out: &mut String,
    indent: &str,
    marker: &str,
    content: &[InlineContent],
    children: &[Block],
) {
    // The item's content starts after the list marker (`- ` or `N. `): a task box `[ ] ` is part of the content.
    let width = marker.find(' ').map_or(marker.len(), |i| i + 1);
    let child_indent = format!("{indent}{}", " ".repeat(width));
    let text = inline_md(content, &child_indent);
    line(out, indent, format!("{marker}{text}").trim_end());
    if !children.is_empty() {
        let starts_with_list = children
            .first()
            .is_some_and(|c| list_marker(&c.kind).is_some());
        if !starts_with_list {
            out.push('\n');
        }
        write_blocks(children, &child_indent, out);
    }
}

fn write_table(content: &TableContent, indent: &str, out: &mut String) {
    // Spans are dropped: each cell stays in its own column, the positions it spanned are left empty.
    let grid = super::text::table_grid(content);
    let Some(header) = grid.first() else {
        return;
    };
    let width = content.column_widths.len().max(header.len()).max(1);
    let row_line = |row: &[Option<&TableCell>]| -> String {
        let mut cells: Vec<String> = row
            .iter()
            .map(|c| {
                c.map_or_else(String::new, |c| {
                    inline_md_in(&c.content, "", true)
                        .replace("\\\n", " ")
                        .replace('\n', " ")
                })
            })
            .collect();
        cells.resize(width, String::new());
        format!("| {} |", cells.join(" | "))
    };
    line(out, indent, &row_line(header));
    line(out, indent, &format!("|{}", " --- |".repeat(width)));
    for row in &grid[1..] {
        line(out, indent, &row_line(row));
    }
}

fn longest_run(s: &str, c: char) -> usize {
    let mut best = 0;
    let mut cur = 0;
    for ch in s.chars() {
        if ch == c {
            cur += 1;
            best = best.max(cur);
        } else {
            cur = 0;
        }
    }
    best
}

/// Escapes text so it re-parses as the same text. Spaces and tabs at a line start are dropped: CommonMark strips them
/// from a paragraph line anyway, and four of them would start an indented code block.
fn escape(text: &str, at_line_start: bool) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    let mut line_start = at_line_start;
    // Everything written so far is digits: a `.` or `)` now would make an ordered-list marker.
    let mut digits_only = false;
    for c in text.chars() {
        if line_start && matches!(c, ' ' | '\t') {
            continue;
        }
        let needs = match c {
            '\\' | '`' | '*' | '_' | '~' | '[' | ']' | '<' | '>' | '|' | '#' | '&' | '!' => true,
            '-' | '+' | '=' => line_start,
            // `1.` / `1)` at a line start would start an ordered list.
            '.' | ')' => at_line_start && digits_only,
            _ => false,
        };
        if needs {
            out.push('\\');
        }
        digits_only = c.is_ascii_digit() && (out.is_empty() || digits_only);
        out.push(c);
        line_start = false;
    }
    out
}

/// Wraps `text` in `marks`, with leading and trailing spaces outside them (emphasis next to a space would not parse).
fn wrap(text: &str, open: &str, close: &str) -> String {
    if open.is_empty() {
        return text.to_owned();
    }
    let trimmed = text.trim_matches(' ');
    if trimmed.is_empty() {
        return text.to_owned();
    }
    let lead = &text[..text.len() - text.trim_start_matches(' ').len()];
    let trail = &text[text.trim_end_matches(' ').len()..];
    format!("{lead}{open}{trimmed}{close}{trail}")
}

/// A code span. In a table cell its pipes are escaped: GFM splits cells before reading code spans.
fn code_span(code: &str, table: bool) -> String {
    let escaped;
    let code = if table && code.contains('|') {
        escaped = code.replace('|', "\\|");
        escaped.as_str()
    } else {
        code
    };
    let fence = "`".repeat(longest_run(code, '`') + 1);
    // CommonMark strips one space from each side unless the span is only spaces: pad then would add two.
    let pad = code.starts_with('`')
        || code.ends_with('`')
        || (code.starts_with(' ') && code.ends_with(' ') && code.bytes().any(|b| b != b' '));
    if pad {
        format!("{fence} {code} {fence}")
    } else {
        format!("{fence}{code}{fence}")
    }
}

fn run_md(run: &StyledText, at_line_start: bool, table: bool) -> String {
    let s = run.styles;
    let body = if s.code {
        code_span(&run.text, table)
    } else {
        escape(&run.text, at_line_start)
    };
    let mut open = String::new();
    let mut close = String::new();
    for (on, mark) in [(s.bold, "**"), (s.italic, "*"), (s.strike, "~~")] {
        if on {
            open.push_str(mark);
            close.insert_str(0, mark);
        }
    }
    wrap(&body, &open, &close)
}

/// Inline content as Markdown. A line break inside becomes a hard break (`\` + newline) followed by `cont`; a
/// trailing one is dropped (a hard break cannot end a block: it would re-parse as a literal `\`).
fn inline_md(items: &[InlineContent], cont: &str) -> String {
    inline_md_in(items, cont, false)
}

/// [`inline_md`], escaping code-span pipes when `table`.
fn inline_md_in(items: &[InlineContent], cont: &str, table: bool) -> String {
    let mut out = String::new();
    let mut at_line_start = true;
    let push_runs = |out: &mut String, run: &StyledText, at_line_start: &mut bool| {
        for (i, piece) in run.text.split('\n').enumerate() {
            if i > 0 {
                out.push_str("\\\n");
                out.push_str(cont);
                *at_line_start = true;
            }
            if piece.is_empty() {
                continue;
            }
            let md = run_md(&StyledText::new(piece, run.styles), *at_line_start, table);
            if !md.is_empty() {
                out.push_str(&md);
                *at_line_start = false;
            }
        }
    };
    for item in items {
        match item {
            InlineContent::Text(run) => push_runs(&mut out, run, &mut at_line_start),
            InlineContent::Link(link) => {
                let mut text = String::new();
                let mut start = false;
                for run in &link.content {
                    push_runs(&mut text, run.run(), &mut start);
                }
                out.push_str(&format!("[{text}]({})", escape_href(&link.href)));
                at_line_start = false;
            }
            InlineContent::Mention { props } => {
                out.push_str(&format!(
                    "[@{}](harvey://{}/{})",
                    escape(&props.label, false),
                    props.entity.name(),
                    props.id
                ));
                at_line_start = false;
            }
            InlineContent::Date { props } => {
                out.push_str(&format_date(&props.date));
                at_line_start = false;
            }
        }
    }
    let hard_break = format!("\\\n{cont}");
    while out.ends_with(&hard_break) {
        out.truncate(out.len() - hard_break.len());
    }
    out
}

/// Escapes a link destination. `&` too: CommonMark decodes entity references (`&amp;`) in destinations.
fn escape_href(href: &str) -> String {
    let mut out = String::with_capacity(href.len());
    for c in href.chars() {
        if matches!(c, '(' | ')' | '\\' | '<' | '>' | '&') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

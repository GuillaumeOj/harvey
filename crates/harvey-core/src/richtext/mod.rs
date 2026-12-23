//! The rich-text model (SPEC §3.5, FR-40–FR-44, #49): every free-text field is a [`RichText`], a validated,
//! canonical BlockNote 0.57.0 document plus the plain text Rust derives from it.
//!
//! Input is untrusted (BlockNote JSON from the UI or MCP, Markdown from MCP). [`RichText::from_json`] checks the size,
//! guards the nesting, walks the JSON by hand to pick the error key, builds the typed [`Document`], normalises it
//! (default props, ids, text cleaning, merged runs, link allowlist from [`crate::links`]) and derives the plain text.
//! No document content ever reaches an error, a log line, a panic or a `Debug` output (NFR-02).
//!
//! Storage (§7.1): a field `<field>` is two columns, `<field>_json` (canonical JSON) and `<field>_text` (plain
//! text), both `NULL` when the document is empty ([`RichText::to_columns`], [`RichText::from_column`]).
//! The TypeScript mirror is `ui/src/lib/richtext/document.ts`: `cargo test -p harvey-core export_richtext_types`.

mod columns;
mod ipc;
mod markdown;
mod mentions;
mod model;
mod normalise;
mod parse;
mod text;

use std::collections::HashSet;
use std::fmt;

pub(crate) use columns::redact_mentions;
pub use columns::{RICH_TEXT_COLUMNS, RichTextColumn};
pub use ipc::RichTextDocument;
pub use mentions::{
    DELETED_MENTION_LABEL, MAX_RESOLVE_TARGETS, MentionFuture, MentionLabel, MentionRegistry,
    MentionResolver, MentionSource, MentionTarget, Resolution, mentions,
};
pub use model::{
    Block, BlockKind, CalloutProps, CalloutVariant, CheckListItemProps, CodeBlockProps, Colour,
    DateProps, DividerProps, Document, HeadingProps, InlineContent, Link, LinkText, MentionEntity,
    MentionProps, NumberedListItemProps, QuoteProps, StyledText, Styles, TableCell, TableCellProps,
    TableCellType, TableContent, TableContentType, TableProps, TableRow, TextAlignment,
    TextBlockProps,
};

use crate::CoreError;

/// The BlockNote release whose JSON shape this model mirrors. A BlockNote upgrade bumps it and migrates stored JSON.
pub const BLOCKNOTE_VERSION: &str = "0.57.0";
/// The largest JSON (or Markdown) input, in bytes.
pub const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;
/// The largest stored `<field>_json` that [`RichText::from_column`] reads back: twice [`MAX_JSON_BYTES`], so a
/// document written under the input limit stays readable when a later release (a BlockNote upgrade, a new default
/// prop) makes its canonical JSON grow.
pub const MAX_STORED_JSON_BYTES: usize = 2 * MAX_JSON_BYTES;
/// The deepest block nesting (levels of `children`, top level included).
pub const MAX_DEPTH: usize = 16;
/// The most blocks in one document, nested ones included.
pub const MAX_BLOCKS: usize = 100_000;
/// The most columns in a table.
pub const MAX_TABLE_COLUMNS: usize = 64;
/// The most rows in a table.
pub const MAX_TABLE_ROWS: usize = 2_000;
/// The most cells in a table.
pub const MAX_TABLE_CELLS: usize = 20_000;

/// Why a document was refused. It holds an i18n key only, never content.
#[derive(Clone, Copy, PartialEq, Eq, Debug, thiserror::Error)]
#[error("{key}")]
pub struct RichTextError {
    key: &'static str,
}

#[allow(missing_docs)]
impl RichTextError {
    pub const INVALID_JSON: Self = Self::new("rich_text.invalid_json");
    pub const TOO_LARGE: Self = Self::new("rich_text.too_large");
    pub const TOO_DEEP: Self = Self::new("rich_text.too_deep");
    pub const UNSUPPORTED_BLOCK: Self = Self::new("rich_text.unsupported_block");
    pub const UNSUPPORTED_INLINE: Self = Self::new("rich_text.unsupported_inline");
    pub const INVALID_PROPS: Self = Self::new("rich_text.invalid_props");
    pub const INVALID_HEADING_LEVEL: Self = Self::new("rich_text.invalid_heading_level");
    pub const INVALID_MENTION: Self = Self::new("rich_text.invalid_mention");
    pub const INVALID_DATE: Self = Self::new("rich_text.invalid_date");
    pub const INVALID_BLOCK_ID: Self = Self::new("rich_text.invalid_block_id");
    pub const TABLE_TOO_LARGE: Self = Self::new("rich_text.table_too_large");
    pub const INVALID_TABLE: Self = Self::new("rich_text.invalid_table");
}

impl RichTextError {
    const fn new(key: &'static str) -> Self {
        Self { key }
    }

    /// The message key, for example `rich_text.too_deep`.
    pub const fn key(self) -> &'static str {
        self.key
    }

    /// The service error for `field` (for example `"note.body"`): `CoreError::Validation { field, key }`.
    pub const fn for_field(self, field: &'static str) -> CoreError {
        CoreError::Validation {
            field,
            key: self.key,
        }
    }
}

/// A validated, normalised document and its plain text. `Debug` prints counts and sizes only.
#[derive(Clone, PartialEq, Default)]
pub struct RichText {
    document: Document,
    text: String,
}

/// The two storage columns of a rich-text field: `<field>_json` and `<field>_text`.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct RichTextColumns {
    /// Canonical JSON, `None` for an empty document.
    pub json: Option<String>,
    /// Plain text, `None` for an empty document.
    pub text: Option<String>,
}

impl fmt::Debug for RichTextColumns {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RichTextColumns")
            .field("json_bytes", &self.json.as_ref().map(String::len))
            .field("text_bytes", &self.text.as_ref().map(String::len))
            .finish()
    }
}

impl fmt::Debug for RichText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RichText")
            .field("blocks", &self.document.0.len())
            .field("text_bytes", &self.text.len())
            .finish()
    }
}

impl RichText {
    /// The empty document: zero blocks, empty text.
    pub fn empty() -> Self {
        Self::default()
    }

    /// Normalises `document` and derives its text. Refused when its canonical JSON would be over
    /// [`MAX_JSON_BYTES`]: ids, default props and `styles` make it larger than the input, and `from_json` must read
    /// back whatever `to_json` writes.
    fn from_document(mut document: Document, max_bytes: usize) -> Result<Self, RichTextError> {
        normalise::normalise_blocks(&mut document.0, &mut HashSet::new());
        check_canonical_size(&document, max_bytes)?;
        let text = text::plain_text(&document.0);
        Ok(Self { document, text })
    }

    /// Validates and normalises BlockNote JSON (the bare block array).
    ///
    /// # Errors
    /// A [`RichTextError`] with one of the `rich_text.*` keys of `spec.md`.
    pub fn from_json(raw: &str) -> Result<Self, RichTextError> {
        parse::parse(raw, MAX_JSON_BYTES).and_then(|d| Self::from_document(d, MAX_JSON_BYTES))
    }

    /// Converts Markdown (CommonMark + GFM): see `spec.md` ("Markdown") for what is kept, dropped and flattened.
    ///
    /// # Errors
    /// `rich_text.too_large` over [`MAX_JSON_BYTES`] (the Markdown or the JSON it becomes) or over the block and
    /// table limits; `rich_text.too_deep` past [`MAX_DEPTH`].
    pub fn from_markdown(md: &str) -> Result<Self, RichTextError> {
        markdown::parse(md).and_then(|d| Self::from_document(d, MAX_JSON_BYTES))
    }

    /// Reads a stored `<field>_json` column: `None` is the empty document, anything else is re-validated, with
    /// [`MAX_STORED_JSON_BYTES`] in place of [`MAX_JSON_BYTES`] so a note stored under the input limit is not refused
    /// when its canonical form grows.
    ///
    /// # Errors
    /// As [`RichText::from_json`].
    pub fn from_column(json: Option<&str>) -> Result<Self, RichTextError> {
        json.map_or_else(
            || Ok(Self::empty()),
            |raw| {
                parse::parse(raw, MAX_STORED_JSON_BYTES)
                    .and_then(|d| Self::from_document(d, MAX_STORED_JSON_BYTES))
            },
        )
    }

    /// [`RichText::from_column`] for a service: a column of the row `id` of `table` that does not parse is `Internal`,
    /// logged with the row and the key only.
    pub(crate) fn from_stored(
        table: &'static str,
        id: crate::Id,
        json: Option<&str>,
    ) -> Result<Self, CoreError> {
        Self::from_column(json).map_err(|e| {
            tracing::error!(table, %id, key = e.key(), "stored document invalid");
            CoreError::Internal
        })
    }

    /// The canonical JSON: compact, keys in BlockNote's order, byte-stable (`from_json(to_json(x)) == x`).
    pub fn to_json(&self) -> String {
        // Serialising plain structs, strings, bools and finite numbers into a `Vec` cannot fail.
        serde_json::to_string(&self.document).unwrap_or_else(|_| String::from("[]"))
    }

    /// CommonMark + GFM: see `spec.md` ("Markdown") for what is lost.
    pub fn to_markdown(&self) -> String {
        markdown::write(&self.document.0)
    }

    /// The storage columns: both `None` when [`RichText::is_empty`].
    pub fn to_columns(&self) -> RichTextColumns {
        if self.is_empty() {
            return RichTextColumns::default();
        }
        RichTextColumns {
            json: Some(self.to_json()),
            text: Some(self.text.clone()),
        }
    }

    /// The plain text, derived by Rust.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// The document.
    pub fn document(&self) -> &Document {
        &self.document
    }

    /// The top-level blocks.
    pub fn blocks(&self) -> &[Block] {
        &self.document.0
    }

    /// True when every block is an empty paragraph without children (BlockNote's blank editor), or there is none.
    pub fn is_empty(&self) -> bool {
        self.document.0.iter().all(is_empty_paragraph)
    }

    /// Appends `other` after this document's content: trailing empty paragraphs are dropped first, and ids of
    /// `other` that collide with this document's are reassigned (FR-43).
    ///
    /// # Errors
    /// `rich_text.too_large` when the result would be over [`MAX_BLOCKS`] or its JSON over [`MAX_JSON_BYTES`]; `self`
    /// is then unchanged.
    pub fn append(&mut self, other: &Self) -> Result<(), RichTextError> {
        let mut blocks = self.document.0[..content_len(&self.document.0)].to_vec();
        if count_blocks(&blocks) + count_blocks(&other.document.0) > MAX_BLOCKS {
            return Err(RichTextError::TOO_LARGE);
        }
        let mut seen = HashSet::new();
        collect_ids(&blocks, &mut seen);
        let mut added = other.document.0.clone();
        normalise::normalise_blocks(&mut added, &mut seen);
        blocks.extend(added);
        let document = Document(blocks);
        check_canonical_size(&document, MAX_JSON_BYTES)?;
        self.text = text::plain_text(&document.0);
        self.document = document;
        Ok(())
    }

    /// Whether `candidate` is `base` with blocks appended (ids ignored, `base`'s trailing empty paragraphs
    /// dropped). Returns the appended blocks (without trailing empty paragraphs; empty when nothing was added), or
    /// `None` when `candidate` changes or removes something of `base`.
    pub fn is_append_of(base: &Self, candidate: &Self) -> Option<Vec<Block>> {
        let base = &base.document.0[..content_len(&base.document.0)];
        let candidate = &candidate.document.0;
        if candidate.len() < base.len()
            || !base.iter().zip(candidate).all(|(a, b)| same_block(a, b))
        {
            return None;
        }
        let rest = &candidate[base.len()..];
        Some(rest[..content_len(rest)].to_vec())
    }

    /// Whether both documents hold the same content: block ids and trailing empty paragraphs are ignored.
    pub fn same_content(&self, other: &Self) -> bool {
        let (a, b) = (
            &self.document.0[..content_len(&self.document.0)],
            &other.document.0[..content_len(&other.document.0)],
        );
        a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same_block(a, b))
    }
}

/// What to do with the local document after a stale save (`conflict.stale`): the outcome of [`rebase`].
///
/// `Debug` prints counts only, like [`RichText`].
#[derive(Debug, Clone, PartialEq)]
pub enum Rebase {
    /// The stored document already has the local content (our own save landed): adopt its `updated_at`, nothing to
    /// save.
    Same,
    /// The stored document is the base with blocks appended elsewhere (MCP `append_to_note`, say): `document` is the
    /// local one with those blocks after it, to be saved against the stored `updated_at`.
    Rebased {
        /// The local document followed by the appended blocks (ids that collide with local ones reassigned). The
        /// local document unchanged when nothing was appended (only another field of the record changed).
        document: RichText,
        /// The number of top-level blocks appended; 0 when only another field changed.
        appended: usize,
    },
    /// Anything else (a remote edit or removal, or an append that would exceed the size limits): load the stored
    /// document and keep the local one for the user to copy.
    Reload,
}

/// Decides how a stale local document meets the stored one (FR-43, #52).
///
/// `base` is the document the server last confirmed to this editor, `unconfirmed` the document of a save whose answer
/// never came back (it may or may not have landed), `local` the editor's document, `latest` the one now stored. In
/// order:
/// 1. `local` has the content of `latest` → [`Rebase::Same`].
/// 2. `unconfirmed` has the content of `latest`: our save landed → `Rebased { local, 0 }`.
/// 3. `unconfirmed` is `base` with blocks appended **and** `latest` is `unconfirmed` with blocks appended: our save
///    landed, then something was appended → `local` followed by those blocks. The first condition keeps blocks the
///    user deleted in an unconfirmed save from coming back, and `[A]` + landed `[A,B]` + remote `C` gives `[A,B,C]`,
///    never `[A,B,B,C]`.
/// 4. `latest` is `base` with blocks appended ([`RichText::is_append_of`]) → `local` followed by those blocks, unless
///    `unconfirmed` is itself `base` with at least one block appended: we cannot tell whether that save landed, so
///    `latest` − `base` may hold the user's own blocks → [`Rebase::Reload`].
/// 5. Otherwise, or when an append would exceed the limits (see [`RichText::append`]) → [`Rebase::Reload`].
pub fn rebase(
    base: &RichText,
    unconfirmed: Option<&RichText>,
    local: &RichText,
    latest: &RichText,
) -> Rebase {
    if local.same_content(latest) {
        return Rebase::Same;
    }
    if let Some(unconfirmed) = unconfirmed {
        if unconfirmed.same_content(latest) {
            return Rebase::Rebased {
                document: local.clone(),
                appended: 0,
            };
        }
        if let Some(own) = RichText::is_append_of(base, unconfirmed) {
            if let Some(blocks) = RichText::is_append_of(unconfirmed, latest) {
                return append_after(local, blocks);
            }
            if !own.is_empty() {
                return Rebase::Reload;
            }
        }
    }
    match RichText::is_append_of(base, latest) {
        Some(blocks) => append_after(local, blocks),
        None => Rebase::Reload,
    }
}

/// `local` followed by `blocks`: [`Rebase::Reload`] when that is over the limits.
fn append_after(local: &RichText, blocks: Vec<Block>) -> Rebase {
    if blocks.is_empty() {
        return Rebase::Rebased {
            document: local.clone(),
            appended: 0,
        };
    }
    let appended = blocks.len();
    // `append` reads only the other document's blocks: its text is not needed.
    let added = RichText {
        document: Document(blocks),
        text: String::new(),
    };
    let mut document = local.clone();
    match document.append(&added) {
        Ok(()) => Rebase::Rebased { document, appended },
        Err(_) => Rebase::Reload,
    }
}

/// An empty paragraph without children.
fn is_empty_paragraph(block: &Block) -> bool {
    matches!(&block.kind, BlockKind::Paragraph { content, .. } if content.is_empty())
        && block.children.is_empty()
}

/// The length of `blocks` without its trailing empty paragraphs.
fn content_len(blocks: &[Block]) -> usize {
    blocks
        .iter()
        .rposition(|b| !is_empty_paragraph(b))
        .map_or(0, |i| i + 1)
}

/// The number of blocks, nested ones included.
fn count_blocks(blocks: &[Block]) -> usize {
    blocks.iter().map(|b| 1 + count_blocks(&b.children)).sum()
}

/// Counts the bytes written to it.
struct ByteCount(usize);

impl std::io::Write for ByteCount {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0 += buf.len();
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// `rich_text.too_large` when the canonical JSON of `document` is over `max_bytes`.
fn check_canonical_size(document: &Document, max_bytes: usize) -> Result<(), RichTextError> {
    let mut count = ByteCount(0);
    serde_json::to_writer(&mut count, document).map_err(|_| RichTextError::TOO_LARGE)?;
    if count.0 > max_bytes {
        return Err(RichTextError::TOO_LARGE);
    }
    Ok(())
}

fn collect_ids(blocks: &[Block], seen: &mut HashSet<String>) {
    for block in blocks {
        seen.insert(block.id.clone());
        collect_ids(&block.children, seen);
    }
}

/// Equality with ids ignored.
fn same_block(a: &Block, b: &Block) -> bool {
    a.kind == b.kind
        && a.children.len() == b.children.len()
        && a.children
            .iter()
            .zip(&b.children)
            .all(|(a, b)| same_block(a, b))
}

#[cfg(test)]
mod tests;

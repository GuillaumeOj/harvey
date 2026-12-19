//! The typed document: BlockNote 0.57.0's JSON shape, one Rust type per block and inline type.
//!
//! Field order is the serialisation order and matches BlockNote's (`id, type, props, content, children`; props in
//! schema order). Values are built by [`super::RichText`] only after validation, so the invariants of `spec.md`
//! (palette colours, heading level 1–3, unique ids, merged text runs) hold for every value a caller sees.
//! `Debug` never prints document content: it prints kinds and counts.

use std::fmt;

use serde::Serialize;
use specta::Type;

/// A document: BlockNote's bare block array.
#[derive(Clone, PartialEq, Default, Serialize, Type)]
#[serde(transparent)]
pub struct Document(pub Vec<Block>);

/// One block. Its `type`, `props` and `content` live in [`BlockKind`].
#[derive(Clone, PartialEq, Serialize, Type)]
pub struct Block {
    /// Opaque identity, 1–64 chars of `[A-Za-z0-9_-]`, unique within the document. Never compared as content.
    pub id: String,
    /// The block type with its props and content.
    #[serde(flatten)]
    pub kind: BlockKind,
    /// Nested blocks (`[]` when none).
    pub children: Vec<Block>,
}

/// A block type with its own props and content.
#[derive(Clone, PartialEq, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BlockKind {
    /// `paragraph`.
    Paragraph {
        /// Props.
        props: TextBlockProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `heading`.
    Heading {
        /// Props.
        props: HeadingProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `bulletListItem`.
    BulletListItem {
        /// Props.
        props: TextBlockProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `numberedListItem`.
    NumberedListItem {
        /// Props.
        props: NumberedListItemProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `checkListItem`.
    CheckListItem {
        /// Props.
        props: CheckListItemProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `toggleListItem`.
    ToggleListItem {
        /// Props.
        props: TextBlockProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `quote`.
    Quote {
        /// Props.
        props: QuoteProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `callout` (Harvey's custom block).
    Callout {
        /// Props.
        props: CalloutProps,
        /// Inline content.
        content: Vec<InlineContent>,
    },
    /// `codeBlock`: unstyled text runs only, `\n` kept.
    CodeBlock {
        /// Props.
        props: CodeBlockProps,
        /// Inline content (text without styles).
        content: Vec<InlineContent>,
    },
    /// `table`.
    Table {
        /// Props.
        props: TableProps,
        /// Rows and cells.
        content: TableContent,
    },
    /// `divider`: no content.
    Divider {
        /// Always `{}`.
        props: DividerProps,
    },
}

impl BlockKind {
    /// The BlockNote `type` name.
    pub const fn type_name(&self) -> &'static str {
        match self {
            Self::Paragraph { .. } => "paragraph",
            Self::Heading { .. } => "heading",
            Self::BulletListItem { .. } => "bulletListItem",
            Self::NumberedListItem { .. } => "numberedListItem",
            Self::CheckListItem { .. } => "checkListItem",
            Self::ToggleListItem { .. } => "toggleListItem",
            Self::Quote { .. } => "quote",
            Self::Callout { .. } => "callout",
            Self::CodeBlock { .. } => "codeBlock",
            Self::Table { .. } => "table",
            Self::Divider { .. } => "divider",
        }
    }

    /// The inline content of a text block (`None` for a table or a divider).
    pub fn inline(&self) -> Option<&[InlineContent]> {
        match self {
            Self::Paragraph { content, .. }
            | Self::Heading { content, .. }
            | Self::BulletListItem { content, .. }
            | Self::NumberedListItem { content, .. }
            | Self::CheckListItem { content, .. }
            | Self::ToggleListItem { content, .. }
            | Self::Quote { content, .. }
            | Self::Callout { content, .. }
            | Self::CodeBlock { content, .. } => Some(content),
            Self::Table { .. } | Self::Divider { .. } => None,
        }
    }

    pub(crate) fn inline_mut(&mut self) -> Option<&mut Vec<InlineContent>> {
        match self {
            Self::Paragraph { content, .. }
            | Self::Heading { content, .. }
            | Self::BulletListItem { content, .. }
            | Self::NumberedListItem { content, .. }
            | Self::CheckListItem { content, .. }
            | Self::ToggleListItem { content, .. }
            | Self::Quote { content, .. }
            | Self::Callout { content, .. }
            | Self::CodeBlock { content, .. } => Some(content),
            Self::Table { .. } | Self::Divider { .. } => None,
        }
    }
}

/// BlockNote's colour palette.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "lowercase")]
#[allow(missing_docs)]
pub enum Colour {
    #[default]
    Default,
    Gray,
    Brown,
    Red,
    Orange,
    Yellow,
    Green,
    Blue,
    Purple,
    Pink,
}

impl Colour {
    /// Every palette colour, in BlockNote's order.
    pub const ALL: [Self; 10] = [
        Self::Default,
        Self::Gray,
        Self::Brown,
        Self::Red,
        Self::Orange,
        Self::Yellow,
        Self::Green,
        Self::Blue,
        Self::Purple,
        Self::Pink,
    ];

    /// The JSON name.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Gray => "gray",
            Self::Brown => "brown",
            Self::Red => "red",
            Self::Orange => "orange",
            Self::Yellow => "yellow",
            Self::Green => "green",
            Self::Blue => "blue",
            Self::Purple => "purple",
            Self::Pink => "pink",
        }
    }

    pub(crate) fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.name() == s)
    }
}

/// Text alignment.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "lowercase")]
#[allow(missing_docs)]
pub enum TextAlignment {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

impl TextAlignment {
    pub(crate) fn parse(s: &str) -> Option<Self> {
        match s {
            "left" => Some(Self::Left),
            "center" => Some(Self::Center),
            "right" => Some(Self::Right),
            "justify" => Some(Self::Justify),
            _ => None,
        }
    }
}

/// Callout variant.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "lowercase")]
#[allow(missing_docs)]
pub enum CalloutVariant {
    #[default]
    Info,
    Warning,
    Success,
    Error,
}

impl CalloutVariant {
    pub(crate) fn parse(s: &str) -> Option<Self> {
        match s {
            "info" => Some(Self::Info),
            "warning" => Some(Self::Warning),
            "success" => Some(Self::Success),
            "error" => Some(Self::Error),
            _ => None,
        }
    }
}

/// Props of `paragraph`, `bulletListItem` and `toggleListItem`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct TextBlockProps {
    pub background_color: Colour,
    pub text_color: Colour,
    pub text_alignment: TextAlignment,
}

/// Props of `heading`.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct HeadingProps {
    pub background_color: Colour,
    pub text_color: Colour,
    pub text_alignment: TextAlignment,
    /// 1–3.
    pub level: u8,
    pub is_toggleable: bool,
}

impl Default for HeadingProps {
    fn default() -> Self {
        Self {
            background_color: Colour::Default,
            text_color: Colour::Default,
            text_alignment: TextAlignment::Left,
            level: 1,
            is_toggleable: false,
        }
    }
}

/// Props of `numberedListItem`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct NumberedListItemProps {
    pub background_color: Colour,
    pub text_color: Colour,
    pub text_alignment: TextAlignment,
    /// The first number of the list (≥ 1), present only when set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<u32>,
}

/// Props of `checkListItem`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct CheckListItemProps {
    pub background_color: Colour,
    pub text_color: Colour,
    pub text_alignment: TextAlignment,
    pub checked: bool,
}

/// Props of `quote` (no alignment in BlockNote).
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct QuoteProps {
    pub background_color: Colour,
    pub text_color: Colour,
}

/// Props of `callout`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[allow(missing_docs)]
pub struct CalloutProps {
    pub variant: CalloutVariant,
}

/// Props of `codeBlock`.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct CodeBlockProps {
    /// A Shiki language id, `[a-z0-9+#._-]{1,32}`; `text` by default.
    pub language: String,
}

impl Default for CodeBlockProps {
    fn default() -> Self {
        Self {
            language: "text".to_owned(),
        }
    }
}

impl fmt::Debug for CodeBlockProps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CodeBlockProps")
            .field("language_len", &self.language.len())
            .finish()
    }
}

/// Props of `table`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct TableProps {
    pub text_color: Colour,
}

/// Props of `divider`: always `{}`.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
pub struct DividerProps {}

/// The `type` tag of [`TableContent`].
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[allow(missing_docs)]
pub enum TableContentType {
    #[default]
    #[serde(rename = "tableContent")]
    TableContent,
}

/// The content of a `table` block.
#[derive(Clone, PartialEq, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TableContent {
    /// Always `"tableContent"`.
    #[serde(rename = "type")]
    pub kind: TableContentType,
    /// One entry per column: `null` until the column is resized.
    #[serde(serialize_with = "serialize_widths")]
    #[specta(type = Vec<Option<f64>>)]
    pub column_widths: Vec<Option<f64>>,
    /// How many leading rows are header rows; written only when set (BlockNote's `headerRows`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header_rows: Option<u32>,
    /// How many leading columns are header columns; written only when set (BlockNote's `headerCols`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header_cols: Option<u32>,
    /// The rows.
    pub rows: Vec<TableRow>,
}

/// Writes a whole-number width as an integer, as `JSON.stringify` does (`120`, not `120.0`).
fn serialize_widths<S: serde::Serializer>(
    widths: &[Option<f64>],
    serializer: S,
) -> Result<S::Ok, S::Error> {
    use serde::ser::SerializeSeq;
    let mut seq = serializer.serialize_seq(Some(widths.len()))?;
    for width in widths {
        match width {
            None => seq.serialize_element(&None::<()>)?,
            Some(w) if w.fract() == 0.0 && w.abs() < 9_007_199_254_740_992.0 => {
                #[allow(clippy::cast_possible_truncation)]
                let n = *w as i64;
                seq.serialize_element(&n)?;
            }
            Some(w) => seq.serialize_element(w)?,
        }
    }
    seq.end()
}

/// One table row.
#[derive(Clone, PartialEq, Default, Serialize, Type)]
pub struct TableRow {
    /// Its cells (a cell covered by a rowspan from above is absent).
    pub cells: Vec<TableCell>,
}

/// The `type` tag of [`TableCell`].
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[allow(missing_docs)]
pub enum TableCellType {
    #[default]
    #[serde(rename = "tableCell")]
    TableCell,
}

/// One table cell. BlockNote writes `content` before `props`.
#[derive(Clone, PartialEq, Default, Serialize, Type)]
pub struct TableCell {
    /// Always `"tableCell"`.
    #[serde(rename = "type")]
    pub kind: TableCellType,
    /// Inline content.
    pub content: Vec<InlineContent>,
    /// Props.
    pub props: TableCellProps,
}

/// Props of a table cell.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct TableCellProps {
    /// ≥ 1.
    pub colspan: u32,
    /// ≥ 1.
    pub rowspan: u32,
    pub background_color: Colour,
    pub text_color: Colour,
    pub text_alignment: TextAlignment,
}

impl Default for TableCellProps {
    fn default() -> Self {
        Self {
            colspan: 1,
            rowspan: 1,
            background_color: Colour::Default,
            text_color: Colour::Default,
            text_alignment: TextAlignment::Left,
        }
    }
}

/// Inline content.
#[derive(Clone, PartialEq, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum InlineContent {
    /// `{ type: "text", text, styles }`.
    Text(StyledText),
    /// `{ type: "link", href, content }`.
    Link(Link),
    /// `{ type: "mention", props }`.
    Mention {
        /// Props.
        props: MentionProps,
    },
    /// `{ type: "date", props }`.
    Date {
        /// Props.
        props: DateProps,
    },
}

/// A text run.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Type)]
pub struct StyledText {
    /// Non-empty once normalised.
    pub text: String,
    /// The marks set on it.
    pub styles: Styles,
}

impl StyledText {
    /// A run with `styles`.
    pub fn new(text: impl Into<String>, styles: Styles) -> Self {
        Self {
            text: text.into(),
            styles,
        }
    }
}

/// The marks of a text run. Only set marks are written (`{}` for plain text).
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[allow(missing_docs)]
pub struct Styles {
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub underline: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub strike: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub code: bool,
    /// Never `default` (dropped at normalisation).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_color: Option<Colour>,
    /// Never `default` (dropped at normalisation).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background_color: Option<Colour>,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(b: &bool) -> bool {
    !*b
}

/// A link. Its href passed [`crate::links::is_allowed_href`].
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct Link {
    /// The target.
    pub href: String,
    /// Its text runs (non-empty once normalised).
    pub content: Vec<LinkText>,
}

/// The content of a link: text runs only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LinkText {
    /// `{ type: "text", text, styles }`.
    Text(StyledText),
}

impl LinkText {
    /// The run.
    pub fn run(&self) -> &StyledText {
        match self {
            Self::Text(t) => t,
        }
    }
}

/// The entity a mention points at.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, serde::Deserialize, Type)]
#[serde(rename_all = "lowercase")]
#[allow(missing_docs)]
pub enum MentionEntity {
    Person,
    Company,
    Matter,
}

impl MentionEntity {
    /// The JSON name (also the `harvey://` host in Markdown).
    pub const fn name(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Company => "company",
            Self::Matter => "matter",
        }
    }

    pub(crate) fn parse(s: &str) -> Option<Self> {
        match s {
            "person" => Some(Self::Person),
            "company" => Some(Self::Company),
            "matter" => Some(Self::Matter),
            _ => None,
        }
    }
}

/// Props of a mention.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct MentionProps {
    /// The entity type.
    pub entity: MentionEntity,
    /// The entity id, a UUIDv7 in lower-case hyphenated text.
    pub id: String,
    /// The label shown, 1–200 chars.
    pub label: String,
}

/// Props of a date chip.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct DateProps {
    /// A real `YYYY-MM-DD` date.
    pub date: String,
}

// ---- Debug: kinds and counts only (NFR-02). ----

impl fmt::Debug for Document {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Document")
            .field("blocks", &self.0.len())
            .finish()
    }
}

impl fmt::Debug for Block {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Block")
            .field("type", &self.kind.type_name())
            .field("children", &self.children.len())
            .finish_non_exhaustive()
    }
}

impl fmt::Debug for BlockKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut s = f.debug_struct("BlockKind");
        s.field("type", &self.type_name());
        if let Some(inline) = self.inline() {
            s.field("inline", &inline.len());
        }
        s.finish_non_exhaustive()
    }
}

impl fmt::Debug for TableContent {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TableContent")
            .field("columns", &self.column_widths.len())
            .field("rows", &self.rows.len())
            .finish_non_exhaustive()
    }
}

impl fmt::Debug for TableRow {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TableRow")
            .field("cells", &self.cells.len())
            .finish()
    }
}

impl fmt::Debug for TableCell {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TableCell")
            .field("inline", &self.content.len())
            .field("props", &self.props)
            .finish_non_exhaustive()
    }
}

impl fmt::Debug for InlineContent {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Text(t) => t.fmt(f),
            Self::Link(l) => l.fmt(f),
            Self::Mention { props } => props.fmt(f),
            Self::Date { props } => props.fmt(f),
        }
    }
}

impl fmt::Debug for StyledText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StyledText")
            .field("len", &self.text.len())
            .field("styles", &self.styles)
            .finish()
    }
}

impl fmt::Debug for Link {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Link")
            .field("runs", &self.content.len())
            .finish_non_exhaustive()
    }
}

impl fmt::Debug for LinkText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.run().fmt(f)
    }
}

impl fmt::Debug for MentionProps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Mention")
            .field("entity", &self.entity)
            .finish_non_exhaustive()
    }
}

impl fmt::Debug for DateProps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Date").finish_non_exhaustive()
    }
}

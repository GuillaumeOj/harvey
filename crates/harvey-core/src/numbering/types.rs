//! The typed vocabulary of numbering schemes, the presets, and the DTOs the app exchanges. `Debug` of a DTO never
//! shows a pattern, a code or a reference.

use std::fmt;

use serde::{Deserialize, Serialize};

use super::NumberingError;
use crate::Id;
use crate::text_enum::text_enum;

/// What a scheme numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum NumberingTarget {
    /// Matter references.
    Matter,
    /// Invoice numbers.
    Invoice,
}

text_enum!(NumberingTarget {
    Matter => "matter",
    Invoice => "invoice",
});

/// When the sequence starts again at 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum NumberingReset {
    /// Never.
    Never,
    /// Each calendar year.
    Yearly,
    /// Each calendar month.
    Monthly,
}

text_enum!(NumberingReset {
    Never => "never",
    Yearly => "yearly",
    Monthly => "monthly",
});

/// Which references share one sequence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum NumberingScope {
    /// All of them.
    Global,
    /// Those of one practice area.
    PracticeArea,
}

text_enum!(NumberingScope {
    Global => "global",
    PracticeArea => "practice_area",
});

/// A ready-made scheme (FR-32).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub struct NumberingPreset {
    /// The pattern.
    pub pattern: &'static str,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
}

/// The presets, the default one first.
pub const PRESETS: &[NumberingPreset] = &[
    NumberingPreset {
        pattern: "{YYYY}-{SEQ:4}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::Global,
    },
    NumberingPreset {
        pattern: "{YY}/{SEQ:3}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::Global,
    },
    NumberingPreset {
        pattern: "{AREA}-{YYYY}-{SEQ:3}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::PracticeArea,
    },
];

/// A stored scheme, as the app shows it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct NumberingScheme {
    /// UUIDv7 (the seeded one is fixed).
    pub id: Id,
    /// What it numbers.
    pub target: NumberingTarget,
    /// The pattern.
    pub pattern: String,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
}

crate::redacted_debug!(NumberingScheme, id);

/// The active scheme of a target and what goes with it on the settings screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct NumberingState {
    /// The active scheme.
    pub scheme: NumberingScheme,
    /// The counter for today (and for `practice_area_id` with a per-area scope).
    pub next_value: u32,
    /// The first active practice area: a default for the preview's area picker.
    pub practice_area_id: Option<Id>,
    /// The presets, the default one first.
    pub presets: Vec<NumberingPreset>,
}

/// The input of `NumberingService::update`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct NumberingUpdate {
    /// What the scheme numbers.
    pub target: NumberingTarget,
    /// The pattern; trimmed by the service.
    pub pattern: String,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
}

impl fmt::Debug for NumberingUpdate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NumberingUpdate")
            .field("target", &self.target)
            .field("reset", &self.reset)
            .field("scope", &self.scope)
            .finish_non_exhaustive()
    }
}

/// The input of `NumberingService::preview`: a scheme that may not be saved, and sample values.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct NumberingPreviewInput {
    /// What the scheme numbers.
    pub target: NumberingTarget,
    /// The pattern; trimmed by the service.
    pub pattern: String,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
    /// The practice area, for `{AREA}` and a per-area counter.
    pub practice_area_id: Option<Id>,
    /// A sample client short code, for `{CLIENT}`.
    pub client_short_code: Option<String>,
}

impl fmt::Debug for NumberingPreviewInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NumberingPreviewInput")
            .field("target", &self.target)
            .field("reset", &self.reset)
            .field("scope", &self.scope)
            .field("practice_area_id", &self.practice_area_id)
            .finish_non_exhaustive()
    }
}

/// The next reference of a scheme, or why it has none.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct NumberingPreview {
    /// `None` exactly when `errors` is not empty.
    pub reference: Option<String>,
    /// The counter: the lowest value `set_next` accepts. The reference holds a higher one when that number is taken.
    pub next_value: Option<u32>,
    /// Every error at once.
    pub errors: Vec<NumberingIssue>,
}

impl fmt::Debug for NumberingPreview {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NumberingPreview")
            .field("next_value", &self.next_value)
            .field("errors", &self.errors)
            .finish_non_exhaustive()
    }
}

/// One [`NumberingError`] as the app gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct NumberingIssue {
    /// The field the error is about.
    pub field: String,
    /// The message key.
    pub key: String,
}

impl From<NumberingError> for NumberingIssue {
    fn from(e: NumberingError) -> Self {
        Self {
            field: e.field().to_owned(),
            key: e.key().to_owned(),
        }
    }
}

/// The input of `NumberingService::set_next`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct NumberingSetNext {
    /// What the scheme numbers.
    pub target: NumberingTarget,
    /// The next sequence value, 1 to 99 999 999.
    #[specta(type = specta_typescript::Number)]
    pub value: i64,
    /// The practice area, with a per-area scope.
    pub practice_area_id: Option<Id>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::numbering::{RenderCtx, render, validate};

    #[test]
    fn stored_text_is_the_serde_name() {
        for v in NumberingTarget::ALL {
            assert_eq!(serde_json::to_value(v).unwrap(), json!(v.as_str()));
            assert_eq!(NumberingTarget::parse(v.as_str()), Some(*v));
        }
        for v in NumberingReset::ALL {
            assert_eq!(serde_json::to_value(v).unwrap(), json!(v.as_str()));
            assert_eq!(NumberingReset::parse(v.as_str()), Some(*v));
        }
        for v in NumberingScope::ALL {
            assert_eq!(serde_json::to_value(v).unwrap(), json!(v.as_str()));
            assert_eq!(NumberingScope::parse(v.as_str()), Some(*v));
        }
    }

    #[test]
    fn the_presets_give_the_references_of_the_spec() {
        let cases = [(42, "2026-0042"), (42, "26/042"), (1, "FAM-2026-001")];
        assert_eq!(PRESETS.len(), cases.len());
        for (preset, (seq, reference)) in PRESETS.iter().zip(cases) {
            let pattern = validate(
                preset.pattern,
                preset.reset,
                preset.scope,
                NumberingTarget::Matter,
            )
            .unwrap();
            let ctx = RenderCtx {
                local_date: "2026-07-14".parse().unwrap(),
                seq,
                area_code: Some("FAM"),
                client_short_code: None,
            };
            assert_eq!(render(&pattern, &ctx).unwrap(), reference);
        }
    }
}

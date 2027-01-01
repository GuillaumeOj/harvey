//! The typed vocabulary of numbering schemes, the presets, and the DTOs the app exchanges. `Debug` of a DTO never
//! shows a pattern, a code or a reference.

use std::fmt;

use serde::{Deserialize, Serialize};

use super::{NumberingError, Pattern, RenderCtx, render};
use crate::text_enum::text_enum;
use crate::{CoreError, Id, LocalDate};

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

/// Which ready-made scheme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum NumberingPresetId {
    /// `{YYYY}-{SEQ:4}`, the default.
    Year,
    /// `{YY}/{SEQ:3}`.
    ShortYear,
    /// `{AREA}-{YYYY}-{SEQ:3}`, one sequence per practice area.
    AreaYear,
}

/// The sample code of [`NumberingPreset::example`], whatever the practice areas are.
const EXAMPLE_AREA: &str = "FAM";

/// A ready-made scheme (FR-32), with an illustration of its references.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct NumberingPreset {
    /// Which one.
    pub id: NumberingPresetId,
    /// The pattern.
    pub pattern: &'static str,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
    /// A reference of today with a sample sequence and code. It reads no counter.
    pub example: String,
}

/// A preset before its example is rendered.
#[derive(Debug, Clone, Copy)]
pub struct PresetDef {
    /// Which one.
    pub id: NumberingPresetId,
    /// The pattern.
    pub pattern: &'static str,
    /// When its sequence starts again.
    pub reset: NumberingReset,
    /// Which references share its sequence.
    pub scope: NumberingScope,
    /// The sequence value of its example.
    example_seq: u32,
}

impl PresetDef {
    /// The preset as the app shows it on `today`.
    fn on(&self, today: LocalDate) -> Result<NumberingPreset, CoreError> {
        let pattern = Pattern::parse(self.pattern).map_err(|_| CoreError::Internal)?;
        let example = render(
            &pattern,
            &RenderCtx {
                local_date: today,
                seq: self.example_seq,
                area_code: Some(EXAMPLE_AREA),
                client_short_code: None,
            },
        )?;
        Ok(NumberingPreset {
            id: self.id,
            pattern: self.pattern,
            reset: self.reset,
            scope: self.scope,
            example,
        })
    }
}

/// The presets, the default one first.
pub const PRESETS: &[PresetDef] = &[
    PresetDef {
        id: NumberingPresetId::Year,
        pattern: "{YYYY}-{SEQ:4}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::Global,
        example_seq: 42,
    },
    PresetDef {
        id: NumberingPresetId::ShortYear,
        pattern: "{YY}/{SEQ:3}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::Global,
        example_seq: 42,
    },
    PresetDef {
        id: NumberingPresetId::AreaYear,
        pattern: "{AREA}-{YYYY}-{SEQ:3}",
        reset: NumberingReset::Yearly,
        scope: NumberingScope::PracticeArea,
        example_seq: 1,
    },
];

/// Every preset with its example for `today`.
///
/// # Errors
///
/// `Internal` if a built-in pattern does not render.
pub fn presets(today: LocalDate) -> Result<Vec<NumberingPreset>, CoreError> {
    PRESETS.iter().map(|p| p.on(today)).collect()
}

impl PresetDef {
    /// Whether the stored text of a scheme is this preset.
    pub(crate) fn is(&self, pattern: &str, reset: NumberingReset, scope: NumberingScope) -> bool {
        self.pattern == pattern && self.reset == reset && self.scope == scope
    }
}

/// The definition of `id`.
#[must_use]
pub fn preset(id: NumberingPresetId) -> &'static PresetDef {
    match id {
        NumberingPresetId::Year => &PRESETS[0],
        NumberingPresetId::ShortYear => &PRESETS[1],
        NumberingPresetId::AreaYear => &PRESETS[2],
    }
}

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
    /// Preview as if `set_next` had moved the counter to this value.
    #[specta(type = Option<specta_typescript::Number>)]
    pub start_at: Option<i64>,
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
    /// With errors, it is given only when `start_at` is refused.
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
    use crate::numbering::validate;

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
        let shown = presets("2026-07-14".parse().unwrap()).unwrap();
        let cases = [
            (NumberingPresetId::Year, "2026-0042"),
            (NumberingPresetId::ShortYear, "26/042"),
            (NumberingPresetId::AreaYear, "FAM-2026-001"),
        ];
        assert_eq!(shown.len(), cases.len());
        for (shown, (id, example)) in shown.iter().zip(cases) {
            assert_eq!((shown.id, shown.example.as_str()), (id, example));
            assert_eq!(preset(id).id, id);
            validate(
                shown.pattern,
                shown.reset,
                shown.scope,
                NumberingTarget::Matter,
            )
            .unwrap();
        }
        for (id, name) in [
            (NumberingPresetId::Year, "year"),
            (NumberingPresetId::ShortYear, "short_year"),
            (NumberingPresetId::AreaYear, "area_year"),
        ] {
            assert_eq!(serde_json::to_value(id).unwrap(), json!(name));
        }
    }

    #[test]
    fn an_example_follows_the_year_of_the_day() {
        let shown = presets("2027-01-01".parse().unwrap()).unwrap();
        let examples: Vec<&str> = shown.iter().map(|p| p.example.as_str()).collect();
        assert_eq!(examples, ["2027-0042", "27/042", "FAM-2027-001"]);
    }
}

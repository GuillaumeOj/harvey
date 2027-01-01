//! The typed vocabulary of numbering schemes, and the presets.

use serde::{Deserialize, Serialize};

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

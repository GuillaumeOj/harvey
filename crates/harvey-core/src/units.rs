//! Money and duration units: plain integers with a name, so a rate cannot be added to an amount by accident.
//!
//! All are `serde` transparent, exported by specta as a TypeScript `number` (the i64 ones through
//! `specta_typescript::Number`, because specta refuses i64 by default), stored by sqlx as the inner integer. None
//! implements `Display`: the UI formats money.

use crate::CoreError;

macro_rules! unit {
    ($(#[$doc:meta])* $name:ident($(#[$field:meta])* $inner:ty)) => {
        $(#[$doc])*
        #[derive(
            Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default,
            serde::Serialize, serde::Deserialize, specta::Type, sqlx::Type,
        )]
        #[serde(transparent)]
        #[sqlx(transparent)]
        pub struct $name($(#[$field])* pub $inner);

        impl $name {
            /// Sum, or `amount.overflow` when it does not fit.
            ///
            /// # Errors
            /// `Validation { field: "amount", key: "amount.overflow" }` on overflow.
            pub fn checked_add(self, other: Self) -> Result<Self, CoreError> {
                self.0.checked_add(other.0).map(Self).ok_or_else(CoreError::amount_overflow)
            }

            /// Difference, or `amount.overflow` when it does not fit.
            ///
            /// # Errors
            /// `Validation { field: "amount", key: "amount.overflow" }` on overflow.
            pub fn checked_sub(self, other: Self) -> Result<Self, CoreError> {
                self.0.checked_sub(other.0).map(Self).ok_or_else(CoreError::amount_overflow)
            }
        }
    };
}

unit! {
    /// An amount of money in cents.
    Cents(#[specta(type = specta_typescript::Number)] i64)
}
unit! {
    /// A duration in seconds.
    Seconds(#[specta(type = specta_typescript::Number)] i64)
}
unit! {
    /// An hourly rate in cents per hour.
    RateCents(#[specta(type = specta_typescript::Number)] i64)
}
unit! {
    /// A quantity in thousandths (quantities, VAT-free ratios).
    Milli(#[specta(type = specta_typescript::Number)] i64)
}
unit! {
    /// A ratio in basis points (1 % = 100).
    BasisPoints(i32)
}

/// `numerator / denominator` rounded half away from zero: `5/2 → 3`, `-5/2 → -3`, `-1/2 → -1`, `1/3 → 0`.
///
/// For hourly billing (FR-73): `round_half_up(rounded_seconds * rate_cents, 3600)`.
///
/// # Errors
/// `amount.division_by_zero` when `denominator` is 0, `amount.overflow` when the result does not fit in `i64`.
pub fn round_half_up(numerator: i128, denominator: i128) -> Result<i64, CoreError> {
    if denominator == 0 {
        return Err(CoreError::Validation {
            field: "amount",
            key: "amount.division_by_zero",
        });
    }
    let overflow = CoreError::amount_overflow;
    let quotient = numerator.checked_div(denominator).ok_or_else(overflow)?;
    let remainder = numerator.checked_rem(denominator).ok_or_else(overflow)?;
    // |remainder| < |denominator| <= 2^127, so doubling fits in u128.
    let away = remainder.unsigned_abs() * 2 >= denominator.unsigned_abs();
    let rounded = if away {
        let step = if (numerator < 0) == (denominator < 0) {
            1
        } else {
            -1
        };
        quotient.checked_add(step).ok_or_else(overflow)?
    } else {
        quotient
    };
    i64::try_from(rounded).map_err(|_| overflow())
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    const DIV_ZERO: CoreError = CoreError::Validation {
        field: "amount",
        key: "amount.division_by_zero",
    };

    #[test]
    fn round_half_up_table() {
        let cases: [(i128, i128, i64); 20] = [
            (5, 2, 3),
            (-5, 2, -3),
            (5, -2, -3),
            (-5, -2, 3),
            (-1, 2, -1),
            (1, 2, 1),
            (1, 3, 0),
            (2, 3, 1),
            (-1, 3, 0),
            (-2, 3, -1),
            (0, 7, 0),
            (7, 1, 7),
            (-7, 1, -7),
            (4, 2, 2),
            (7, 2, 4),
            (-7, 2, -4),
            // FR-73: rounded_s * rate_cents / 3600.
            (900 * 10_000, 3600, 2500),
            (10_000, 3600, 3),
            (719 * 5_000, 3600, 999),
            (-900 * 10_001, 3600, -2500),
        ];
        for (n, d, want) in cases {
            assert_eq!(round_half_up(n, d), Ok(want), "{n}/{d}");
        }
    }

    #[test]
    fn round_half_up_errors() {
        assert_eq!(round_half_up(1, 0), Err(DIV_ZERO));
        assert_eq!(round_half_up(0, 0), Err(DIV_ZERO));
        let overflow = Err(CoreError::amount_overflow());
        assert_eq!(round_half_up(i128::from(i64::MAX) + 1, 1), overflow);
        assert_eq!(round_half_up(i128::from(i64::MIN) - 1, 1), overflow);
        assert_eq!(round_half_up(i128::MIN, -1), overflow);
        assert_eq!(round_half_up(i128::MAX, 1), overflow);
        assert_eq!(round_half_up(i128::MAX, 2), overflow);
        assert_eq!(round_half_up(i128::from(i64::MAX), 1), Ok(i64::MAX));
        assert_eq!(round_half_up(i128::from(i64::MIN), 1), Ok(i64::MIN));
        assert_eq!(round_half_up(i128::MAX, i128::MAX), Ok(1));
        assert_eq!(round_half_up(i128::MIN, i128::MIN), Ok(1));
        assert_eq!(round_half_up(i128::MIN + 1, i128::MAX), Ok(-1));
    }

    proptest! {
        #[test]
        fn odd_symmetry(x in -1_000_000_000_000_000_i128..1_000_000_000_000_000, d in prop_oneof![-100_000_i128..-1, 1_i128..100_000]) {
            prop_assert_eq!(round_half_up(-x, d), round_half_up(x, d).map(|v| -v));
        }

        #[test]
        fn result_is_within_half_of_the_exact_quotient(n in -1_000_000_i128..1_000_000, d in 1_i128..1000) {
            let r = i128::from(round_half_up(n, d).unwrap());
            prop_assert!((2 * (r * d - n)).abs() <= d);
        }
    }

    #[test]
    fn checked_arithmetic() {
        assert_eq!(Cents(2).checked_add(Cents(3)), Ok(Cents(5)));
        assert_eq!(Cents(2).checked_sub(Cents(3)), Ok(Cents(-1)));
        let overflow = CoreError::amount_overflow();
        assert_eq!(Cents(i64::MAX).checked_add(Cents(1)), Err(overflow));
        assert_eq!(Seconds(i64::MIN).checked_sub(Seconds(1)), Err(overflow));
        assert_eq!(RateCents(1).checked_add(RateCents(1)), Ok(RateCents(2)));
        assert_eq!(Milli(i64::MAX).checked_add(Milli(1)), Err(overflow));
        assert_eq!(
            BasisPoints(i32::MAX).checked_add(BasisPoints(1)),
            Err(overflow)
        );
        assert_eq!(
            BasisPoints(1).checked_sub(BasisPoints(1)),
            Ok(BasisPoints(0))
        );
        assert_eq!(Cents::default(), Cents(0));
    }

    #[test]
    fn serde_is_the_bare_integer() {
        assert_eq!(serde_json::to_string(&Cents(-250)).unwrap(), "-250");
        assert_eq!(
            serde_json::from_str::<BasisPoints>("2000").unwrap(),
            BasisPoints(2000)
        );
    }

    #[test]
    fn specta_exports_a_number() {
        let mut types = specta::Types::default();
        for dt in [
            <Cents as specta::Type>::definition(&mut types),
            <Seconds as specta::Type>::definition(&mut types),
            <RateCents as specta::Type>::definition(&mut types),
            <Milli as specta::Type>::definition(&mut types),
            <BasisPoints as specta::Type>::definition(&mut types),
        ] {
            let ts = specta_typescript::primitives::inline(
                &specta_typescript::Typescript::default(),
                &types,
                &dt,
            )
            .unwrap();
            assert_eq!(ts, "number");
        }
    }

    #[tokio::test]
    async fn sqlx_stores_the_bare_integer() {
        use sqlx::{Connection, Row, SqliteConnection};
        let mut c = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        let row = sqlx::query("SELECT ? AS c, ? AS b")
            .bind(Cents(1234))
            .bind(BasisPoints(-5))
            .fetch_one(&mut c)
            .await
            .unwrap();
        assert_eq!(row.get::<Cents, _>("c"), Cents(1234));
        assert_eq!(row.get::<i64, _>("c"), 1234);
        assert_eq!(row.get::<BasisPoints, _>("b"), BasisPoints(-5));
    }
}

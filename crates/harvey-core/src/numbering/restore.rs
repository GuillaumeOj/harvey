//! [`NumberingCounters`]: a restore never makes a number come back (FR-137).
//!
//! A mark is `numbering:<target>:<reset>:<scope>:<period_key>:<scope_key>`: the family of a counter, without the id of
//! a scheme, so that it still counts when the scheme was changed after the backup.

use std::collections::BTreeMap;

use harvey_db::repos::numbering as repo;
use sqlx::SqliteConnection;

use super::counter::{CounterKey, next_value};
use super::{NumberingReset, NumberingScope, NumberingTarget};
use crate::backup::restore::{RestoreFuture, RestoreHook};
use crate::{Actor, Clock, Id, SystemClock};

const PREFIX: &str = "numbering";

/// The numbering part of a restore. The live side is best effort: a damaged live database must not stop the restore
/// that repairs it.
#[derive(Debug, Clone, Copy, Default)]
pub struct NumberingCounters;

fn mark_key(key: &CounterKey) -> String {
    let CounterKey {
        target,
        reset,
        scope,
        period_key,
        scope_key,
    } = key;
    format!("{PREFIX}:{target}:{reset}:{scope}:{period_key}:{scope_key}")
}

/// `None` for a key of another feature, and for one that this build cannot read.
fn parse_mark(mark: &str) -> Option<CounterKey> {
    let parts: Vec<&str> = mark.split(':').collect();
    let [PREFIX, target, reset, scope, period_key, scope_key] = parts[..] else {
        return None;
    };
    let shape: String = period_key
        .chars()
        .map(|c| if c.is_ascii_digit() { '0' } else { c })
        .collect();
    if !["", "0000", "0000-00"].contains(&shape.as_str()) {
        return None;
    }
    if !scope_key.is_empty() && scope_key.parse::<Id>().ok()?.to_string() != scope_key {
        return None;
    }
    Some(CounterKey {
        target: NumberingTarget::parse(target)?,
        reset: NumberingReset::parse(reset)?,
        scope: NumberingScope::parse(scope)?,
        period_key: period_key.to_owned(),
        scope_key: scope_key.to_owned(),
    })
}

/// The mark of a live counter, if the row makes one that the file and [`parse_mark`] accept.
fn live_mark(row: &repo::CounterRow) -> Option<(String, i64)> {
    let key = CounterKey {
        target: NumberingTarget::parse(&row.target)?,
        reset: NumberingReset::parse(&row.reset)?,
        scope: NumberingScope::parse(&row.scope)?,
        period_key: row.period_key.clone(),
        scope_key: row.scope_key.clone(),
    };
    let mark = mark_key(&key);
    let readable = parse_mark(&mark).is_some() && u32::try_from(row.next_value).is_ok();
    readable.then_some((mark, row.next_value))
}

impl RestoreHook for NumberingCounters {
    fn name(&self) -> &'static str {
        "numbering_counters"
    }

    /// Copies the live schemes that the copy lacks, as inactive rows: a scheme chosen after the backup keeps its
    /// family, which [`raise_counters`](RestoreHook::raise_counters) needs.
    fn before_copy<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            let schemes = match repo::schemes(live).await {
                Ok(schemes) => schemes,
                Err(error) => {
                    tracing::warn!(%error, "live numbering schemes not read");
                    return Ok(());
                }
            };
            for mut scheme in schemes {
                scheme.active = false;
                repo::insert_scheme_if_absent(prepared, &scheme).await?;
            }
            Ok(())
        })
    }

    fn live_counters<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<(String, i64)>> {
        Box::pin(async move {
            match repo::highest_counters(live).await {
                Ok(rows) => {
                    let marks: Vec<_> = rows.iter().filter_map(live_mark).collect();
                    let unreadable = rows.len() - marks.len();
                    if unreadable > 0 {
                        tracing::warn!(unreadable, "live numbering counters not read");
                    }
                    Ok(marks)
                }
                Err(error) => {
                    tracing::warn!(%error, "live numbering counters not read");
                    Ok(Vec::new())
                }
            }
        })
    }

    fn raise_counters<'a>(
        &'a self,
        prepared: &'a mut SqliteConnection,
        marks: &'a BTreeMap<String, i64>,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            let (now, user) = (SystemClock.now(), Actor::app().user_id);
            for (mark, &value) in marks {
                let Some(key) = parse_mark(mark) else {
                    continue;
                };
                if u32::try_from(value).is_err()
                    || value <= i64::from(next_value(prepared, &key).await?)
                {
                    continue;
                }
                let Some(scheme) = repo::family_scheme(prepared, key.family()).await? else {
                    continue;
                };
                repo::upsert_counter(
                    prepared,
                    scheme,
                    &key.period_key,
                    &key.scope_key,
                    value,
                    now,
                    user,
                )
                .await?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mark_reads_back() {
        let area = Id::new().to_string();
        for (period_key, scope_key) in [("", ""), ("2026", area.as_str()), ("2026-03", "")] {
            let key = CounterKey {
                target: NumberingTarget::Matter,
                reset: NumberingReset::Monthly,
                scope: NumberingScope::PracticeArea,
                period_key: period_key.to_owned(),
                scope_key: scope_key.to_owned(),
            };
            assert_eq!(parse_mark(&mark_key(&key)), Some(key));
        }
        assert_eq!(
            mark_key(&parse_mark("numbering:matter:yearly:global:2026:").unwrap()),
            "numbering:matter:yearly:global:2026:"
        );
    }

    #[test]
    fn other_and_unreadable_keys_are_skipped() {
        for mark in [
            "e2e:counter",
            "numbering:matter:yearly:global:2026",
            "numbering:matter:yearly:global:2026::",
            "numbering:estimate:yearly:global:2026:",
            "numbering:matter:weekly:global:2026:",
            "numbering:matter:yearly:team:2026:",
            "numbering:matter:yearly:global:26:",
            "numbering:matter:yearly:global:2026:fam",
        ] {
            assert_eq!(parse_mark(mark), None, "{mark}");
        }
    }
}

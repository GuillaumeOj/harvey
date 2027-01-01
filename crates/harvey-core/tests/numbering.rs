//! `harvey_core::numbering` on a real database (#69): the service, `allocate`, the counters, and the test-only table
//! `ref_taken` as the registry of references in use.

mod common;

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

use NumberingReset::{Monthly, Never, Yearly};
use NumberingScope::{Global, PracticeArea};
use NumberingTarget::{Invoice, Matter};
use common::{migrated_with, ref_value, second_process};
use harvey_core::numbering::{
    AllocateCtx, NumberingPreviewInput, NumberingReset, NumberingScope, NumberingService,
    NumberingSetNext, NumberingTarget, NumberingUpdate, PRESETS, ReferenceColumn,
    allocate_with_columns, creation_date,
};
use harvey_core::reference::{RefList, ReferenceService};
use harvey_core::{Change, CoreError, Ctx, FakeClock, Id, UtcInstant};
use proptest::prelude::*;

const TAKEN_SQL: &str = "CREATE TABLE ref_taken (reference TEXT NOT NULL) STRICT;";

static COLUMNS: &[ReferenceColumn] = &[ReferenceColumn {
    target: Matter,
    table: "ref_taken",
    column: "reference",
}];

const SEEDED_SCHEME: &str = "0190a5c0-0000-7000-8000-000000000002";

struct Env {
    _tmp: tempfile::TempDir,
    clock: FakeClock,
    ctx: Ctx,
    svc: NumberingService,
    lists: ReferenceService,
}

fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

fn not_found(entity: &'static str) -> CoreError {
    CoreError::NotFound { entity }
}

fn instant(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

fn scheme(pattern: &str, reset: NumberingReset, scope: NumberingScope) -> NumberingUpdate {
    NumberingUpdate {
        target: Matter,
        pattern: pattern.to_owned(),
        reset,
        scope,
    }
}

fn sample(
    pattern: &str,
    reset: NumberingReset,
    scope: NumberingScope,
    area: Option<Id>,
) -> NumberingPreviewInput {
    NumberingPreviewInput {
        target: Matter,
        pattern: pattern.to_owned(),
        reset,
        scope,
        practice_area_id: area,
        client_short_code: None,
        start_at: None,
    }
}

fn next(value: i64, area: Option<Id>) -> NumberingSetNext {
    NumberingSetNext {
        target: Matter,
        value,
        practice_area_id: area,
    }
}

/// Allocates as a matter creation does: in the transaction that stores the reference and records its row. `fail` then rolls back.
async fn create_matter(ctx: &Ctx, area: Option<Id>, fail: bool) -> Result<String, CoreError> {
    let clock = Arc::clone(ctx.clock());
    ctx.write(|tx| {
        let clock = Arc::clone(&clock);
        Box::pin(async move {
            let input = AllocateCtx {
                local_date: creation_date(tx, clock.as_ref()),
                practice_area_id: area,
                client_short_code: Some("DUP"),
            };
            let reference = allocate_with_columns(COLUMNS, tx, Matter, &input).await?;
            sqlx::query("INSERT INTO ref_taken (reference) VALUES (?)")
                .bind(&reference)
                .execute(tx.conn())
                .await?;
            tx.record(Change::create("matter", Id::new(), serde_json::json!({})))
                .await?;
            if fail {
                return Err(CoreError::Internal);
            }
            Ok(reference)
        })
    })
    .await
}

impl Env {
    async fn new() -> Self {
        let (tmp, clock, ctx) = migrated_with("ref_taken", TAKEN_SQL).await;
        clock.set(instant("2026-06-15T10:00:00.000Z"));
        let lists = ReferenceService::new(ctx.clone());
        lists.seed_defaults_if_empty().await.unwrap();
        Self {
            _tmp: tmp,
            svc: NumberingService::with_columns(ctx.clone(), COLUMNS),
            clock,
            ctx,
            lists,
        }
    }

    async fn area(&self, label: &str) -> Id {
        ref_value(&self.lists, RefList::PracticeArea, label)
            .await
            .id
    }

    async fn allocate(&self) -> String {
        create_matter(&self.ctx, None, false).await.unwrap()
    }

    async fn allocate_in(&self, area: Id) -> String {
        create_matter(&self.ctx, Some(area), false).await.unwrap()
    }

    async fn update(&self, pattern: &str, reset: NumberingReset, scope: NumberingScope) {
        self.svc
            .update(&scheme(pattern, reset, scope))
            .await
            .unwrap();
    }

    async fn next_value(&self) -> u32 {
        self.svc.get(Matter).await.unwrap().next_value
    }

    async fn take(&self, reference: &str) {
        let reference = reference.to_owned();
        harvey_db::write(self.ctx.db(), |c| {
            let reference = reference.clone();
            Box::pin(async move {
                sqlx::query("INSERT INTO ref_taken (reference) VALUES (?)")
                    .bind(reference)
                    .execute(c)
                    .await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
        .unwrap();
    }

    async fn rows(&self, sql: &'static str) -> Vec<String> {
        self.ctx
            .read(|c| Box::pin(async move { Ok(sqlx::query_scalar(sql).fetch_all(c).await?) }))
            .await
            .unwrap()
    }

    /// Everything a read-only call must leave as it is.
    async fn state(&self) -> Vec<String> {
        self.rows(
            "SELECT json_array(id, entity, action, before_json, after_json) FROM change_log \
             UNION ALL SELECT json_array(id, pattern, active, updated_at) FROM numbering_scheme \
             UNION ALL SELECT json_array(scheme_id, period_key, scope_key, next_value, updated_at) \
             FROM numbering_counter UNION ALL SELECT reference FROM ref_taken",
        )
        .await
    }

    /// `change_log` rows of the numbering entities.
    async fn log(&self) -> Vec<(String, String, String, Option<String>, Option<String>)> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    Ok(sqlx::query_as(
                        "SELECT entity, entity_id, action, before_json, after_json FROM change_log \
                         WHERE entity LIKE 'numbering%' ORDER BY id",
                    )
                    .fetch_all(c)
                    .await?)
                })
            })
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn get_shows_the_seeded_scheme() {
    let env = Env::new().await;
    let state = env.svc.get(Matter).await.unwrap();
    assert_eq!(state.scheme.id.to_string(), SEEDED_SCHEME);
    assert_eq!(state.scheme.pattern, "{YYYY}-{SEQ:4}");
    assert_eq!((state.scheme.reset, state.scheme.scope), (Yearly, Global));
    assert_eq!(state.next_value, 1);
    assert_eq!(
        state.practice_area_id,
        Some(env.area("Droit de la famille").await)
    );
    let today = state.presets.iter().map(|p| p.pattern);
    assert!(today.eq(PRESETS.iter().map(|p| p.pattern)));
    assert!(!format!("{:?}", state.scheme).contains("SEQ"));
}

#[tokio::test]
async fn invoices_have_no_scheme_yet() {
    let env = Env::new().await;
    let none = not_found("numbering_scheme");
    let before = env.state().await;
    assert_eq!(env.svc.get(Invoice).await.unwrap_err(), none);
    let update = NumberingUpdate {
        target: Invoice,
        ..scheme("{SEQ:4}", Never, Global)
    };
    assert_eq!(env.svc.update(&update).await.unwrap_err(), none);
    let set = NumberingSetNext {
        target: Invoice,
        ..next(5, None)
    };
    assert_eq!(env.svc.set_next(&set).await.unwrap_err(), none);
    assert_eq!(env.state().await, before);
    // A preview needs no stored scheme.
    let preview = env
        .svc
        .preview(&NumberingPreviewInput {
            target: Invoice,
            ..sample("F{YY}-{SEQ:3}", Yearly, Global, None)
        })
        .await
        .unwrap();
    assert_eq!(preview.reference.as_deref(), Some("F26-001"));
}

#[tokio::test]
async fn update_replaces_the_active_scheme_and_writes_nothing_when_nothing_changes() {
    let env = Env::new().await;
    assert_eq!(
        env.svc
            .update(&scheme("{yyyy}", Yearly, Global))
            .await
            .unwrap_err(),
        invalid("pattern", "numbering.pattern.unknown_token")
    );
    let state = env
        .svc
        .update(&scheme("  {YYYY}-{SEQ:4} ", Yearly, Global))
        .await
        .unwrap();
    assert_eq!(state.scheme.id.to_string(), SEEDED_SCHEME);
    assert!(env.log().await.is_empty());

    let state = env
        .svc
        .update(&scheme(" {YY}/{SEQ:3} ", Yearly, Global))
        .await
        .unwrap();
    assert_eq!(state.scheme.pattern, "{YY}/{SEQ:3}");
    assert_ne!(state.scheme.id.to_string(), SEEDED_SCHEME);
    let log = env.log().await;
    let shown: Vec<(&str, &str, &str)> = log
        .iter()
        .map(|(entity, id, action, ..)| (entity.as_str(), id.as_str(), action.as_str()))
        .collect();
    let new_id = state.scheme.id.to_string();
    assert_eq!(
        shown,
        [
            ("numbering_scheme", SEEDED_SCHEME, "update"),
            ("numbering_scheme", new_id.as_str(), "create"),
        ]
    );
    let active = "SELECT id FROM numbering_scheme WHERE active = 1";
    assert_eq!(env.rows(active).await, [new_id]);
}

#[tokio::test]
async fn the_count_goes_on_while_reset_and_scope_stay() {
    let env = Env::new().await;
    assert_eq!(env.allocate().await, "2026-0001");
    assert_eq!(env.allocate().await, "2026-0002");
    env.update("{YY}/{SEQ:3}", Yearly, Global).await;
    assert_eq!(env.allocate().await, "26/003");
    env.update("N{SEQ:2}", Never, Global).await;
    assert_eq!(env.allocate().await, "N01");
    // There and back: the yearly family has its count again, then the new scheme carries it on.
    env.update("{YYYY}-{SEQ:4}", Yearly, Global).await;
    assert_eq!(env.next_value().await, 4);
    assert_eq!(env.allocate().await, "2026-0004");
    env.update("N{SEQ:2}", Never, Global).await;
    assert_eq!(env.allocate().await, "N02");
    // `allocate` writes no row of its own.
    let counter_rows = env
        .log()
        .await
        .into_iter()
        .filter(|row| row.0 == "numbering_counter")
        .count();
    assert_eq!(counter_rows, 0);
}

#[tokio::test]
async fn a_taken_reference_is_skipped() {
    let env = Env::new().await;
    env.take("2026-0001").await;
    env.take("2026-0002").await;
    let before = env.state().await;
    let preview = env
        .svc
        .preview(&sample("{YYYY}-{SEQ:4}", Yearly, Global, None))
        .await
        .unwrap();
    assert_eq!(preview.reference.as_deref(), Some("2026-0003"));
    assert_eq!(preview.next_value, Some(1));
    assert_eq!(env.next_value().await, 1);
    assert_eq!(env.state().await, before, "get and preview only read");
    assert_eq!(env.allocate().await, "2026-0003");
    assert_eq!(env.next_value().await, 4);
}

#[tokio::test]
async fn a_rolled_back_caller_loses_no_number() {
    let env = Env::new().await;
    assert_eq!(env.allocate().await, "2026-0001");
    assert_eq!(
        create_matter(&env.ctx, None, true).await,
        Err(CoreError::Internal)
    );
    assert_eq!(env.allocate().await, "2026-0002");
}

#[tokio::test]
async fn each_practice_area_has_its_counter() {
    let env = Env::new().await;
    let family = env.area("Droit de la famille").await;
    let work = env.area("Droit du travail").await;
    env.update("{AREA}-{YYYY}-{SEQ:3}", Yearly, PracticeArea)
        .await;
    assert_eq!(env.allocate_in(family).await, "FAM-2026-001");
    assert_eq!(env.allocate_in(family).await, "FAM-2026-002");
    assert_eq!(env.allocate_in(work).await, "TRA-2026-001");
    // `get` shows the first active area's.
    assert_eq!(env.next_value().await, 3);
    let default = harvey_core::reference::RefPatch {
        is_default: Some(true),
        ..Default::default()
    };
    env.lists.update(work, &default).await.unwrap();
    env.lists.deactivate(family, false).await.unwrap();
    let state = env.svc.get(Matter).await.unwrap();
    assert_eq!((state.practice_area_id, state.next_value), (Some(work), 2));

    assert_eq!(
        env.svc.set_next(&next(9, None)).await.unwrap_err(),
        invalid("practice_area_id", "numbering.area_required")
    );
    env.svc.set_next(&next(9, Some(work))).await.unwrap();
    assert_eq!(env.allocate_in(work).await, "TRA-2026-009");
    assert_eq!(env.allocate_in(family).await, "FAM-2026-003");
}

#[tokio::test]
async fn an_area_is_checked() {
    let env = Env::new().await;
    let no_code = env
        .lists
        .create(&harvey_core::reference::RefCreate {
            list: RefList::PracticeArea,
            label: "Sans code".into(),
            color: harvey_core::reference::RefColor::Olive,
            semantic: None,
            code: None,
        })
        .await
        .unwrap()
        .id;
    let other = ref_value(&env.lists, RefList::PaymentMethod, "Virement")
        .await
        .id;
    let missing = invalid("practice_area_id", "numbering.area_code_missing");
    let wrong = invalid("practice_area_id", "ref.wrong_list");
    let unknown = Id::new();

    // The global scheme ignores no area that is given: it must be one.
    for (area, error) in [(other, wrong), (unknown, not_found("ref_value"))] {
        assert_eq!(create_matter(&env.ctx, Some(area), false).await, Err(error));
        let input = sample("{SEQ:1}", Never, Global, Some(area));
        assert_eq!(env.svc.preview(&input).await.unwrap_err(), error);
    }
    env.update("{AREA}{SEQ:1}", Never, PracticeArea).await;
    for area in [None, Some(no_code)] {
        assert_eq!(create_matter(&env.ctx, area, false).await, Err(missing));
    }
    for (area, error) in [(other, wrong), (unknown, not_found("ref_value"))] {
        assert_eq!(env.svc.set_next(&next(2, Some(area))).await, Err(error));
    }
}

#[tokio::test]
async fn preview_reports_every_error_at_once() {
    let env = Env::new().await;
    let before = env.state().await;
    let keys = |input: NumberingPreviewInput| {
        let svc = env.svc.clone();
        async move {
            let preview = svc.preview(&input).await.unwrap();
            assert_eq!((preview.reference, preview.next_value), (None, None));
            preview
                .errors
                .into_iter()
                .map(|e| e.key)
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(
        keys(sample("{nope}", Yearly, PracticeArea, None)).await,
        [
            "numbering.pattern.unknown_token",
            "numbering.pattern.seq_missing",
            "numbering.reset.requires_year",
            "numbering.scope.requires_area",
        ]
    );
    assert_eq!(
        keys(sample("{AREA}{CLIENT}{SEQ:1}", Never, Global, None)).await,
        [
            "numbering.area_code_missing",
            "numbering.client_short_code_missing",
        ]
    );
    // A scheme that is not saved, with sample values.
    let area = env.area("Droit de la famille").await;
    let preview = env
        .svc
        .preview(&NumberingPreviewInput {
            client_short_code: Some("DUP".into()),
            ..sample(" {CLIENT}.{AREA}.{SEQ:2} ", Never, Global, Some(area))
        })
        .await
        .unwrap();
    assert_eq!(preview.reference.as_deref(), Some("DUP.FAM.01"));
    assert!(preview.errors.is_empty());
    assert!(!format!("{preview:?}").contains("DUP"));
    assert_eq!(env.state().await, before);
}

#[tokio::test]
async fn a_preview_from_a_start_value_shows_what_set_next_would_give() {
    let env = Env::new().await;
    env.svc.set_next(&next(10, None)).await.unwrap();
    env.take("2026-0050").await;
    let before = env.state().await;
    let from = |start_at| NumberingPreviewInput {
        start_at,
        ..sample("{YYYY}-{SEQ:4}", Yearly, Global, None)
    };
    for (start_at, reference) in [
        (None, "2026-0010"),
        // The value the counter has already.
        (Some(10), "2026-0010"),
        (Some(43), "2026-0043"),
        // Taken: the next one.
        (Some(50), "2026-0051"),
        (Some(99_999_999), "2026-99999999"),
    ] {
        let preview = env.svc.preview(&from(start_at)).await.unwrap();
        assert_eq!(
            preview.reference.as_deref(),
            Some(reference),
            "{start_at:?}"
        );
        assert_eq!(preview.next_value, Some(10));
        assert!(preview.errors.is_empty());
    }
    for (value, key) in [
        (0, "numbering.next_below_one"),
        (-3, "numbering.next_below_one"),
        (100_000_000, "numbering.next_too_large"),
        (9, "numbering.next_below_current"),
    ] {
        let preview = env.svc.preview(&from(Some(value))).await.unwrap();
        assert_eq!((preview.reference, preview.next_value), (None, Some(10)));
        let errors: Vec<_> = preview
            .errors
            .iter()
            .map(|e| (e.field.as_str(), e.key.as_str()))
            .collect();
        assert_eq!(errors, [("value", key)]);
        // The same answer as the write.
        assert_eq!(
            env.svc.set_next(&next(value, None)).await,
            Err(invalid("value", key))
        );
    }
    assert_eq!(env.state().await, before);
}

#[tokio::test]
async fn a_start_value_is_checked_beside_a_missing_code() {
    let env = Env::new().await;
    let preview = async |pattern: &str, scope, value| {
        let input = NumberingPreviewInput {
            start_at: Some(value),
            ..sample(pattern, Yearly, scope, None)
        };
        let preview = env.svc.preview(&input).await.unwrap();
        assert_eq!(preview.reference, None);
        let keys: Vec<_> = preview.errors.into_iter().map(|e| e.key).collect();
        (keys, preview.next_value)
    };
    // Without an area, a per-area counter is unknown: only the bounds are checked.
    let (keys, next_value) = preview("{AREA}-{YYYY}-{SEQ:3}", PracticeArea, 1).await;
    assert_eq!(keys, ["numbering.area_code_missing"]);
    assert_eq!(next_value, None);
    let (keys, next_value) = preview("{AREA}-{YYYY}-{SEQ:3}", PracticeArea, 0).await;
    assert_eq!(
        keys,
        ["numbering.area_code_missing", "numbering.next_below_one"]
    );
    assert_eq!(next_value, None);
    // A global counter is known whatever the codes are.
    let (keys, next_value) = preview("{CLIENT}-{YYYY}-{SEQ:3}", Global, 0).await;
    assert_eq!(
        keys,
        [
            "numbering.client_short_code_missing",
            "numbering.next_below_one"
        ]
    );
    assert_eq!(next_value, Some(1));
}

#[tokio::test]
async fn set_next_only_moves_up() {
    let env = Env::new().await;
    for (value, key) in [
        (0, "numbering.next_below_one"),
        (-3, "numbering.next_below_one"),
        (100_000_000, "numbering.next_too_large"),
    ] {
        assert_eq!(
            env.svc.set_next(&next(value, None)).await,
            Err(invalid("value", key))
        );
    }
    let before = env.state().await;
    env.svc.set_next(&next(1, None)).await.unwrap();
    assert_eq!(env.state().await, before);

    // The area is ignored with a global scheme.
    env.svc.set_next(&next(42, Some(Id::new()))).await.unwrap();
    assert_eq!(env.next_value().await, 42);
    let log = env.log().await;
    let (entity, id, action, before_json, after_json) = log.last().unwrap();
    assert_eq!(
        (entity.as_str(), id.as_str(), action.as_str()),
        ("numbering_counter", SEEDED_SCHEME, "set_next")
    );
    let side = |json: &Option<String>| -> BTreeMap<String, serde_json::Value> {
        serde_json::from_str(json.as_deref().unwrap()).unwrap()
    };
    for (json, value) in [(before_json, 1), (after_json, 42)] {
        let got = serde_json::to_value(side(json)).unwrap();
        let want = serde_json::json!({
            "scheme_id": SEEDED_SCHEME, "period_key": "2026", "scope_key": "", "next_value": value
        });
        assert_eq!(got, want);
    }
    assert_eq!(
        env.svc.set_next(&next(41, None)).await,
        Err(invalid("value", "numbering.next_below_current"))
    );
    assert_eq!(env.allocate().await, "2026-0042");
    env.svc.set_next(&next(99_999_999, None)).await.unwrap();
    assert_eq!(env.allocate().await, "2026-99999999");
    assert_eq!(env.next_value().await, 100_000_000);
}

#[tokio::test]
async fn the_date_is_the_local_one() {
    let env = Env::new().await;
    // Europe/Paris: half past midnight on 1 January.
    env.clock.set(instant("2026-12-31T23:30:00.000Z"));
    assert_eq!(env.allocate().await, "2027-0001");

    env.update("{YYYY}{MM}-{SEQ:2}", Monthly, Global).await;
    // Around the changes to summer and to winter time, then across a month's end in each offset.
    for (at, reference) in [
        ("2026-03-29T00:59:59.000Z", "202603-01"),
        ("2026-03-29T01:00:00.000Z", "202603-02"),
        ("2026-03-31T21:59:59.000Z", "202603-03"),
        ("2026-03-31T22:00:00.000Z", "202604-01"),
        ("2026-10-25T00:59:59.000Z", "202610-01"),
        ("2026-10-25T01:00:00.000Z", "202610-02"),
        ("2026-10-31T22:59:59.000Z", "202610-03"),
        ("2026-10-31T23:00:00.000Z", "202611-01"),
    ] {
        env.clock.set(instant(at));
        assert_eq!(env.allocate().await, reference, "{at}");
    }
}

/// Two processes on one file (the app and `harvey-mcp`).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_connections_allocate_without_a_duplicate_or_a_gap() {
    let env = Env::new().await;
    let other = second_process(&env.ctx, &env.clock).await;
    let tasks: Vec<_> = [env.ctx.clone(), other]
        .into_iter()
        .map(|ctx| {
            tokio::spawn(async move {
                let mut got = Vec::new();
                for _ in 0..50 {
                    got.push(create_matter(&ctx, None, false).await.unwrap());
                }
                got
            })
        })
        .collect();
    let mut all = Vec::new();
    for task in tasks {
        all.extend(task.await.unwrap());
    }
    all.sort();
    let expected: Vec<String> = (1..=100).map(|n| format!("2026-{n:04}")).collect();
    assert_eq!(all, expected);
}

#[derive(Debug, Clone)]
enum Op {
    /// Days after 2026-01-01, and one of two areas.
    Allocate(u32, bool),
    Scheme(usize),
    SetNext(i64, bool),
    /// Takes the reference that the counter would give.
    Take(bool),
}

const SCHEMES: [(&str, NumberingReset, NumberingScope); 6] = [
    ("{YYYY}-{SEQ:4}", Yearly, Global),
    ("{YYYY}-{SEQ:4}", Never, Global),
    ("{YY}/{SEQ:1}", Yearly, Global),
    ("{YY}{MM}{SEQ:1}", Monthly, Global),
    ("{AREA}-{YYYY}-{SEQ:1}", Yearly, PracticeArea),
    ("{SEQ:1}{AREA}", Never, PracticeArea),
];

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        4 => (0..800_u32, any::<bool>()).prop_map(|(day, area)| Op::Allocate(day, area)),
        1 => (0..SCHEMES.len()).prop_map(Op::Scheme),
        1 => (-2..6_i64, any::<bool>()).prop_map(|(step, area)| Op::SetNext(step, area)),
        1 => any::<bool>().prop_map(Op::Take),
    ]
}

/// Every counter: its family, period, scope key and highest value.
async fn counters(env: &Env) -> BTreeMap<String, i64> {
    env.ctx
        .read(|c| {
            Box::pin(async move {
                let rows: Vec<(String, i64)> = sqlx::query_as(
                    "SELECT s.target || s.reset || s.scope || c.period_key || '/' || c.scope_key, max(c.next_value) \
                     FROM numbering_counter AS c INNER JOIN numbering_scheme AS s ON s.id = c.scheme_id GROUP BY 1",
                )
                .fetch_all(c)
                .await?;
                Ok(rows.into_iter().collect())
            })
        })
        .await
        .unwrap()
}

async fn run_ops(ops: Vec<Op>) {
    let env = Env::new().await;
    let areas = [
        env.area("Droit de la famille").await,
        env.area("Droit du travail").await,
    ];
    let start = instant("2026-01-01T12:00:00.000Z").as_millisecond();
    let mut given = HashSet::new();
    let mut current = SCHEMES[0];
    let mut before = counters(&env).await;
    for op in ops {
        match op {
            Op::Allocate(day, second) => {
                let at = start + i64::from(day) * 86_400_000;
                env.clock.set(UtcInstant::from_millisecond_unchecked(at));
                let reference = env.allocate_in(areas[usize::from(second)]).await;
                assert!(given.insert(reference.clone()), "{reference} given twice");
            }
            Op::Scheme(i) => {
                current = SCHEMES[i];
                env.update(current.0, current.1, current.2).await;
            }
            Op::SetNext(step, second) => {
                let area = areas[usize::from(second)];
                // The counter of `area`: the preview reads it.
                let counter = env
                    .svc
                    .preview(&sample(current.0, current.1, current.2, Some(area)))
                    .await
                    .unwrap()
                    .next_value
                    .unwrap();
                let value = i64::from(counter) + step;
                let done = env.svc.set_next(&next(value, Some(area))).await;
                assert_eq!(done.is_ok(), step >= 0, "{value} from {counter}");
            }
            Op::Take(second) => {
                let area = areas[usize::from(second)];
                let preview = env
                    .svc
                    .preview(&sample(current.0, current.1, current.2, Some(area)))
                    .await
                    .unwrap();
                let reference = preview.reference.unwrap();
                env.take(&reference).await;
                given.insert(reference);
            }
        }
        let after = counters(&env).await;
        for (key, value) in &before {
            assert!(after.get(key) >= Some(value), "{key} went down");
        }
        before = after;
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    #[test]
    fn references_are_unique_and_counters_never_go_down(ops in prop::collection::vec(op(), 1..30)) {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(run_ops(ops));
    }
}

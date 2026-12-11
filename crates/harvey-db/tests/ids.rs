//! `harvey_db::id`: generation, canonical text, strict parsing, SQLite / serde / specta round trips.

use std::collections::HashSet;

use harvey_db::id::{Entity, EntityId, Id, IdError, SEEDED_USER_ID, User, UserId};
use sqlx::{Connection, Row, SqliteConnection};

const SEEDED: &str = "0190a5c0-0000-7000-8000-000000000001";

#[test]
fn new_ids_are_v7_canonical_and_increasing() {
    let ids: Vec<Id> = (0..1000).map(|_| Id::new()).collect();
    for pair in ids.windows(2) {
        assert!(pair[0] < pair[1], "ids are monotonic within a process");
        assert!(
            pair[0].to_string() < pair[1].to_string(),
            "text order = id order"
        );
    }
    for id in &ids {
        assert!(id.is_v7());
        let text = id.to_string();
        assert_eq!(text.len(), 36);
        assert_eq!(text, text.to_lowercase());
        assert_eq!(text.parse::<Id>().unwrap(), *id);
    }
    assert_eq!(ids.iter().collect::<HashSet<_>>().len(), ids.len());
    assert!(Id::default().is_v7());
    assert!(UserId::default().id().is_v7());
}

#[test]
fn seeded_user_id_is_a_v7() {
    assert!(SEEDED_USER_ID.id().is_v7());
    assert_eq!(SEEDED_USER_ID.to_string(), SEEDED);
    assert_eq!(SEEDED.parse::<UserId>().unwrap(), SEEDED_USER_ID);
    assert_eq!(SEEDED_USER_ID.id().as_uuid().get_version_num(), 7);
}

#[test]
fn strict_parse_rejects_every_other_form() {
    let cases: &[(&str, &str, IdError)] = &[
        (
            "uppercase",
            "0190A5C0-0000-7000-8000-000000000001",
            IdError::Format,
        ),
        (
            "braces",
            "{0190a5c0-0000-7000-8000-000000000001}",
            IdError::Format,
        ),
        (
            "urn",
            "urn:uuid:0190a5c0-0000-7000-8000-000000000001",
            IdError::Format,
        ),
        (
            "simple",
            "0190a5c0000070008000000000000001",
            IdError::Format,
        ),
        (
            "35 chars",
            "0190a5c0-0000-7000-8000-00000000001",
            IdError::Format,
        ),
        (
            "37 chars",
            "0190a5c0-0000-7000-8000-0000000000011",
            IdError::Format,
        ),
        (
            "hyphen moved",
            "0190a5c00-000-7000-8000-000000000001",
            IdError::Format,
        ),
        (
            "not hex",
            "0190a5c0-0000-7000-8000-00000000000g",
            IdError::Format,
        ),
        (
            "leading space",
            " 190a5c0-0000-7000-8000-000000000001",
            IdError::Format,
        ),
        ("empty", "", IdError::Format),
        (
            "non-ascii",
            "0190a5c0-0000-7000-8000-0000000000é",
            IdError::Format,
        ),
        (
            "v4",
            "0190a5c0-0000-4000-8000-000000000001",
            IdError::Version,
        ),
        (
            "v1",
            "0190a5c0-0000-1000-8000-000000000001",
            IdError::Version,
        ),
        (
            "nil",
            "00000000-0000-0000-0000-000000000000",
            IdError::Version,
        ),
        (
            "max",
            "ffffffff-ffff-ffff-ffff-ffffffffffff",
            IdError::Version,
        ),
        (
            "NCS variant",
            "0190a5c0-0000-7000-7000-000000000001",
            IdError::Version,
        ),
        (
            "Microsoft variant",
            "0190a5c0-0000-7000-c000-000000000001",
            IdError::Version,
        ),
    ];
    for (name, text, error) in cases {
        assert_eq!(text.parse::<Id>(), Err(*error), "{name}");
        assert_eq!(text.parse::<UserId>(), Err(*error), "{name}");
    }
    for ok in [
        "0190a5c0-0000-7000-8000-000000000001",
        "0190a5c0-0000-7000-9fff-000000000001",
        "0190a5c0-0000-7000-a000-000000000001",
        "0190a5c0-0000-7000-bfff-000000000001",
    ] {
        assert!(ok.parse::<Id>().is_ok(), "{ok}");
    }
}

#[test]
fn errors_hold_no_input() {
    let secret = "0190A5C0-0000-7000-8000-00000000BEEF";
    let err = secret.parse::<Id>().unwrap_err();
    for text in [err.to_string(), format!("{err:?}")] {
        assert!(!text.to_lowercase().contains("beef"), "{text}");
    }
    let json = serde_json::from_str::<Id>(&format!("\"{secret}\""))
        .unwrap_err()
        .to_string();
    assert!(!json.to_lowercase().contains("beef"), "{json}");
}

#[test]
fn entity_id_traits() {
    let id = Id::new();
    let user = UserId::from_id(id);
    assert_eq!(Id::from(user), id);
    assert_eq!(user.id(), id);
    assert_eq!(user.to_string(), id.to_string());
    assert_eq!(format!("{SEEDED_USER_ID:?}"), format!("user:{SEEDED}"));
    assert_eq!(User::NAME, "user");
    #[allow(clippy::clone_on_copy)]
    let copy = user.clone();
    assert_eq!(copy, user);
    let later = UserId::new();
    assert!(user < later);
    assert_eq!(user.partial_cmp(&later), Some(std::cmp::Ordering::Less));
    let set: HashSet<UserId> = [user, copy, later].into_iter().collect();
    assert_eq!(set.len(), 2);
}

/// A marker with no derives: `EntityId`'s impls put no bound on it.
enum Bare {}
impl Entity for Bare {
    const NAME: &'static str = "bare";
}

#[test]
fn entity_id_needs_no_bounds_on_the_marker() {
    let a = EntityId::<Bare>::from_u128_unchecked(0x0190_a5c0_0000_7000_8000_0000_0000_0002);
    let b = a;
    assert_eq!(a, b);
    assert_eq!(
        format!("{a:?}"),
        "bare:0190a5c0-0000-7000-8000-000000000002"
    );
}

#[test]
fn serde_is_a_string() {
    let id = Id::new();
    let json = serde_json::to_string(&id).unwrap();
    assert_eq!(json, format!("\"{id}\""));
    assert_eq!(serde_json::from_str::<Id>(&json).unwrap(), id);
    assert_eq!(
        serde_json::to_string(&SEEDED_USER_ID).unwrap(),
        format!("\"{SEEDED}\"")
    );
    assert_eq!(
        serde_json::from_str::<UserId>(&format!("\"{SEEDED}\"")).unwrap(),
        SEEDED_USER_ID
    );
    for bad in [
        "\"0190A5C0-0000-7000-8000-000000000001\"",
        "42",
        "null",
        "[]",
    ] {
        assert!(serde_json::from_str::<Id>(bad).is_err(), "{bad}");
        assert!(serde_json::from_str::<UserId>(bad).is_err(), "{bad}");
    }
}

#[test]
fn specta_exports_string() {
    let mut types = specta::Types::default();
    for dt in [
        <Id as specta::Type>::definition(&mut types),
        <UserId as specta::Type>::definition(&mut types),
    ] {
        let ts = specta_typescript::primitives::inline(
            &specta_typescript::Typescript::default(),
            &types,
            &dt,
        )
        .unwrap();
        assert_eq!(ts, "string");
    }
}

#[tokio::test]
async fn sqlite_round_trip_as_text() {
    let mut c = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    sqlx::query("CREATE TABLE t (id TEXT NOT NULL, user_id TEXT NOT NULL) STRICT")
        .execute(&mut c)
        .await
        .unwrap();
    let id = Id::new();
    sqlx::query("INSERT INTO t VALUES (?, ?)")
        .bind(id)
        .bind(SEEDED_USER_ID)
        .execute(&mut c)
        .await
        .unwrap();

    let row = sqlx::query("SELECT id, user_id, typeof(id) FROM t")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(row.get::<Id, _>(0), id);
    assert_eq!(row.get::<UserId, _>(1), SEEDED_USER_ID);
    assert_eq!(row.get::<String, _>(1), SEEDED);
    assert_eq!(row.get::<String, _>(2), "text");

    let (by_ref,): (Id,) = sqlx::query_as("SELECT ?")
        .bind(id)
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(by_ref, id);
}

#[tokio::test]
async fn sqlite_decode_is_strict() {
    let mut c = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    for bad in [
        "0190A5C0-0000-7000-8000-000000000001",
        "00000000-0000-0000-0000-000000000000",
    ] {
        let row = sqlx::query("SELECT ?")
            .bind(bad)
            .fetch_one(&mut c)
            .await
            .unwrap();
        assert!(row.try_get::<Id, _>(0).is_err(), "{bad}");
        assert!(row.try_get::<UserId, _>(0).is_err(), "{bad}");
    }
}

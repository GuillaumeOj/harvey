//! `DbError`: the only error type of this crate. It never holds values, SQL text or paths.

use std::io::ErrorKind;

/// SQLite primary result codes (the low byte of an extended code).
const SQLITE_BUSY: i32 = 5;
const SQLITE_LOCKED: i32 = 6;
const SQLITE_PERM: i32 = 3;
const SQLITE_READONLY: i32 = 8;
const SQLITE_IOERR: i32 = 10;
const SQLITE_CORRUPT: i32 = 11;
const SQLITE_FULL: i32 = 13;
const SQLITE_CANTOPEN: i32 = 14;
const SQLITE_NOTADB: i32 = 26;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum DbError {
    /// The database stayed locked after SQLite's busy timeout and every retry. #34 maps it to `AppError::Storage`.
    #[error("database busy")]
    Busy,
    /// The database file does not exist (or is empty) and this role may not create it.
    #[error("database not initialised")]
    NotInitialised,
    /// `PRAGMA user_version` is not the version this build expects (or is newer than it knows).
    #[error("schema version mismatch: found {found}, expected {expected}")]
    SchemaMismatch { found: u32, expected: u32 },
    /// The data directory is on iCloud Drive (FR-129).
    #[error("data directory is on iCloud Drive")]
    DataDirInICloud,
    /// The data directory cannot be resolved (relative or empty override, unsupported OS, unknown home).
    #[error("data directory invalid")]
    DataDirInvalid,
    /// Migration `version` failed (SQL error or foreign-key violation); the whole run was rolled back.
    #[error("migration failed at version {version}")]
    MigrationFailed { version: u32 },
    /// The pre-migration snapshot hook failed; the schema was not touched.
    #[error("pre-migration snapshot failed")]
    SnapshotFailed,
    /// A maintenance operation (migration, restore) holds the database: another holder has the maintenance lock,
    /// or the `maintenance` row is not `idle` (a stale row after a crash, until startup recovery). Retry later.
    #[error("database under maintenance")]
    Maintenance,
    #[error("i/o error: {0:?}")]
    Io(ErrorKind),
    /// `code` is the SQLite extended result code. `constraint` is a column list such as `matter.reference`.
    #[error("sqlite error {code}")]
    Sqlite {
        code: i32,
        constraint: Option<String>,
    },
    /// A query that must return a row (`fetch_one`) returned none. Prefer `fetch_optional` and a precise error;
    /// harvey-core maps this one to `NotFound { entity: "row" }` as a fallback.
    #[error("row not found")]
    RowNotFound,
    /// A static context key, for example `"db.wal_unavailable"`.
    #[error("database error: {0}")]
    Other(&'static str),
}

impl DbError {
    /// True for `Busy` and for SQLite `BUSY` / `LOCKED` (primary code 5 or 6, extended codes included).
    #[must_use]
    pub fn is_busy(&self) -> bool {
        match self {
            Self::Busy => true,
            Self::Sqlite { code, .. } => matches!(code & 0xff, SQLITE_BUSY | SQLITE_LOCKED),
            _ => false,
        }
    }

    /// True for `Io` and for SQLite codes that mean the file cannot be opened, read or written: `PERM`, `READONLY`,
    /// `IOERR`, `CORRUPT`, `FULL`, `CANTOPEN`, `NOTADB` (extended codes included).
    #[must_use]
    pub fn is_storage_unavailable(&self) -> bool {
        match self {
            Self::Io(_) => true,
            Self::Sqlite { code, .. } => matches!(
                code & 0xff,
                SQLITE_PERM
                    | SQLITE_READONLY
                    | SQLITE_IOERR
                    | SQLITE_CORRUPT
                    | SQLITE_FULL
                    | SQLITE_CANTOPEN
                    | SQLITE_NOTADB
            ),
            _ => false,
        }
    }
}

impl From<std::io::Error> for DbError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e.kind())
    }
}

impl From<sqlx::Error> for DbError {
    fn from(e: sqlx::Error) -> Self {
        match &e {
            sqlx::Error::Database(db) => {
                let code = db.code().and_then(|c| c.parse::<i32>().ok());
                match code {
                    Some(code) => Self::Sqlite {
                        code,
                        constraint: parse_constraint(db.message()),
                    },
                    None => Self::Other("db.sqlite_unknown"),
                }
            }
            sqlx::Error::Io(io) => Self::Io(io.kind()),
            sqlx::Error::PoolTimedOut => Self::Busy,
            sqlx::Error::PoolClosed => Self::Other("db.pool_closed"),
            sqlx::Error::RowNotFound => Self::RowNotFound,
            _ => Self::Other("db.sqlx"),
        }
    }
}

/// Extracts `t.col[, t.col2]` from `UNIQUE` / `NOT NULL` / `PRIMARY KEY` / `CHECK constraint failed: …`.
/// Kept only when the list is made of identifiers, so no free text (a CHECK expression, a value) leaks.
fn parse_constraint(message: &str) -> Option<String> {
    let rest = ["UNIQUE", "NOT NULL", "PRIMARY KEY", "CHECK"]
        .iter()
        .find_map(|kind| {
            message
                .strip_prefix(kind)?
                .strip_prefix(" constraint failed: ")
        })?;
    let valid = rest.split(", ").all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.')
    });
    valid.then(|| rest.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constraint_parsing() {
        let ok = [
            (
                "UNIQUE constraint failed: matter.reference",
                "matter.reference",
            ),
            ("NOT NULL constraint failed: t.a", "t.a"),
            ("PRIMARY KEY constraint failed: t.id", "t.id"),
            ("CHECK constraint failed: t.c_1", "t.c_1"),
            ("UNIQUE constraint failed: t.a, t.b", "t.a, t.b"),
        ];
        for (msg, want) in ok {
            assert_eq!(parse_constraint(msg).as_deref(), Some(want), "{msg}");
        }
        let bad = [
            "FOREIGN KEY constraint failed",
            "UNIQUE constraint failed: ",
            "UNIQUE constraint failed: t.a,t.b",
            "CHECK constraint failed: length(name) > 3",
            "CHECK constraint failed: Jeanne Dupont",
            "UNIQUE constraint failed: t.a, ",
            "unique constraint failed: t.a",
            "no such table: x",
        ];
        for msg in bad {
            assert_eq!(parse_constraint(msg), None, "{msg}");
        }
    }

    #[test]
    fn busy_detection() {
        for code in [5, 6, 261, 517, 262, 518] {
            assert!(
                DbError::Sqlite {
                    code,
                    constraint: None
                }
                .is_busy(),
                "{code}"
            );
        }
        for code in [1, 19, 1555, 2067, 0] {
            assert!(
                !DbError::Sqlite {
                    code,
                    constraint: None
                }
                .is_busy(),
                "{code}"
            );
        }
        assert!(DbError::Busy.is_busy());
        assert!(!DbError::Maintenance.is_busy());
        assert!(!DbError::Io(ErrorKind::NotFound).is_busy());
    }

    #[test]
    fn storage_unavailable_detection() {
        let sqlite = |code| DbError::Sqlite {
            code,
            constraint: None,
        };
        // PERM, READONLY, IOERR, IOERR_READ, CORRUPT, FULL, CANTOPEN, NOTADB.
        for code in [3, 8, 10, 266, 11, 13, 14, 26] {
            assert!(sqlite(code).is_storage_unavailable(), "{code}");
        }
        for code in [1, 5, 19, 2067, 0] {
            assert!(!sqlite(code).is_storage_unavailable(), "{code}");
        }
        assert!(DbError::Io(ErrorKind::NotFound).is_storage_unavailable());
        assert!(!DbError::Busy.is_storage_unavailable());
        assert!(!DbError::DataDirInvalid.is_storage_unavailable());
    }

    #[test]
    fn io_keeps_kind_only() {
        let e: DbError =
            std::io::Error::new(ErrorKind::PermissionDenied, "/Users/jeanne/secret").into();
        assert_eq!(e, DbError::Io(ErrorKind::PermissionDenied));
        assert!(!format!("{e} {e:?}").contains("jeanne"));
    }

    #[test]
    fn sqlx_mapping_is_value_free() {
        assert_eq!(DbError::from(sqlx::Error::PoolTimedOut), DbError::Busy);
        assert_eq!(
            DbError::from(sqlx::Error::PoolClosed),
            DbError::Other("db.pool_closed")
        );
        assert_eq!(
            DbError::from(sqlx::Error::RowNotFound),
            DbError::RowNotFound
        );
        assert_eq!(
            DbError::from(sqlx::Error::WorkerCrashed),
            DbError::Other("db.sqlx")
        );
        let io = sqlx::Error::Io(std::io::Error::new(
            ErrorKind::NotFound,
            "/Users/jeanne/x.db",
        ));
        assert_eq!(DbError::from(io), DbError::Io(ErrorKind::NotFound));
    }

    #[tokio::test]
    async fn real_sqlite_errors_map_to_code_and_constraint() {
        use sqlx::{Connection, Executor};
        let mut c = sqlx::SqliteConnection::connect("sqlite::memory:")
            .await
            .unwrap();
        c.execute("CREATE TABLE t (name TEXT NOT NULL UNIQUE, n INTEGER CHECK (n > 0))")
            .await
            .unwrap();
        c.execute("INSERT INTO t VALUES ('Jeanne Dupont', 1)")
            .await
            .unwrap();
        let dup = c
            .execute("INSERT INTO t VALUES ('Jeanne Dupont', 1)")
            .await
            .unwrap_err();
        let e = DbError::from(dup);
        assert_eq!(
            e,
            DbError::Sqlite {
                code: 2067,
                constraint: Some("t.name".into())
            }
        );
        assert!(!format!("{e} {e:?}").contains("Jeanne"));
        let null = c
            .execute("INSERT INTO t VALUES (NULL, 1)")
            .await
            .unwrap_err();
        assert_eq!(
            DbError::from(null),
            DbError::Sqlite {
                code: 1299,
                constraint: Some("t.name".into())
            }
        );
        // A CHECK message carries the constraint name or expression, never kept unless identifier-shaped.
        let chk = c
            .execute("INSERT INTO t VALUES ('x', 0)")
            .await
            .unwrap_err();
        assert!(matches!(
            DbError::from(chk),
            DbError::Sqlite {
                code: 275,
                constraint: None
            }
        ));
        let syntax = c.execute("SELEKT").await.unwrap_err();
        assert!(matches!(
            DbError::from(syntax),
            DbError::Sqlite {
                code: 1,
                constraint: None
            }
        ));
    }

    #[test]
    fn display_has_no_free_text() {
        let e = DbError::SchemaMismatch {
            found: 3,
            expected: 2,
        };
        assert_eq!(
            e.to_string(),
            "schema version mismatch: found 3, expected 2"
        );
        assert_eq!(DbError::Other("db.x").to_string(), "database error: db.x");
        assert_eq!(
            DbError::MigrationFailed { version: 7 }.to_string(),
            "migration failed at version 7"
        );
        assert_eq!(
            DbError::SnapshotFailed.to_string(),
            "pre-migration snapshot failed"
        );
        assert_eq!(
            DbError::Sqlite {
                code: 2067,
                constraint: None
            }
            .to_string(),
            "sqlite error 2067"
        );
    }
}

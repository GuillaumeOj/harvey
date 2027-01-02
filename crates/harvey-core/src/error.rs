//! `CoreError`: the error type of every service. It holds keys and names only, never a value.

use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

use harvey_db::DbError;

const SQLITE_CHECK: i32 = 275;
const SQLITE_NOTNULL: i32 = 1299;
const SQLITE_FOREIGN_KEY: i32 = 787;
const SQLITE_PRIMARY_KEY: i32 = 1555;
const SQLITE_UNIQUE: i32 = 2067;
const SQLITE_CONSTRAINT_TRIGGER: i32 = 1811;

/// What went wrong in a service call. `Display` and `Debug` carry entity names, field names and message keys only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum CoreError {
    /// The entity does not exist (or is not visible).
    #[error("not found: {entity}")]
    NotFound {
        /// Entity name, for example `"matter"`.
        entity: &'static str,
    },
    /// The input is refused. `key` is an i18n key such as `validation.required`.
    #[error("validation failed: {field}: {key}")]
    Validation {
        /// The offending field, for example `"matter.reference"`.
        field: &'static str,
        /// The message key.
        key: &'static str,
    },
    /// The change conflicts with the stored state (duplicate, stale version).
    #[error("conflict: {key}")]
    Conflict {
        /// The message key, for example `conflict.stale`.
        key: &'static str,
    },
    /// The caller may not touch this resource (MCP exclusions).
    #[error("permission denied: {resource}")]
    PermissionDenied {
        /// The resource kind.
        resource: &'static str,
    },
    /// The calendar is not reachable (permission refused, no EventKit).
    #[error("calendar unavailable")]
    CalendarUnavailable,
    /// A maintenance operation (backup restore, migration) holds the database.
    #[error("database under maintenance")]
    Maintenance,
    /// The database schema is not the one this build expects.
    #[error("schema mismatch")]
    SchemaMismatch,
    /// The database is busy or its file is unreachable.
    #[error("storage error")]
    Storage,
    /// A bug or an unmapped failure; the cause is in the logs, by kind and code only.
    #[error("internal error")]
    Internal,
}

impl CoreError {
    /// The error for an amount that does not fit, or an arithmetic overflow.
    pub(crate) const fn amount_overflow() -> Self {
        Self::Validation {
            field: "amount",
            key: "amount.overflow",
        }
    }

    /// The name of the variant, for a log that must not show the rest.
    pub(crate) const fn kind(&self) -> &'static str {
        match self {
            Self::NotFound { .. } => "not_found",
            Self::Validation { .. } => "validation",
            Self::Conflict { .. } => "conflict",
            Self::PermissionDenied { .. } => "permission_denied",
            Self::CalendarUnavailable => "calendar_unavailable",
            Self::Maintenance => "maintenance",
            Self::SchemaMismatch => "schema_mismatch",
            Self::Storage => "storage",
            Self::Internal => "internal",
        }
    }
}

impl From<DbError> for CoreError {
    fn from(e: DbError) -> Self {
        // Only busy/locked is `Storage` among the SQLite codes: `TxError::is_busy` retries `Storage`, and a full disk
        // or a corrupt file must run once. Those codes fall to `from_sqlite` (logged, `Internal`); startup and
        // backups, which nothing retries, map them to `Storage` (`AppError::from_startup`, `backup/error.rs`).
        if e.is_busy() {
            return Self::Storage;
        }
        match e {
            DbError::Io(_) => Self::Storage,
            // Closed pools: a restore closed them under an operation of several steps, or the process is ending.
            DbError::Maintenance | DbError::PoolClosed => Self::Maintenance,
            DbError::SchemaMismatch { .. } | DbError::NotInitialised => Self::SchemaMismatch,
            DbError::Sqlite { code, constraint } => from_sqlite(code, constraint.as_deref()),
            // A fallback for `fetch_one`: prefer `fetch_optional` and `ok_or(NotFound { entity })`.
            DbError::RowNotFound => Self::NotFound { entity: "row" },
            other => {
                tracing::error!(error = %other, "unmapped database error");
                Self::Internal
            }
        }
    }
}

impl From<sqlx::Error> for CoreError {
    /// Through [`DbError`], so services can `?` a query: values never reach the error.
    fn from(e: sqlx::Error) -> Self {
        DbError::from(e).into()
    }
}

impl harvey_db::TxError for CoreError {
    /// A [`CoreError::Storage`] returned by the closure re-runs the transaction. `BEGIN`, `COMMIT` and the pool are
    /// judged by `harvey_db` on the `DbError` itself, so an I/O failure there is not retried.
    fn is_busy(&self) -> bool {
        *self == Self::Storage
    }
}

fn from_sqlite(code: i32, constraint: Option<&str>) -> CoreError {
    match code {
        SQLITE_UNIQUE | SQLITE_PRIMARY_KEY => CoreError::Conflict {
            key: constraint.map_or("conflict.unique", |c| {
                intern(&format!("conflict.unique.{}", c.replace(", ", ",")))
            }),
        },
        SQLITE_NOTNULL => CoreError::Validation {
            field: constraint.map_or("unknown", intern),
            key: "validation.required",
        },
        SQLITE_CHECK => CoreError::Validation {
            field: constraint.map_or("unknown", intern),
            key: "validation.check",
        },
        SQLITE_FOREIGN_KEY => CoreError::Validation {
            field: "foreign_key",
            key: "validation.reference_missing",
        },
        // A trigger's `RAISE(ABORT, '<key>')`: `DbError` kept the message only when it is a dotted lowercase key.
        SQLITE_CONSTRAINT_TRIGGER if let Some(key) = constraint => CoreError::Validation {
            field: "trigger",
            key: intern(key),
        },
        _ => {
            tracing::error!(code, "unmapped sqlite error");
            CoreError::Internal
        }
    }
}

/// Turns a runtime name into a `&'static str`, leaked once. For bounded sets only, never for values: the schema's
/// constraint names (`DbError` only carries identifier lists), the `contact_points.<index>.<field>` paths, and the fields
/// of a contact after `new_person.` or `new_company.`.
pub(crate) fn intern(text: &str) -> &'static str {
    static NAMES: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
    let mut names = NAMES
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(known) = names.get(text) {
        return known;
    }
    let leaked: &'static str = Box::leak(text.to_owned().into_boxed_str());
    names.insert(leaked);
    leaked
}

#[cfg(test)]
mod tests {
    use std::io::ErrorKind;

    use sqlx::{Connection, Executor, SqliteConnection};

    use super::*;

    const NAME: &str = "Jeanne Dupont";

    fn sqlite(code: i32, constraint: Option<&str>) -> CoreError {
        DbError::Sqlite {
            code,
            constraint: constraint.map(str::to_owned),
        }
        .into()
    }

    #[test]
    fn table_without_sqlite() {
        let cases = [
            (DbError::Busy, CoreError::Storage),
            (DbError::Io(ErrorKind::NotFound), CoreError::Storage),
            (DbError::Maintenance, CoreError::Maintenance),
            (DbError::PoolClosed, CoreError::Maintenance),
            (
                DbError::SchemaMismatch {
                    found: 1,
                    expected: 2,
                },
                CoreError::SchemaMismatch,
            ),
            (DbError::NotInitialised, CoreError::SchemaMismatch),
            (DbError::DataDirInICloud, CoreError::Internal),
            (DbError::Other("db.x"), CoreError::Internal),
            (DbError::RowNotFound, CoreError::NotFound { entity: "row" }),
            (DbError::MigrationFailed { version: 3 }, CoreError::Internal),
        ];
        for (db, want) in cases {
            assert_eq!(CoreError::from(db.clone()), want, "{db:?}");
        }
    }

    #[test]
    fn sqlite_codes() {
        assert_eq!(sqlite(5, None), CoreError::Storage);
        assert_eq!(sqlite(517, None), CoreError::Storage);
        // The file cannot be used (FULL, CANTOPEN): logged, `Internal`, and never retried as busy.
        assert_eq!(sqlite(13, None), CoreError::Internal);
        assert_eq!(sqlite(14, None), CoreError::Internal);
        assert_eq!(
            sqlite(2067, Some("matter.reference")),
            CoreError::Conflict {
                key: "conflict.unique.matter.reference"
            }
        );
        assert_eq!(
            sqlite(1555, Some("t.id")),
            CoreError::Conflict {
                key: "conflict.unique.t.id"
            }
        );
        assert_eq!(
            sqlite(2067, Some("t.a, t.b")),
            CoreError::Conflict {
                key: "conflict.unique.t.a,t.b"
            }
        );
        assert_eq!(
            sqlite(2067, None),
            CoreError::Conflict {
                key: "conflict.unique"
            }
        );
        assert_eq!(
            sqlite(1299, Some("t.name")),
            CoreError::Validation {
                field: "t.name",
                key: "validation.required"
            }
        );
        assert_eq!(
            sqlite(1299, None),
            CoreError::Validation {
                field: "unknown",
                key: "validation.required"
            }
        );
        assert_eq!(
            sqlite(275, Some("t.n")),
            CoreError::Validation {
                field: "t.n",
                key: "validation.check"
            }
        );
        assert_eq!(
            sqlite(275, None),
            CoreError::Validation {
                field: "unknown",
                key: "validation.check"
            }
        );
        assert_eq!(
            sqlite(787, None),
            CoreError::Validation {
                field: "foreign_key",
                key: "validation.reference_missing"
            }
        );
        assert_eq!(
            sqlite(1811, Some("ref.wrong_list")),
            CoreError::Validation {
                field: "trigger",
                key: "ref.wrong_list"
            }
        );
        // A trigger that raised free text: `DbError` dropped it, so there is no key to give.
        assert_eq!(sqlite(1811, None), CoreError::Internal);
        assert_eq!(sqlite(1, None), CoreError::Internal);
    }

    #[test]
    fn trigger_keys_are_interned() {
        let (CoreError::Validation { key: a, .. }, CoreError::Validation { key: b, .. }) = (
            sqlite(1811, Some("t.same_key")),
            sqlite(1811, Some("t.same_key")),
        ) else {
            panic!("not a validation error");
        };
        assert!(std::ptr::eq(a, b));
    }

    #[test]
    fn sqlx_errors_map_through_db_error() {
        assert_eq!(
            CoreError::from(sqlx::Error::RowNotFound),
            CoreError::NotFound { entity: "row" }
        );
        assert_eq!(
            CoreError::from(sqlx::Error::PoolTimedOut),
            CoreError::Storage
        );
    }

    #[test]
    fn interner_returns_one_allocation_per_name() {
        let a = intern("t.same");
        let b = intern("t.same");
        assert!(std::ptr::eq(a, b));
    }

    #[test]
    fn display_is_keys_only() {
        for (e, text) in [
            (
                CoreError::NotFound { entity: "matter" },
                "not found: matter",
            ),
            (
                CoreError::Validation {
                    field: "a.b",
                    key: "k",
                },
                "validation failed: a.b: k",
            ),
            (
                CoreError::Conflict {
                    key: "conflict.stale",
                },
                "conflict: conflict.stale",
            ),
            (
                CoreError::PermissionDenied { resource: "note" },
                "permission denied: note",
            ),
            (CoreError::CalendarUnavailable, "calendar unavailable"),
            (CoreError::Maintenance, "database under maintenance"),
            (CoreError::SchemaMismatch, "schema mismatch"),
            (CoreError::Storage, "storage error"),
            (CoreError::Internal, "internal error"),
        ] {
            assert_eq!(e.to_string(), text);
        }
        assert_eq!(
            CoreError::amount_overflow(),
            CoreError::Validation {
                field: "amount",
                key: "amount.overflow"
            }
        );
    }

    /// Real SQLite violations carrying a personal value: mapped, and the value never shows.
    #[tokio::test]
    async fn real_violations_never_leak_the_value() {
        let mut c = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        c.execute("PRAGMA foreign_keys = ON").await.unwrap();
        c.execute("CREATE TABLE parent (id TEXT PRIMARY KEY)")
            .await
            .unwrap();
        c.execute(
            "CREATE TABLE t (name TEXT NOT NULL UNIQUE, n INTEGER, \
             parent_id TEXT REFERENCES parent(id), \
             CONSTRAINT n_positive CHECK (n > 0))",
        )
        .await
        .unwrap();
        c.execute(sqlx::query("INSERT INTO t (name, n) VALUES (?, 1)").bind(NAME))
            .await
            .unwrap();

        let dup = c
            .execute(sqlx::query("INSERT INTO t (name, n) VALUES (?, 1)").bind(NAME))
            .await
            .unwrap_err();
        let null = c
            .execute("INSERT INTO t (name, n) VALUES (NULL, 1)")
            .await
            .unwrap_err();
        let check = c
            .execute(sqlx::query("INSERT INTO t (name, n) VALUES (?, 0)").bind(NAME))
            .await
            .unwrap_err();
        let fk = c
            .execute(
                sqlx::query("INSERT INTO t (name, n, parent_id) VALUES ('x', 1, ?)").bind(NAME),
            )
            .await
            .unwrap_err();

        let mapped: Vec<CoreError> = [dup, null, check, fk]
            .into_iter()
            .map(|e| CoreError::from(DbError::from(e)))
            .collect();
        assert_eq!(
            mapped[0],
            CoreError::Conflict {
                key: "conflict.unique.t.name"
            }
        );
        assert_eq!(
            mapped[1],
            CoreError::Validation {
                field: "t.name",
                key: "validation.required"
            }
        );
        assert!(matches!(
            mapped[2],
            CoreError::Validation {
                key: "validation.check",
                ..
            }
        ));
        assert_eq!(
            mapped[3],
            CoreError::Validation {
                field: "foreign_key",
                key: "validation.reference_missing"
            }
        );
        for e in mapped {
            let shown = format!("{e} {e:?}");
            assert!(
                !shown.contains("Jeanne") && !shown.contains("Dupont"),
                "{shown}"
            );
        }
    }
}

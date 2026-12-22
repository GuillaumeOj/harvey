//! The single error type every command returns (§10, NFR-02).
//!
//! Payload fields are identifiers (`"siren"`, `"validation.siren.invalid"`, `"calendar"`), never user values,
//! personal-data ids, paths or SQL. They are [`Ident`]s, which only this module can build, from `&'static str`
//! constructors, so a runtime value cannot reach a payload. `Display` and `Debug` print the same identifiers and
//! nothing else.

use std::fmt;

use harvey_core::CoreError;
use harvey_db::DbError;
use serde::Serialize;

/// A payload identifier. The field is private and there is no public constructor, so only the `&'static str`
/// constructors of [`AppError`] can make one. It serializes and exports as a plain string.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(transparent)]
#[specta(inline)]
pub struct Ident(&'static str);

impl fmt::Display for Ident {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

impl fmt::Debug for Ident {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

/// Every command error. Tagged on `kind`; `field`, `key` and `resource` are identifiers, never user values.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AppError {
    NotFound,
    Validation {
        field: Ident,
        key: Ident,
    },
    Conflict {
        key: Ident,
    },
    PermissionDenied {
        resource: Ident,
    },
    CalendarUnavailable,
    Maintenance,
    SchemaMismatch,
    /// A database migration failed and was rolled back (or its snapshot failed): the app cannot start.
    MigrationFailed,
    Storage,
    /// macOS refused to change whether Harvey opens at login.
    LoginItemFailed,
    Internal,
}

impl AppError {
    /// A field failed validation. `field` names the field, `key` the i18n key of the reason.
    pub fn validation(field: &'static str, key: &'static str) -> Self {
        Self::Validation {
            field: Ident(field),
            key: Ident(key),
        }
    }

    /// The entity changed since the UI read it. `key` is the i18n key of the reason.
    pub fn conflict(key: &'static str) -> Self {
        Self::Conflict { key: Ident(key) }
    }

    /// The OS or the user denied access to `resource` (e.g. `"calendar"`).
    pub fn permission_denied(resource: &'static str) -> Self {
        Self::PermissionDenied {
            resource: Ident(resource),
        }
    }

    /// The i18n key of the user-facing message: `error.<kind>`, the same keys as `ui/src/lib/errors.ts`.
    pub fn message_key(&self) -> &'static str {
        match self {
            Self::NotFound => "error.not_found",
            Self::Validation { .. } => "error.validation",
            Self::Conflict { .. } => "error.conflict",
            Self::PermissionDenied { .. } => "error.permission_denied",
            Self::CalendarUnavailable => "error.calendar_unavailable",
            Self::Maintenance => "error.maintenance",
            Self::SchemaMismatch => "error.schema_mismatch",
            Self::MigrationFailed => "error.migration_failed",
            Self::Storage => "error.storage",
            Self::LoginItemFailed => "error.login_item_failed",
            Self::Internal => "error.internal",
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => f.write_str("NotFound"),
            Self::Validation { field, key } => write!(f, "Validation(field={field}, key={key})"),
            Self::Conflict { key } => write!(f, "Conflict(key={key})"),
            Self::PermissionDenied { resource } => {
                write!(f, "PermissionDenied(resource={resource})")
            }
            Self::CalendarUnavailable => f.write_str("CalendarUnavailable"),
            Self::Maintenance => f.write_str("Maintenance"),
            Self::SchemaMismatch => f.write_str("SchemaMismatch"),
            Self::MigrationFailed => f.write_str("MigrationFailed"),
            Self::Storage => f.write_str("Storage"),
            Self::LoginItemFailed => f.write_str("LoginItemFailed"),
            Self::Internal => f.write_str("Internal"),
        }
    }
}

/// Same output as `Display`: a derived `Debug` would be just as safe today, but writing it by hand keeps the rule
/// explicit when a variant gains a field.
impl fmt::Debug for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

impl std::error::Error for AppError {}

/// 1:1: every service error reaches the UI as the same kind. Its `&'static str` fields become [`Ident`]s.
impl From<CoreError> for AppError {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::NotFound { .. } => Self::NotFound,
            CoreError::Validation { field, key } => Self::validation(field, key),
            CoreError::Conflict { key } => Self::conflict(key),
            CoreError::PermissionDenied { resource } => Self::permission_denied(resource),
            CoreError::CalendarUnavailable => Self::CalendarUnavailable,
            CoreError::Maintenance => Self::Maintenance,
            CoreError::SchemaMismatch => Self::SchemaMismatch,
            CoreError::Storage => Self::Storage,
            // `CoreError` is `#[non_exhaustive]`: a new variant is internal until it is mapped here.
            _ => Self::Internal,
        }
    }
}

impl AppError {
    /// A startup failure (`Db::open`, the migration runner, the change feed's pool), before any service exists. It
    /// goes through the `CoreError` table, except that a failed run or snapshot stays `MigrationFailed`, an unusable
    /// data directory is `Storage`, and a kind the startup screen does not know (`NotFound`, …) is `Internal`.
    pub fn from_startup(e: &DbError) -> Self {
        match e {
            DbError::MigrationFailed { .. } | DbError::SnapshotFailed => Self::MigrationFailed,
            DbError::DataDirInICloud | DbError::DataDirInvalid => Self::Storage,
            // A file that cannot be used is what the user should see; at runtime it stays `Internal` (not retried).
            _ if e.is_storage_unavailable() => Self::Storage,
            _ => match Self::from(CoreError::from(e.clone())) {
                kind @ (Self::SchemaMismatch | Self::Maintenance | Self::Storage) => kind,
                _ => Self::Internal,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::AppError;

    /// Every variant, with its JSON payload, message key and `Display` output.
    fn cases() -> Vec<(AppError, Value, &'static str, &'static str)> {
        vec![
            (
                AppError::NotFound,
                json!({ "kind": "not_found" }),
                "error.not_found",
                "NotFound",
            ),
            (
                AppError::validation("siren", "validation.siren.invalid"),
                json!({ "kind": "validation", "field": "siren", "key": "validation.siren.invalid" }),
                "error.validation",
                "Validation(field=siren, key=validation.siren.invalid)",
            ),
            (
                AppError::conflict("conflict.invoice.changed"),
                json!({ "kind": "conflict", "key": "conflict.invoice.changed" }),
                "error.conflict",
                "Conflict(key=conflict.invoice.changed)",
            ),
            (
                AppError::permission_denied("calendar"),
                json!({ "kind": "permission_denied", "resource": "calendar" }),
                "error.permission_denied",
                "PermissionDenied(resource=calendar)",
            ),
            (
                AppError::CalendarUnavailable,
                json!({ "kind": "calendar_unavailable" }),
                "error.calendar_unavailable",
                "CalendarUnavailable",
            ),
            (
                AppError::Maintenance,
                json!({ "kind": "maintenance" }),
                "error.maintenance",
                "Maintenance",
            ),
            (
                AppError::SchemaMismatch,
                json!({ "kind": "schema_mismatch" }),
                "error.schema_mismatch",
                "SchemaMismatch",
            ),
            (
                AppError::MigrationFailed,
                json!({ "kind": "migration_failed" }),
                "error.migration_failed",
                "MigrationFailed",
            ),
            (
                AppError::Storage,
                json!({ "kind": "storage" }),
                "error.storage",
                "Storage",
            ),
            (
                AppError::LoginItemFailed,
                json!({ "kind": "login_item_failed" }),
                "error.login_item_failed",
                "LoginItemFailed",
            ),
            (
                AppError::Internal,
                json!({ "kind": "internal" }),
                "error.internal",
                "Internal",
            ),
        ]
    }

    #[test]
    fn covers_the_eleven_variants() {
        assert_eq!(cases().len(), 11);
    }

    #[test]
    fn serializes_with_kind_tag() {
        for (error, expected, _, _) in cases() {
            assert_eq!(serde_json::to_value(&error).unwrap(), expected, "{error}");
        }
    }

    #[test]
    fn message_key_is_error_dot_kind() {
        for (error, payload, key, _) in cases() {
            assert_eq!(error.message_key(), key);
            assert_eq!(key, format!("error.{}", payload["kind"].as_str().unwrap()));
        }
    }

    #[test]
    fn display_and_debug_print_only_identifiers() {
        for (error, _, _, display) in cases() {
            assert_eq!(error.to_string(), display);
            assert_eq!(format!("{error:?}"), display);
        }
    }

    #[test]
    fn from_core_error_is_one_to_one() {
        use harvey_core::CoreError;
        let cases = [
            (CoreError::NotFound { entity: "matter" }, AppError::NotFound),
            (
                CoreError::Validation {
                    field: "matter.reference",
                    key: "validation.required",
                },
                AppError::validation("matter.reference", "validation.required"),
            ),
            (
                CoreError::Conflict {
                    key: "conflict.stale",
                },
                AppError::conflict("conflict.stale"),
            ),
            (
                CoreError::PermissionDenied {
                    resource: "calendar",
                },
                AppError::permission_denied("calendar"),
            ),
            (
                CoreError::CalendarUnavailable,
                AppError::CalendarUnavailable,
            ),
            (CoreError::Maintenance, AppError::Maintenance),
            (CoreError::SchemaMismatch, AppError::SchemaMismatch),
            (CoreError::Storage, AppError::Storage),
            (CoreError::Internal, AppError::Internal),
        ];
        for (core, app) in cases {
            let label = core.to_string();
            assert_eq!(AppError::from(core), app, "{label}");
        }
    }

    #[test]
    fn startup_errors_keep_their_kind() {
        use harvey_db::DbError;
        let cases = [
            (
                DbError::SchemaMismatch {
                    found: 9,
                    expected: 1,
                },
                AppError::SchemaMismatch,
            ),
            (DbError::NotInitialised, AppError::SchemaMismatch),
            (
                DbError::MigrationFailed { version: 2 },
                AppError::MigrationFailed,
            ),
            (DbError::SnapshotFailed, AppError::MigrationFailed),
            (DbError::Maintenance, AppError::Maintenance),
            (DbError::Busy, AppError::Storage),
            (
                DbError::Sqlite {
                    code: 5,
                    constraint: None,
                },
                AppError::Storage,
            ),
            // CANTOPEN, IOERR_READ (extended), FULL, NOTADB: the file cannot be used.
            (
                DbError::Sqlite {
                    code: 14,
                    constraint: None,
                },
                AppError::Storage,
            ),
            (
                DbError::Sqlite {
                    code: 266,
                    constraint: None,
                },
                AppError::Storage,
            ),
            (
                DbError::Sqlite {
                    code: 13,
                    constraint: None,
                },
                AppError::Storage,
            ),
            (
                DbError::Sqlite {
                    code: 26,
                    constraint: None,
                },
                AppError::Storage,
            ),
            // A constraint or SQL error at startup is a bug, not storage.
            (
                DbError::Sqlite {
                    code: 1,
                    constraint: None,
                },
                AppError::Internal,
            ),
            (
                DbError::Io(std::io::ErrorKind::PermissionDenied),
                AppError::Storage,
            ),
            (DbError::DataDirInICloud, AppError::Storage),
            (DbError::DataDirInvalid, AppError::Storage),
            (DbError::RowNotFound, AppError::Internal),
            (DbError::Other("db.wal_unavailable"), AppError::Internal),
        ];
        for (db, app) in cases {
            assert_eq!(AppError::from_startup(&db), app, "{db}");
        }
    }

    #[test]
    fn is_a_std_error() {
        let error: Box<dyn std::error::Error> = Box::new(AppError::Internal);
        assert_eq!(error.to_string(), "Internal");
    }
}

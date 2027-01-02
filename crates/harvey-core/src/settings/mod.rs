//! Typed settings (#37, FR-142, §6.10): one registry, two scopes.
//!
//! - [`registry`]: the [`settings!`](registry) table, the typed [`Setting`] handles, [`REGISTRY`] and
//!   [`SettingsValues`] (the `Ui` keys, exported to TypeScript).
//! - [`device`]: where `Device` settings live (`local.json`, [`DeviceStore`]).
//! - [`firm`]: the firm profile singleton (#43): [`FirmProfile`], [`FirmProfilePatch`] and their rules.
//! - [`SettingsService`]: reads and writes them. `Shared` writes go to the `settings` table with a `change_log` row;
//!   `Device` writes go to `local.json` and are not in `change_log` (see `docs/database.md`, Settings).

pub mod device;
pub mod firm;
pub mod registry;
mod service;

#[cfg(test)]
mod tests;

#[cfg(any(test, feature = "test-util"))]
pub use device::MemoryDeviceStore;
pub use device::{DeviceStore, LocalSettingsFile};
pub use firm::{FirmProfile, FirmProfilePatch, VatRegime};
pub use registry::{
    BACKUP_FOLDER, BACKUP_INTERVAL_HOURS, BACKUP_KEY_REF, BACKUP_RECOVERY_KEY_SAVED_AT,
    BACKUP_RETENTION_ALL_HOURS, BACKUP_RETENTION_DAILY_DAYS, BACKUP_RETENTION_MONTHLY_MONTHS,
    BackupFolder, CONTACTS_PERSON_IDENTITY_FIELDS_ENABLED, DISPLAY_REFERENCE_ONLY, ErasedSetting,
    Exposure, ONBOARDING_COMPLETED_AT, ONBOARDING_REMINDER_DISMISSED_AT, ONBOARDING_STEPS,
    ProspectsView, REGISTRY, Registry, STARTUP_LOGIN_ITEM_DEFAULTED, Scope, Setting, SettingValue,
    SettingsSection, SettingsValues, SortDirection, TableSort, UI_PROSPECTS_VIEW,
    UI_SETTINGS_SECTION, UI_SETTINGS_WINDOW_STATE, UI_SIDEBAR_COLLAPSED, UI_TABLE_SORTS,
    UI_WINDOW_STATE, Validator, WindowFrame, WindowState,
};
pub use service::SettingsService;
pub(crate) use service::{
    ensure_app, firm_profile_apply, firm_profile_in, shared_get_in, shared_set_in,
};
#[cfg(feature = "backup")]
pub(crate) use service::{shared_get_valid_in, shared_replace_row_in, shared_valid_row_in};

//! Owned by SPEC §3.3 Matters (#70): the matters (dossiers) of a client, their reference, their status, their archive and
//! their parties (#71).
//!
//! - [`MatterService`]: list, create, update, archive, restore, duplicate, and the preview of the next reference.
//! - `service::create_matter`: a creation on an open transaction, which [`MatterService::create`] and
//!   [`MatterService::duplicate`] call.
//! - `party_service`: the party part of the service, and `add_party`, an addition on an open transaction; `party`: its
//!   rules, and the roles that a person or a company shows.
//! - [`MATTER_ARCHIVED_HOOKS`]: what runs in the transaction that archives a matter, whoever archives it.
//! - [`MATTER_DUPLICATED_HOOKS`]: what runs in the transaction that duplicates a matter.
//! - `quick`: the pinned and the recent matters (#74), and `touch_recent`, a recording on an open transaction.
//! - [`MatterMentionSource`]: the current label of a mentioned matter.
//!
//! This is client data: no `Debug` prints a value of a record or a search, and errors and logs carry ids, field names and
//! keys only (NFR-02).

mod archive;
mod duplicate;
mod matter;
mod mentions;
mod party;
mod party_service;
mod party_types;
mod quick;
mod service;
mod types;

pub use archive::{ArchiveHooks, HookFuture, MATTER_ARCHIVED_HOOKS, MatterArchivedHook};
pub(crate) use archive::{archive_open_matters, restore_client_matters};
pub use duplicate::{
    DuplicateOptions, DuplicatedHooks, MATTER_DUPLICATED_HOOKS, MatterDuplicatedHook,
};
pub use mentions::MatterMentionSource;
pub(crate) use party::party_roles_for;
pub(crate) use party_service::redact_matter_parties;
pub use party_types::{MatterParty, MatterPartyCreate, MatterPartyPatch, MatterRole, PartyKind};
pub(crate) use quick::quick_matters;
pub use quick::{DisplayPrivacy, QuickMatter};
pub use service::MatterService;
pub use types::{
    AreaTag, Matter, MatterClient, MatterCreate, MatterDuplicate, MatterListClient,
    MatterListFilter, MatterPage, MatterPatch, MatterRow, MatterSort,
};

/// The `change_log.entity` of a matter.
pub const MATTER: &str = "matter";
/// The `change_log.entity` of a party of a matter.
pub const MATTER_PARTY: &str = "matter_party";
/// The `change_log.entity` of a pin; its id is the one of the matter.
pub const PINNED_MATTER: &str = "pinned_matter";
/// The `change_log.entity` of a recent matter; its id is the one of the matter. Such a row alone causes no backup.
pub const RECENT_MATTER: &str = harvey_db::repos::quick_matter::RECENT_MATTER;

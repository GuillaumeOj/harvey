//! Owned by SPEC §3.3 Matters (#70): the matters (dossiers) of a client, their reference, their status and their archive.
//!
//! - [`MatterService`]: list, create, update, archive, restore, and the preview of the next reference.
//! - [`create_matter`]: a creation on an open transaction, which [`MatterService::create`] calls.
//! - [`MATTER_ARCHIVED_HOOKS`]: what runs in the transaction that archives a matter, whoever archives it.
//! - [`MatterMentionSource`]: the current label of a mentioned matter.
//!
//! This is client data: no `Debug` prints a value of a record or a search, and errors and logs carry ids, field names and
//! keys only (NFR-02).

mod archive;
mod matter;
mod mentions;
mod service;
mod types;

pub(crate) use archive::archive_open_matters;
pub use archive::{ArchiveHooks, HookFuture, MATTER_ARCHIVED_HOOKS, MatterArchivedHook};
pub use mentions::MatterMentionSource;
pub use service::{MatterService, create_matter};
pub use types::{
    AreaTag, Matter, MatterClient, MatterCreate, MatterListClient, MatterListFilter, MatterPage,
    MatterPatch, MatterRow, MatterSort,
};

/// The `change_log.entity` of a matter.
pub const MATTER: &str = "matter";

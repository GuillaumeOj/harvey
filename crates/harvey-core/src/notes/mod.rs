//! Owned by SPEC §3.6 Notes & interaction log (#77): the dated notes of a client, a matter or both.
//!
//! - [`NoteService`]: list, get, create, update, append to the body, delete.
//! - `note`: the rules of a note's fields, on the merged row.
//!
//! This is client data: no `Debug` prints a value of a note, and errors and logs carry ids, field names and keys only
//! (NFR-02).

mod note;
mod service;
mod types;

pub use service::NoteService;
pub use types::{
    Note, NoteClient, NoteCreate, NoteCursor, NoteListFilter, NoteMatter, NotePage, NotePatch,
    NoteRow, NoteTypeTag,
};

/// The `change_log.entity` of a note.
pub const NOTE: &str = "note";

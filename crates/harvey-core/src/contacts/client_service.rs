//! The client part of [`ContactService`] (spec #57): prospects and clients.

use harvey_db::DbError;
use harvey_db::repos::client::{self as repo, ClientQuery};
use harvey_db::repos::contact_point::Owner;
use sqlx::SqliteConnection;

use super::client::{merged, row_json};
use super::client_billing::{self as billing, Contact};
use super::client_types::{
    Client, ClientArchiveOptions, ClientArchived, ClientContact, ClientCreate, ClientLink,
    ClientListFilter, ClientPage, ClientPatch, ClientRow, ClientStage, kind_and_id,
};
use super::company_service::create_company;
use super::company_types::CompanyPatch;
use super::last_activity::activity_date;
use super::service::{ContactService, create_person};
use super::shared::{
    NOTHING_TO_DO, NotesPatch, contact_points, list_text, or_unchanged, parse_notes, search_words,
};
use super::types::PersonPatch;
use super::{CLIENT, ContactKind};
use crate::error::intern;
use crate::fields::invalid;
use crate::linked_data::{delete_refused, finish_hard_delete, refuse_linked};
use crate::matters::{archive_open_matters, restore_client_matters};
use crate::reference::{ProspectSemantic, RefList, RefSemantic, RefTag, in_tx};
use crate::{Action, Change, CoreError, Id, LocalDate, UtcInstant, WriteTx, ensure_version};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: CLIENT };

/// The conflict of a creation for a person or a company that has a record.
const ALREADY_EXISTS: CoreError = CoreError::Conflict {
    key: "client.already_exists",
};

/// The conflict of a hard delete that other data prevents.
const HAS_LINKED_DATA: &str = "client.has_linked_data";

/// The `change_log.action` of a conversion.
const CONVERT: Action = Action::custom("convert");

impl ContactService {
    /// One page of clients and prospects, and how many match. Filters of different kinds add up.
    ///
    /// Every word of the query must be in the name of the person or the company, in any order, without case or accents.
    ///
    /// # Errors
    ///
    /// `Validation`: `query` (`client.too_long`), `limit` (`client.limit_invalid`). A database error.
    pub async fn client_list(&self, filter: &ClientListFilter) -> Result<ClientPage, CoreError> {
        let text = list_text(
            filter.query.as_deref(),
            filter.limit,
            "client.too_long",
            "client.limit_invalid",
        )?;
        let query = &ClientQuery {
            stage: filter.stage.map(|stage| stage.as_str().to_owned()),
            words: search_words(text),
            status_ids: filter.status_ids.clone(),
            semantics: filter
                .semantics
                .iter()
                .map(|semantic| semantic.as_str().to_owned())
                .collect(),
            expected_area_ids: filter.expected_area_ids.clone(),
            archived: filter.archived.into(),
            sort: filter.sort.into(),
            direction: filter.direction.into(),
            offset: filter.offset,
            limit: filter.limit,
            activity_sources: self.activity_sources,
        };
        let page = self
            .ctx
            .read(|c| Box::pin(async move { Ok(repo::list(c, query).await?) }))
            .await?;
        let clock = self.ctx.clock().as_ref();
        Ok(ClientPage {
            rows: page
                .rows
                .into_iter()
                .map(|row| {
                    let last_activity = row
                        .last_activity
                        .as_deref()
                        .map(|raw| activity_date(raw, clock))
                        .transpose()?;
                    ClientRow::from_row(row, last_activity)
                })
                .collect::<Result<_, CoreError>>()?,
            total: u32::try_from(page.total).map_err(|_| CoreError::Internal)?,
        })
    }

    /// The client or prospect `id`, archived or not.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "client" }`; a database error.
    pub async fn client_get(&self, id: Id) -> Result<Client, CoreError> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let row = repo::get(c, id).await?.ok_or(NOT_FOUND)?;
                    with_contact(c, row).await
                })
            })
            .await
    }

    /// Makes a person or a company a prospect or a client. The person or the company can be a new one: it is created
    /// first, in the same transaction, so a refusal leaves nothing behind.
    ///
    /// # Errors
    ///
    /// `Validation { field, key }`: see the table of `api-contract.md`. The errors of a new contact are those of
    /// `person_create` and `company_create`, with `new_person.` or `new_company.` before the field. `NotFound` for an
    /// unknown person, company or list value. `Conflict`: `client.already_exists`, `client.short_code_taken`. A
    /// database error.
    pub async fn client_create(&self, mut input: ClientCreate) -> Result<Client, CoreError> {
        let subject = &Subject::take(&mut input)?;
        let stage = input.stage;
        let patch = &ClientPatch::from(input);
        let today = self.ctx.clock().today();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let owner = subject.owner(tx, today).await?;
                    let contact = Contact::load(tx.conn(), owner).await?;
                    // Before the rules: no field to fix would let this creation through.
                    if repo::get_by_owner(tx.conn(), owner).await?.is_some() {
                        return Err(ALREADY_EXISTS);
                    }
                    let blank = blank_row(tx, owner, stage, today).await?;
                    let row = merged(tx.conn(), &blank, patch).await?;
                    billing::check(&row, &contact)?;
                    repo::insert(tx.conn(), &row).await.map_err(write_refused)?;
                    tx.record(Change::create(CLIENT, row.id, row_json(&row)))
                        .await?;
                    build(tx.conn(), row, contact).await
                })
            })
            .await
    }

    /// Applies `patch` to the client or prospect `id`, archived or not, and returns the result. It never changes the
    /// stage; a patch that changes nothing writes nothing. The version of the person or the company does not move.
    ///
    /// # Errors
    ///
    /// `NotFound` for the record or an unknown list value; `Conflict { key: "conflict.stale" }` when
    /// `expected_updated_at` is not the stored version, or `client.short_code_taken`; `Validation { field, key }`: see
    /// the table of `api-contract.md`. Nothing is written then. A database error.
    pub async fn client_update(
        &self,
        id: Id,
        patch: &ClientPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Client, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let after = merged(tx.conn(), &before, patch).await?;
                    if after == before {
                        return Err(NOTHING_TO_DO);
                    }
                    let contact = Contact::load(tx.conn(), before.owner).await?;
                    if billing::is_touched(&before, &after) {
                        billing::check(&after, &contact)?;
                    }
                    let row = save(tx, &before, after, Action::UPDATE).await?;
                    build(tx.conn(), row, contact).await
                })
            })
            .await;
        or_unchanged(done, self.client_get(id)).await
    }

    /// Turns the prospect `id` into a client, archived or not: the `converted` prospect status `prospect_status_id`
    /// (`None`: the default one), the default client status, no lost reason. Everything else stays.
    ///
    /// # Errors
    ///
    /// In this order: `NotFound { entity: "client" }`; `Conflict`: `client.already_converted` on a client, then
    /// `conflict.stale` when `expected_updated_at` is given and is not the stored version;
    /// `NotFound { entity: "ref_value" }` for an unknown status; `Validation` on `prospect_status_id` for one that is
    /// not an active `converted` prospect status (`ref.wrong_list`, `ref.inactive`,
    /// `prospect.status_not_converted`), then when the billing profile is not enough for a client (the last three rows
    /// of the table of `api-contract.md`). Nothing is written then. A database error.
    pub async fn prospect_convert(
        &self,
        id: Id,
        prospect_status_id: Option<Id>,
        expected_updated_at: Option<UtcInstant>,
    ) -> Result<Client, CoreError> {
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if ClientStage::parse(&before.stage)? == ClientStage::Client {
                        return Err(CoreError::Conflict {
                            key: "client.already_converted",
                        });
                    }
                    if let Some(expected) = expected_updated_at {
                        ensure_version(before.updated_at, expected)?;
                    }
                    let converted = converted_status(tx.conn(), prospect_status_id).await?;
                    let status = in_tx::default_for(tx.conn(), RefList::ClientStatus).await?;
                    let after = repo::ClientRow {
                        stage: ClientStage::Client.as_str().to_owned(),
                        prospect_status_id: Some(converted),
                        client_status_id: Some(status),
                        lost_reason: None,
                        converted_at: Some(tx.now()),
                        ..before.clone()
                    };
                    let contact = Contact::load(tx.conn(), before.owner).await?;
                    billing::check(&after, &contact)?;
                    let row = save(tx, &before, after, CONVERT).await?;
                    build(tx.conn(), row, contact).await
                })
            })
            .await
    }

    /// Archives the client or prospect `id`; one already archived is returned as it is. The person or the company is
    /// left alone. With `archive_open_matters`, the matters of the client whose status is `open` are archived in the same
    /// transaction, those of a client already archived included. The result has the ids of the matters archived.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "client" }`; the error of a [`MatterArchivedHook`](crate::matters::MatterArchivedHook), and
    /// then nothing is archived; a database error.
    pub async fn client_archive(
        &self,
        id: Id,
        options: ClientArchiveOptions,
    ) -> Result<ClientArchived, CoreError> {
        let cascade = options.archive_open_matters.then_some(self.archive_hooks);
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let (row, is_written) = set_archived(tx, id, true).await?;
                    let matter_ids = match cascade {
                        Some(hooks) => archive_open_matters(tx, id, hooks).await?,
                        None => Vec::new(),
                    };
                    if !is_written && matter_ids.is_empty() {
                        return Err(NOTHING_TO_DO);
                    }
                    Ok(ClientArchived {
                        client: with_contact(tx.conn(), row).await?,
                        matter_ids,
                    })
                })
            })
            .await;
        or_unchanged(done, async {
            Ok(ClientArchived {
                client: self.client_get(id).await?,
                matter_ids: Vec::new(),
            })
        })
        .await
    }

    /// Restores the archived client or prospect `id`, then the matters `matter_ids`, all in one transaction. A record
    /// already live is left as it is, and an id given twice counts once. The other matters stay as they are.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "client" }`; `NotFound { entity: "matter" }` for an unknown matter or one of another client,
    /// and then nothing is restored; a database error.
    pub async fn client_restore(&self, id: Id, matter_ids: &[Id]) -> Result<Client, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let (row, is_written) = set_archived(tx, id, false).await?;
                    let restored = restore_client_matters(tx, id, matter_ids).await?;
                    if !is_written && restored == 0 {
                        return Err(NOTHING_TO_DO);
                    }
                    with_contact(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.client_get(id)).await
    }

    /// Hard-deletes the client or prospect `id` (FR-08), not its person or company. No `change_log` diff of the record
    /// keeps a value. A client cannot be mentioned, so no document changes.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "client" }` for an actor other than the app (FR-169); `NotFound`;
    /// `Conflict { key: "client.has_linked_data" }` when other data references the client. Nothing is changed then. A
    /// database error.
    pub async fn client_delete(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(CLIENT)?;
        let links = self.links;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    refuse_linked(tx, CLIENT, id, links, HAS_LINKED_DATA).await?;
                    repo::delete(tx.conn(), id)
                        .await
                        .map_err(|e| delete_refused(e, HAS_LINKED_DATA))?;
                    finish_hard_delete(tx, CLIENT, id).await
                })
            })
            .await
    }
}

/// Who a new client record is about. It has no `Debug`: it is personal data.
enum Subject {
    /// A stored person or company.
    Existing(Owner),
    /// A person to create.
    Person(PersonPatch, NotesPatch),
    /// A company to create.
    Company(CompanyPatch, NotesPatch),
}

impl Subject {
    /// Takes the contact out of `input`.
    ///
    /// # Errors
    ///
    /// `Validation { field: "person_id", key: "client.contact_required" }` unless there is exactly one.
    fn take(input: &mut ClientCreate) -> Result<Self, CoreError> {
        match (
            input.person_id,
            input.company_id,
            input.new_person.take(),
            input.new_company.take(),
        ) {
            (Some(id), None, None, None) => Ok(Self::Existing(Owner::Person(id))),
            (None, Some(id), None, None) => Ok(Self::Existing(Owner::Company(id))),
            (None, None, Some(person), None) => {
                let patch = PersonPatch::from(person);
                let notes = parse_notes(patch.notes.as_ref());
                Ok(Self::Person(patch, notes))
            }
            (None, None, None, Some(company)) => {
                let patch = CompanyPatch::from(company);
                let notes = parse_notes(patch.notes.as_ref());
                Ok(Self::Company(patch, notes))
            }
            _ => Err(invalid("person_id", "client.contact_required")),
        }
    }

    /// The person or the company, created in the caller's transaction when it is new.
    ///
    /// # Errors
    ///
    /// Those of `person_create` and `company_create`, their fields [`prefixed`].
    async fn owner(&self, tx: &mut WriteTx<'_>, today: LocalDate) -> Result<Owner, CoreError> {
        match self {
            Self::Existing(owner) => Ok(*owner),
            Self::Person(patch, notes) => create_person(tx, patch, notes, today)
                .await
                .map(|row| Owner::Person(row.id))
                .map_err(|e| prefixed("new_person", e)),
            Self::Company(patch, notes) => create_company(tx, patch, notes)
                .await
                .map(|row| Owner::Company(row.id))
                .map_err(|e| prefixed("new_company", e)),
        }
    }
}

/// `error` with `prefix` before its field. The names are a bounded set, as [`intern`] requires: two prefixes, before
/// the fields a contact's creation can refuse.
fn prefixed(prefix: &'static str, error: CoreError) -> CoreError {
    match error {
        CoreError::Validation { field, key } => invalid(intern(&format!("{prefix}.{field}")), key),
        error => error,
    }
}

/// The prospect status a conversion records: `wanted`, else the default `converted` one.
///
/// # Errors
///
/// `NotFound { entity: "ref_value" }`; `Validation` on `prospect_status_id`: `ref.wrong_list`, `ref.inactive`, then
/// `prospect.status_not_converted`; a database error.
async fn converted_status(
    conn: &mut SqliteConnection,
    wanted: Option<Id>,
) -> Result<Id, CoreError> {
    const FIELD: &str = "prospect_status_id";
    let Some(id) = wanted else {
        return in_tx::default_with_semantic(conn, ProspectSemantic::Converted).await;
    };
    // No stored value: the prospect's own status is no exception, it is not a `converted` one.
    in_tx::ensure_selectable(conn, id, RefList::ProspectStatus, FIELD, None).await?;
    if in_tx::semantic_of(conn, id).await? != Some(RefSemantic::Converted) {
        return Err(invalid(FIELD, "prospect.status_not_converted"));
    }
    Ok(id)
}

/// Archives or restores the client `id` in the caller's transaction, and returns its row with whether it was written: a
/// client that is so already is not. The one place that does it.
///
/// # Errors
///
/// `NotFound { entity: "client" }`; a database error.
async fn set_archived(
    tx: &mut WriteTx<'_>,
    id: Id,
    archived: bool,
) -> Result<(repo::ClientRow, bool), CoreError> {
    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
    if before.archived_at.is_some() == archived {
        return Ok((before, false));
    }
    Ok((save_archived(tx, &before, archived).await?, true))
}

/// Writes `before` as archived or restored, with its `change_log` row.
async fn save_archived(
    tx: &mut WriteTx<'_>,
    before: &repo::ClientRow,
    archived: bool,
) -> Result<repo::ClientRow, CoreError> {
    let mut after = before.clone();
    after.archived_at = archived.then(|| tx.now());
    let action = if archived {
        Action::ARCHIVE
    } else {
        Action::RESTORE
    };
    save(tx, before, after, action).await
}

/// The client record of the person or the company `owner`, if there is one.
///
/// # Errors
///
/// `Internal` for a stored value the schema forbids; a database error.
pub(super) async fn link_of(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Option<ClientLink>, CoreError> {
    let Some(row) = repo::get_by_owner(conn, owner).await? else {
        return Ok(None);
    };
    let stage = ClientStage::parse(&row.stage)?;
    let status = match stage {
        ClientStage::Prospect => row.prospect_status_id,
        ClientStage::Client => row.client_status_id,
    };
    Ok(Some(ClientLink {
        id: row.id,
        stage,
        // `ck_client_stage_fields`: a record has a status of its stage.
        status: in_tx::tag_of(conn, status.ok_or(CoreError::Internal)?).await?,
        archived_at: row.archived_at,
    }))
}

/// The client of `row` with its person or company.
async fn with_contact(
    conn: &mut SqliteConnection,
    row: repo::ClientRow,
) -> Result<Client, CoreError> {
    let contact = Contact::load(conn, row.owner).await?;
    build(conn, row, contact).await
}

/// The client of `row` and its `contact`, with its list values.
async fn build(
    conn: &mut SqliteConnection,
    row: repo::ClientRow,
    contact: Contact,
) -> Result<Client, CoreError> {
    let (kind, contact_id) = kind_and_id(row.owner);
    Ok(Client {
        id: row.id,
        stage: ClientStage::parse(&row.stage)?,
        prospect_status: tag(conn, row.prospect_status_id).await?,
        client_status: tag(conn, row.client_status_id).await?,
        source: tag(conn, row.source_id).await?,
        expected_area: tag(conn, row.expected_area_id).await?,
        billing: billing::resolve(&row, &contact),
        billing_address: billing::own_address(&row),
        contact: ClientContact {
            kind,
            id: contact_id,
            display_name: contact.display_name,
            archived_at: contact.archived_at,
        },
        contact_points: contact_points(contact.points)?,
        lost_reason: row.lost_reason,
        first_contact_date: row.first_contact_date,
        converted_at: row.converted_at,
        short_code: row.short_code,
        is_professional: row.is_professional,
        billing_name: row.billing_name,
        billing_siren: row.billing_siren,
        billing_vat_number: row.billing_vat_number,
        mcp_excluded: row.mcp_excluded,
        archived_at: row.archived_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

async fn tag(conn: &mut SqliteConnection, id: Option<Id>) -> Result<Option<RefTag>, CoreError> {
    match id {
        Some(id) => in_tx::tag_of(conn, id).await.map(Some),
        None => Ok(None),
    }
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change as `action`. Returns the
/// row written.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::ClientRow,
    mut after: repo::ClientRow,
    action: Action,
) -> Result<repo::ClientRow, CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after)
        .await
        .map_err(write_refused)?;
    tx.record(
        Change::update(CLIENT, after.id, row_json(before), row_json(&after)).with_action(action),
    )
    .await?;
    Ok(after)
}

/// The error of a refused `INSERT` or `UPDATE`: the unique indexes have keys of their own. They count archived records.
fn write_refused(error: DbError) -> CoreError {
    match CoreError::from(error) {
        // The owner keys are a backstop: `client_create` looks for a record first.
        CoreError::Conflict {
            key: "conflict.unique.client.person_id" | "conflict.unique.client.company_id",
        } => ALREADY_EXISTS,
        CoreError::Conflict {
            key: "conflict.unique.client.short_code",
        } => CoreError::Conflict {
            key: "client.short_code_taken",
        },
        error => error,
    }
}

/// A new row of `owner` with a new id and the defaults of its stage: what a creation patches.
///
/// # Errors
///
/// `NotFound { entity: "ref_value" }` when the status list is not seeded; a database error.
async fn blank_row(
    tx: &mut WriteTx<'_>,
    owner: Owner,
    stage: ClientStage,
    today: LocalDate,
) -> Result<repo::ClientRow, CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    let (prospect_status_id, client_status_id, first_contact_date) = match stage {
        ClientStage::Prospect => {
            let status = in_tx::default_with_semantic(tx.conn(), ProspectSemantic::Open).await?;
            (Some(status), None, Some(today))
        }
        ClientStage::Client => {
            let status = in_tx::default_for(tx.conn(), RefList::ClientStatus).await?;
            (None, Some(status), None)
        }
    };
    Ok(repo::ClientRow {
        id: Id::new(),
        owner,
        stage: stage.as_str().to_owned(),
        prospect_status_id,
        client_status_id,
        lost_reason: None,
        source_id: None,
        expected_area_id: None,
        first_contact_date,
        converted_at: None,
        short_code: None,
        is_professional: kind_and_id(owner).0 == ContactKind::Company,
        billing_name: None,
        billing_address_line1: None,
        billing_address_line2: None,
        billing_postal_code: None,
        billing_city: None,
        billing_country: None,
        billing_siren: None,
        billing_vat_number: None,
        mcp_excluded: false,
        archived_at: None,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    })
}

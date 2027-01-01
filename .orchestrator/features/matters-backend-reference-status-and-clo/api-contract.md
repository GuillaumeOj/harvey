# API contract: matters (#70)

For #73 (screens), #71, #74, #75, #84 and #113. `spec.md` has the decisions. `RefTag`, `RefSemantic`, `ClientStage`,
`ContactKind`, `RichTextDocument`, `ArchivedFilter`, `SortDirection` and `NumberingPreview` exist already. Specta generates the
types into `ui/src/bindings.ts`, and may split one into `_Serialize` / `_Deserialize`.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `matter_list` | `filter: MatterListFilter` | `MatterPage` |
| `matter_get` | `id` | `Matter` |
| `matter_create` | `input: MatterCreate` | `Matter` |
| `matter_update` | `id`, `patch: MatterPatch`, `expected_updated_at` | `Matter` |
| `matter_archive` | `id` | `Matter` |
| `matter_restore` | `id` | `Matter` |
| `matter_reference_preview` | `client_id: string \| null`, `practice_area_id: string \| null` | `NumberingPreview` |
| `client_archive` (changed) | `id`, **`archive_open_matters: boolean`** | `Client` |

All return `Result<T, AppError>`. An unknown `id` is `not_found { entity: "matter" }`.

`expected_updated_at` is the `base_updated_at` of the issue, under the name that every other command uses.
`client_archive` takes a flat boolean: an argument called `options` would clash with the one tauri-specta adds.

## Types

```ts
// A practice area as a matter shows it: a RefTag without semantic, with its code.
type AreaTag = { id: string; label: string; code: string | null; color: RefColor; active: boolean };

type Matter = {
  id: string;
  reference: string;
  title: string;
  client: {
    id: string;
    stage: ClientStage;
    kind: ContactKind;
    display_name: string;          // "Prénom Nom", or the company name
    archived_at: string | null;
  };
  status: RefTag;                  // read `semantic` ("open" | "closed"), never the label
  practice_area: AreaTag | null;
  opened_date: string;             // YYYY-MM-DD
  closed_at: string | null;        // set exactly when the status is closed
  summary: RichTextDocument | null;
  mcp_excluded: boolean;           // read-only until #114
  archived_at: string | null;
  created_at: string;
  updated_at: string;              // send back as expected_updated_at
};

type MatterCreate = {
  client_id: string;
  title: string;
  practice_area_id?: string | null;
  status_id?: string | null;       // default: the list default if it is open, else the first active open value
  opened_date?: string | null;     // default: today, local
  reference?: string | null;       // absent, null or blank = generated
  summary?: RichTextDocument | null;
};

// Absent or null = leave unchanged. "" clears practice_area_id; nothing else can be cleared but the summary.
type MatterPatch = {
  client_id?: string | null;       // only the current one is accepted
  title?: string | null;
  practice_area_id?: string | null;
  status_id?: string | null;
  opened_date?: string | null;
  reference?: string | null;
  summary?: RichTextDocument | null;   // an empty document clears it, as for a person's notes
};

type MatterListFilter = {
  client_id?: string | null;
  query?: string | null;           // words of the title and the reference
  status_ids?: string[];           // any of them; [] = all
  semantics?: RefSemantic[];       // same, by semantic
  practice_area_ids?: string[];    // any of them; [] = all
  archived?: "exclude" | "include" | "only";   // default "exclude"
  sort?: "reference" | "title" | "opened_date" | "client" | "status";   // default "reference"
  direction?: "asc" | "desc";      // default "asc"
  offset?: number;                 // default 0
  limit?: number;                  // default 100, 1 to 500
};

type MatterPage = { rows: MatterRow[]; total: number };   // total = matches, all pages

type MatterRow = {
  id: string;
  reference: string;
  title: string;
  client: { id: string; kind: ContactKind; display_name: string; list_name: string };   // list_name: "Nom Prénom"
  status: RefTag;
  practice_area: AreaTag | null;
  opened_date: string;
  closed_at: string | null;
  archived_at: string | null;
  updated_at: string;
};
```

**The « (n) » of the client archive dialog**: `total` of
`matter_list({ client_id, semantics: ["open"], limit: 1 })`. These are the matters that `archive_open_matters` archives.

## Rules

Texts are trimmed. The merged record (stored + patch) is checked in this order; the first failure is returned as
`Validation { field, key }`. Lengths are in characters.

| Field | Rule | Key |
| --- | --- | --- |
| `client_id` | create: the client is not archived | `matter.client_archived` |
| `client_id` | update: the stored one | `matter.client_immutable` |
| `title` | not empty | `matter.title_required` |
| `title` | ≤ 200 | `matter.too_long` |
| `reference` | update: not empty | `matter.reference_required` |
| `reference` | ≤ 200 | `matter.too_long` |
| `opened_date` | a `YYYY-MM-DD` date (blank: today on creation, refused on update) | `matter.opened_date_invalid` |
| `status_id`, `practice_area_id` | a value of the right list | `ref.wrong_list` |
| the same | newly assigned: active | `ref.inactive` |
| `summary` | a valid document | `rich_text.*` |
| `practice_area_id` | generated reference with `{AREA}`: an area with a code | `numbering.area_code_missing` |
| `client.short_code` | generated reference with `{CLIENT}`: a client with a short code | `numbering.client_short_code_missing` |

- An unknown client or list value is `not_found` with `client` or `ref_value`. `practice_area_id` is a text in the patch, since
  `""` clears it; one that is not an id is `not_found` (`ref_value`).
- List: `query` over 200 characters is `{ field: "query", key: "matter.too_long" }`; `limit` out of 1 to 500 is
  `{ field: "limit", key: "matter.limit_invalid" }`.
- `matter_reference_preview` puts the last two rows in `errors`, with `reference: null`. With `client_id: null` or
  `practice_area_id: null` it says what is missing for the same reason: the form decides whether to show it before the user has
  chosen. The reference of the created matter is the one `matter_create` returns, which may differ from the preview.
- The preview checks less than a creation: an archived client or a deactivated practice area still gets a reference
  (`matter_create` then answers `matter.client_archived` or `ref.inactive`). A value of another list is
  `{ field: "practice_area_id", key: "ref.wrong_list" }`.
- Archiving an archived matter and restoring a live one return it as it is: no write, no event.
- The `archived` flag of a mentioned matter is the matter's own, not its client's.

## Conflicts

| Key | When |
| --- | --- |
| `conflict.stale` | `expected_updated_at` is not the stored version. Nothing is written. |
| `matter.reference_taken` | Another matter has this reference, archived or not. |

`client_delete` now answers `client.has_linked_data` for a client with a matter.

## Events

Any effective change emits `entity_changed` for `matter` with the matter's id. A client cascade emits one `matter` per
archived matter, and `client` only if the client was not archived already. A matter's queries also show data of `client`, `person`, `company` and `ref_value`; `RefValue.in_use` and the
numbering preview can change with a `matter`. #73 adds these to `entityEvents.ts` with its queries.

## For the next backend issues

- **Archive hook** (#74, #84): implement `matters::MatterArchivedHook` and append it to `matters::MATTER_ARCHIVED_HOOKS`.
- **Creation on an open transaction** (#75): the function that `MatterService::create` calls.

## For the screens (#73)

- **Mentions**: a mention stores a label of at most 200 characters, and « reference · title » can reach 403. The search that
  offers matters after `@` must cut the label it inserts; `mention_resolve` gives the whole one.
- **Restore preview**: it does not show the number of matters until the catalog has `settings.backup.restore.count.matter.*` and
  `TABLES` in `PreviewParts.tsx` has `matter`.

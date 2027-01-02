# API contract: notes (#77)

For #78 (timeline), #81, #90 and #113. `spec.md` has the decisions. `RefColor` and `RichTextDocument` exist already. Specta
generates the types into `ui/src/bindings.ts`, and may split one into `_Serialize` / `_Deserialize`.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `note_list` | `filter: NoteListFilter` | `NotePage` |
| `note_get` | `id` | `Note` |
| `note_create` | `input: NoteCreate` | `Note` |
| `note_update` | `id`, `patch: NotePatch`, `expected_updated_at` | `Note` |
| `note_delete` | `id` | `null` |

All return `Result<T, AppError>`. An unknown `id` is `not_found`. `expected_updated_at` is the
`base_updated_at` of the issue, under the name that every other command uses.

## Types

```ts
type NoteTypeTag = {
  id: string;
  label: string;
  code: string | null;             // always null today: note types have no code
  color: RefColor;
  active: boolean;
};

// What the note itself is attached to. A note on a matter only has client = null, although the matter has a client.
type NoteClient = { id: string; display_name: string };   // "Prénom Nom", or the company name
type NoteMatter = { id: string; reference: string };

type Note = {
  id: string;
  type: NoteTypeTag;
  client: NoteClient | null;       // at least one of the two
  matter: NoteMatter | null;
  occurred_at: string;             // UTC instant
  duration_s: number | null;       // never 0
  title: string;                   // "" when there is none: the UI shows a fallback
  body: RichTextDocument | null;
  created_at: string;
  updated_at: string;              // send back as expected_updated_at
};

type NoteCreate = {
  client_id?: string | null;       // at least one of the two
  matter_id?: string | null;
  type_id?: string | null;         // default: the default of the list
  occurred_at?: string | null;     // default: now
  duration_s?: number | null;      // 0 = none
  title?: string | null;
  body?: RichTextDocument | null;
};

// Absent or null = leave unchanged.
type NotePatch = {
  client_id?: string | null;       // "" detaches
  matter_id?: string | null;       // "" detaches
  type_id?: string | null;
  occurred_at?: string | null;
  duration_s?: number | null;      // 0 clears
  title?: string | null;           // "" clears
  body?: RichTextDocument | null;  // an empty document clears
};

type NoteListFilter = {
  client_id?: string | null;
  include_matter_notes?: boolean;  // default true; only read with client_id
  matter_id?: string | null;
  type_ids?: string[];             // any of them; [] = all
  from_date?: string | null;       // YYYY-MM-DD, local, included
  to_date?: string | null;         // YYYY-MM-DD, local, included
  cursor?: NoteCursor | null;      // the next_cursor of the previous page; absent = first page
  limit?: number;                  // default 50, 1 to 500
};

type NoteCursor = { occurred_at: string; id: string };

type NotePage = { rows: NoteRow[]; next_cursor: NoteCursor | null };   // null = last page

type NoteRow = {
  id: string;
  type: NoteTypeTag;
  client: NoteClient | null;
  matter: NoteMatter | null;
  occurred_at: string;
  duration_s: number | null;
  title: string;
  excerpt: string;                 // the first 300 characters of the plain text, line feeds included; "" without a body
  updated_at: string;
};
```

Order: `occurred_at` descending, then `id` descending. Keep the same filters from one page to the next.

With `client_id`, `include_matter_notes: true` gives the notes of the client and those of its matters;
`false` gives the notes of the client that have no matter.

## Rules

The title is trimmed. The merged note (stored + patch) is checked in this order; the first failure is returned as
`Validation { field, key }`.

| Field | Rule | Key |
| --- | --- | --- |
| `client_id` | a client or a matter | `note.owner_required` |
| `matter_id` | with a client: a matter of that client | `note.matter_client_mismatch` |
| `client_id`, `matter_id` | newly attached: not archived | `note.owner_archived` |
| `duration_s` | not negative | `note.duration_negative` |
| `title` | ≤ 200 characters | `note.too_long` |
| `type_id` | a value of `note_type` | `ref.wrong_list` |
| `type_id` | newly chosen: active | `ref.inactive` |
| `body` | a valid document | `rich_text.*` |

- An unknown owner or type is `not_found`; so is a `client_id` or a `matter_id` that is not an id, since both are texts (`""`
  detaches).
- Over IPC, `not_found` carries no entity (`AppError` in `ui/src/bindings.ts`): the UI reads the note, its owners and its type
  again to know which one is gone. Inside the core, `CoreError::NotFound` names it: `note`, `client`, `matter` or `ref_value`.
- To move a note to a matter of another client, change or clear `client_id` in the same patch.
- A live matter of an archived client takes notes, as long as the note does not name the client.
- List: `limit` out of 1 to 500 is `{ field: "limit", key: "note.limit_invalid" }`. A range that ends before it starts is empty.

## Conflicts and permissions

- `conflict.stale`: `expected_updated_at` is not the stored version. Nothing is written.
- `note_delete` is final and takes no version. From MCP or the widget it is `permission_denied { resource: "note" }`.
- `client_delete` now answers `client.has_linked_data` for a client with a note. `ref_delete` answers `ref.in_use` for the type of
  a note.

## Events

Any effective change emits `entity_changed` for `note` with the note's id, a deletion included. Writing a note never moves the
`updated_at` of its client or its matter.

## For the next issues

- **#78**: in `entityEvents.ts`, `note` changes what `client` (last activity) and `ref_value` (`in_use`) show; the queries of
  notes show data of `client`, `matter`, `person`, `company` and `ref_value`. An icon per type needs stable codes on the note
  types. The restore preview does not count the notes until the catalog has `settings.backup.restore.count.note.*` and `TABLES`
  in `PreviewParts.tsx` has `note`.
- **#81**: index `title`, `body_text` and the label of the type. `note` has no folded column.
- **#113**: `NoteService::append_body(id, blocks, base_updated_at)` appends at the end and never replaces. On `conflict.stale`,
  read the note again and retry. Nothing in this service stops MCP from calling `update` with a body: #113 does.

# API contract: matter parties (#71)

For #73 (screens), #75, #81 and #113. `spec.md` has the decisions. `RefTag`, `RichTextDocument` and the `Matter` types exist
already. Specta generates the types into `ui/src/bindings.ts`, and may split one into `_Serialize` / `_Deserialize`.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `matter_party_list` | `matter_id` | `MatterParty[]`, in order of `position` |
| `matter_party_add` | `matter_id`, `input: MatterPartyCreate` | `MatterParty` |
| `matter_party_update` | `id`, `patch: MatterPartyPatch`, `expected_updated_at` | `MatterParty` |
| `matter_party_remove` | `id` | `null` |

All return `Result<T, AppError>`. `expected_updated_at` is the `base_updated_at` of the issue, under the name that every other
command uses.

## Types

```ts
type PartyKind = "person" | "company" | "free";

type MatterParty = {
  id: string;
  matter_id: string;
  kind: PartyKind;
  person_id: string | null;        // set when kind is "person"
  company_id: string | null;       // set when kind is "company"
  display_name: string;            // "Prénom Nom", the company name, or the free name
  archived: boolean;               // the person or the company is archived; false for a free name
  role: RefTag;                    // label, color, active; its semantic is always null
  court: string | null;            // juridiction
  chamber: string | null;
  case_number: string | null;      // n° RG
  other_references: string | null;
  notes: RichTextDocument | null;
  position: number;                // the order only: there can be gaps
  created_at: string;
  updated_at: string;              // send back as expected_updated_at
};

type MatterPartyCreate = {
  // Exactly one of the three.
  person_id?: string | null;
  company_id?: string | null;
  free_name?: string | null;
  role_id: string;
  court?: string | null;
  chamber?: string | null;
  case_number?: string | null;
  other_references?: string | null;
  notes?: RichTextDocument | null;
};

// Absent or null = leave unchanged. "" clears court, chamber, case_number and other_references; an empty document clears the
// notes.
type MatterPartyPatch = {
  // At most one of the three: it replaces the current owner, whatever its kind.
  person_id?: string | null;
  company_id?: string | null;
  free_name?: string | null;
  role_id?: string | null;
  court?: string | null;
  chamber?: string | null;
  case_number?: string | null;
  other_references?: string | null;
  notes?: RichTextDocument | null;
};

// New field of `Person` and `Company`: matter_roles: MatterRole[]
type MatterRole = {
  party_id: string;                // the key of the line: one matter can appear twice, with two roles
  matter_id: string;
  reference: string;
  title: string;
  role: RefTag;
  archived: boolean;               // the matter is archived
};
```

`matter_roles`: live matters first, then the latest opened, then the reference. It is not in the list rows
(`PersonRow`, `CompanyRow`). A matter where the contact is only the client is not in it.

## Rules

Texts are trimmed. Lengths are in characters. In this order, the first failure is returned:

1. `not_found` for the matter (list, add) or the party (`matter_party`: update, remove).
2. Update: `Conflict { key: "conflict.stale" }`.
3. The table below, on the merged record, as `Validation { field, key }`.
4. `Conflict { key: "party.duplicate" }`: this person or company already has this role on this matter.

| Field | Rule | Key |
| --- | --- | --- |
| `person_id` | add: exactly one owner; update: at most one. `null` is not given, a blank `free_name` is given | `party.owner_required` |
| `free_name` | not blank, when given | `party.free_name_required` |
| `free_name` | ≤ 200 | `party.too_long` |
| `person_id`, `company_id` | it exists, archived or not | `not_found` (`person`, `company`) |
| `role_id` | it exists | `not_found` (`ref_value`) |
| `role_id` | of the list `party_role` | `ref.wrong_list` |
| `role_id` | active, when newly chosen | `ref.inactive` |
| `court`, `chamber`, `case_number` | ≤ 200 | `party.too_long` |
| `other_references` | ≤ 500 | `party.too_long` |
| `notes` | the rich-text model | `rich_text.*` |

`matter_party_remove` from an actor other than the app: `PermissionDenied { resource: "matter_party" }`.

`person_delete` and `company_delete` now also answer `person.has_linked_data` / `company.has_linked_data` for a contact that is a
party. Deleting a party role in use answers `ref.in_use`.

## Events

Each mutation emits `entity_changed` for `matter_party` only. For #73, in `entityEvents.ts` with its queries:

- `matter_party` also changes `person` and `company` (`matter_roles`) and `ref_value` (`in_use`);
- `person`, `company` and `ref_value` also change `matter_party` (name, archived flag, role);
- `matter` also changes `person` and `company` (reference, title, archived flag).

## For the next backend issues

- **#75** (duplicate a matter): copy the rows through the function on an open `WriteTx` that `party_add` calls.
- **#81** (search): the source is the table; a removal is a real `DELETE`.
- **#113** (`add_matter_party`): `MatterService::party_add` with an MCP actor.

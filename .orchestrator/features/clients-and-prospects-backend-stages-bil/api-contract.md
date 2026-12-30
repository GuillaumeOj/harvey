# API contract: clients and prospects (#57)

For #59 (screens), #70 (matters), #93 (invoices) and #113 / #126 (MCP). `spec.md` has the decisions. `ContactPoint` is
that of #54. Specta generates the types into `ui/src/bindings.ts`; it may split a type into `_Serialize` /
`_Deserialize` variants.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `client_list` | `filter: ClientListFilter` | `ClientPage` |
| `client_get` | `id` | `Client` |
| `client_create` | `input: ClientCreate` | `Client` |
| `client_update` | `id`, `patch: ClientPatch`, `expected_updated_at` | `Client` |
| `client_archive` | `id` | `Client` |
| `client_restore` | `id` | `Client` |
| `client_delete` | `id` | `null` |
| `prospect_convert` | `id` | `Client` |

All return `Result<T, AppError>`. An unknown `id` is `not_found { entity: "client" }`.

## Types

```ts
type ClientStage = "prospect" | "client";
type ContactKind = "person" | "company";

// A reference-list value as a record shows it, active or not.
type RefTag = {
  id: string;
  label: string;
  color: RefColor;
  semantic: RefSemantic | null;   // null on sources and practice areas
  active: boolean;
};

type BillingAddress = {
  line1: string | null;
  line2: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;         // ISO 3166-1 alpha-2; never null in an answer
};

type Client = {
  id: string;
  stage: ClientStage;
  contact: {
    kind: ContactKind;
    id: string;                   // of the person or the company
    display_name: string;         // "Prénom Nom", or the company name
    archived_at: string | null;
  };
  contact_points: ContactPoint[]; // of the person or the company, by position
  prospect_status: RefTag | null; // null on a client created directly
  client_status: RefTag | null;   // null on a prospect
  lost_reason: string | null;     // only with a "lost" status
  source: RefTag | null;
  expected_area: RefTag | null;
  first_contact_date: string | null;   // YYYY-MM-DD
  converted_at: string | null;
  short_code: string | null;
  is_professional: boolean;
  // Own values; null = follows the contact.
  billing_name: string | null;
  billing_address: BillingAddress | null;
  billing_siren: string | null;
  billing_vat_number: string | null;
  // What an invoice would use: own values, else those of the contact.
  billing: {
    name: string;
    address: BillingAddress | null;
    siren: string | null;
    vat_number: string | null;
  };
  mcp_excluded: boolean;          // read-only until #114
  archived_at: string | null;
  created_at: string;
  updated_at: string;             // send back as expected_updated_at
};

type ClientCreate = {
  person_id?: string | null;      // exactly one of the two
  company_id?: string | null;
  stage: ClientStage;
  prospect_status_id?: string | null;   // default: the list default
  client_status_id?: string | null;     // default: the list default
  lost_reason?: string | null;
  source_id?: string | null;
  expected_area_id?: string | null;
  first_contact_date?: string | null;   // default: today on a prospect, none on a client; "" = none
  short_code?: string | null;
  is_professional?: boolean | null;     // default: true for a company, false for a person
  billing_name?: string | null;
  billing_address?: BillingAddress | null;
  billing_siren?: string | null;
  billing_vat_number?: string | null;
};

// Absent or null = leave unchanged. "" clears; statuses cannot be cleared.
type ClientPatch = {
  stage?: ClientStage | null;           // only the current one is accepted
  prospect_status_id?: string | null;
  client_status_id?: string | null;
  lost_reason?: string | null;
  source_id?: string | null;            // "" clears
  expected_area_id?: string | null;     // "" clears
  first_contact_date?: string | null;
  short_code?: string | null;
  is_professional?: boolean | null;
  billing_name?: string | null;         // "" = follow the contact again, like the next three
  billing_address?: BillingAddress | null;   // the whole address; no line, postal code or city = follow the contact
  billing_siren?: string | null;
  billing_vat_number?: string | null;
};

type ClientListFilter = {
  stage?: ClientStage | null;                    // default: both
  query?: string | null;                         // words of the display name
  status_ids?: string[];                         // status of the current stage, any of them; [] = all
  semantics?: RefSemantic[];                     // same, by semantic
  expected_area_ids?: string[];                  // any of them; [] = all
  archived?: "exclude" | "include" | "only";     // default "exclude"
  sort?: "name" | "status" | "last_activity";    // default "name"
  direction?: "asc" | "desc";                    // default "asc"
  offset?: number;                               // default 0
  limit?: number;                                // default 100, 1 to 500
};

type ClientPage = { rows: ClientRow[]; total: number };   // total = matches, all pages

type ClientRow = {
  id: string;
  stage: ClientStage;
  kind: ContactKind;
  display_name: string;
  status: RefTag;                       // of the current stage
  expected_area: RefTag | null;
  source: RefTag | null;
  first_contact_date: string | null;
  last_activity: string | null;         // YYYY-MM-DD; always null in M1
  archived_at: string | null;
  updated_at: string;                   // to change the status from a list or a card
};

// Added to Person and Company:
//   client: { id: string; stage: ClientStage; status: RefTag; archived_at: string | null } | null
```

Filters of different kinds add up (AND).

## Rules

Texts are trimmed; an empty text is `NULL`. The merged result (stored + patch) is checked in the order below, and the
first failure is returned as `Validation { field, key }`. Lengths are in characters.

| Field | Rule | Key |
| --- | --- | --- |
| `person_id` | create: exactly one of `person_id` and `company_id` | `client.contact_required` |
| `stage` | update: `prospect` on a client | `client.cannot_revert_to_prospect` |
| `stage` | update: `client` on a prospect | `prospect.convert_required` |
| `prospect_status_id`, `client_status_id` | belongs to the current stage | `client.status_wrong_stage` |
| the four `*_id` of a list | a value of the right list | `ref.wrong_list` |
| the same | newly assigned: active | `ref.inactive` |
| `prospect_status_id` | newly assigned: not of semantic `converted` | `prospect.convert_required` |
| `lost_reason` | not empty when the status is `lost` | `prospect.lost_reason_required` |
| `lost_reason` | ≤ 500 | `client.too_long` |
| `first_contact_date` | a `YYYY-MM-DD` date | `client.first_contact_date_invalid` |
| `short_code` | after uppercasing: 1 to 10 of `A–Z0–9` | `client.short_code_invalid` |
| `billing_name` | ≤ 200 | `client.too_long` |
| `billing_address.line1`, `.line2` | ≤ 200 | `client.too_long` |
| `billing_address.postal_code` | ≤ 20 | `client.too_long` |
| `billing_address.city` | ≤ 100 | `client.too_long` |
| `billing_address.country` | two letters, uppercased; `FR` when empty | `client.country_invalid` |
| `billing_siren` | whitespace removed; 9 digits, Luhn | `client.siren_invalid` |
| `billing_vat_number` | whitespace removed, uppercased; the rule of `company.vat_number` | `client.vat_number_invalid` |
| `billing_vat_number` | a French one contains the SIREN of `billing`, when both are set | `client.vat_siren_mismatch` |
| `billing_siren` | professional client in France: `billing.siren` is set | `client.professional_requires_siren` |
| `billing_vat_number` | professional client in France: `billing.vat_number` is set | `client.professional_requires_vat` |

- An unknown `person_id`, `company_id` or list value is `not_found` with `person`, `company` or `ref_value`.
- **The last three rows** are checked when the record is created, at conversion, and when a patch changes
  `is_professional` or a `billing_*` field. The last two only apply to `stage = "client"`. « In France » = the
  country of `billing.address` is `FR`, or there is no address.
- A status equal to the stored one is accepted whatever the stage, so a client can be sent back whole.
- `source_id` and `expected_area_id` are texts, since `""` clears them; one that is not an id is `not_found`
  (`ref_value`). The other ids are typed: `""` there is a bad argument, not an `AppError`.
- The VAT number and the SIREN are compared as resolved in `billing`: a company's VAT number against the client's own SIREN
  is refused too.
- Archived records behave like live ones: an archived prospect can be converted and stays archived, and a client can be created
  for an archived person or company.
- `prospect_convert` can fail with those three: open the billing form, save it with `client_update`, convert again.
- List: `query` over 200 characters → `{ field: "query", key: "client.too_long" }`; `limit` out of 1 to 500 →
  `{ field: "limit", key: "client.limit_invalid" }`.

## Conflicts

| Key | When |
| --- | --- |
| `conflict.stale` | `expected_updated_at` is not the stored version. Nothing is written. |
| `client.already_exists` | The person or the company already has a record, archived or not (see `Person.client`). Said before any rule on the fields. |
| `client.already_converted` | `prospect_convert` on a client. |
| `client.short_code_taken` | Another record has this short code, archived or not. |
| `client.has_linked_data` | Hard delete of a client that other data references. |

`client_delete` from anything but the app is `permission_denied { resource: "client" }`. `person_delete` and
`company_delete` now answer `person.has_linked_data` / `company.has_linked_data` when there is a client record.

## Events

Any effective change emits `entity_changed` for `client` with the client's id. Client queries also show data of
`person`, `company`, `contact_point` and `ref_value`; `Person.client` and `Company.client` show data of `client`.
`RefValue.in_use` can change with a `client` too, so #59 refetches the reference lists on it.

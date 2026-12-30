# API contract: affiliations (#56)

The contract of the three `affiliation_*` commands and of what they add to `Person` and `Company`, for #58 (screens), #81
(search) and #113 (MCP). `spec.md` has the decisions. Specta generates the types into `ui/src/bindings.ts`.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `affiliation_create` | `input: AffiliationCreate` | `Affiliation` |
| `affiliation_update` | `id`, `patch: AffiliationPatch`, `expected_updated_at` | `Affiliation` |
| `affiliation_delete` | `id` | `null` |

All return `Result<T, AppError>`. To read affiliations, call `person_get` or `company_get`.

## Types

```ts
type Affiliation = {
  id: string;
  person: AffiliationParty;         // display_name: "Prénom Nom"
  company: AffiliationParty;        // display_name: the name
  role: AffiliationRole;
  start_date: string | null;        // YYYY-MM-DD
  end_date: string | null;          // YYYY-MM-DD, last day included
  active: boolean;                  // no end_date, or end_date >= today
  is_primary_contact: boolean;
  created_at: string;
  updated_at: string;               // send back as expected_updated_at
};

type AffiliationParty = { id: string; display_name: string; archived: boolean };

type AffiliationRole = {
  id: string;
  label: string;
  color: RefColor;
  active: boolean;                  // false: deactivated, kept here but not offered in pickers
};

type AffiliationCreate = {
  person_id: string;
  company_id: string;
  role_id: string;
  start_date?: string | null;
  end_date?: string | null;
  is_primary_contact?: boolean;     // default false
};

// Absent or null = leave unchanged. "" clears a date.
type AffiliationPatch = {
  role_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  is_primary_contact?: boolean | null;
};
```

Added to the types of #54 and #55, nothing else changes in them:

```ts
type Person     = { /* … */ affiliations: Affiliation[] };
type Company    = { /* … */ affiliations: Affiliation[] };
type PersonRow  = { /* … */ companies: string[] };   // names, active affiliations only, by name
type CompanyRow = { /* … */ persons: string[] };     // same
```

`affiliations` has the active ones first, then the latest `start_date` (none last), then the name of the other side.
It is read-only: `person_update` and `company_update` do not take it.

## Validation

Checked in the order below on the merged result (stored + patch); the first failure is returned. Nothing is written then.

| Field | Rule | Error |
| --- | --- | --- |
| `person_id` | exists | `not_found { entity: "person" }` |
| `company_id` | exists | `not_found { entity: "company" }` |
| `role_id` | exists | `not_found { entity: "ref_value" }` |
| `role_id` | in the `affiliation_role` list | `validation`, `ref.wrong_list` |
| `role_id` | active, when it is new or changed | `validation`, `ref.inactive` |
| `start_date`, `end_date` | a real `YYYY-MM-DD` date | `validation`, `affiliation.date_invalid` |
| `end_date` | ≥ `start_date` when both are set | `validation`, `affiliation.end_before_start` |

## Conflicts

| Key | When |
| --- | --- |
| `conflict.stale` | `expected_updated_at` is not the stored version. |
| `affiliation.duplicate` | Same person, company, role and `start_date` (or both without one) as another affiliation. |
| `affiliation.overlap` | Same person, company and role as another affiliation, and the periods share at least one day. |
| `person.has_linked_data`, `company.has_linked_data` | `person_delete` / `company_delete` while an affiliation exists. |
| `ref.in_use` | `ref_delete` of a role that an affiliation uses. |

An unknown affiliation `id` is `not_found { entity: "person_company" }`. `affiliation_delete` from anything but the app is
`permission_denied { resource: "person_company" }`.

## Primary contact

At most one per company. Setting it on one affiliation clears it on the company's previous one, which gets a new
`updated_at`: read the company again after a change. `false` clears it, and the company then has none.

## Events

An effective change emits `entity_changed` for `person_company` with the ids of the affiliations written, the previous
primary contact included. It emits nothing for `person` or `company`, whose `updated_at` does not move. A person or company
query must listen to `person_company`, and to `person`, `company` and `ref_value` for the names, archived flags and
role labels it shows.

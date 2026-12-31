# API contract: additions of #59

Everything else is in `clients-and-prospects-backend-stages-bil/api-contract.md` and is unchanged. Calls that do not use the additions
behave as before.

## `client_create`: a new contact in the same transaction

```ts
type ClientCreate = {
  // Exactly one of the four.
  person_id?: string | null;
  company_id?: string | null;
  new_person?: PersonCreate | null;    // the input of person_create
  new_company?: CompanyCreate | null;  // the input of company_create
  // ... the other fields, unchanged
};
```

- None, or more than one, of the four: `Validation { field: "person_id", key: "client.contact_required" }`.
- The contact is checked first, with the rules and keys of `person_create` / `company_create`. The `field` is prefixed:
  `new_person.last_name`, `new_company.siren`, `new_person.contact_points.0.value`.
- Then the client, as today. `billing` resolves on the new contact, so a SIREN given in `new_company` satisfies
  `client.professional_requires_siren`.
- One transaction: a refusal writes nothing, no `change_log` row included. On success there is one `create` for the contact, one per
  contact point and one for the client, and `entity_changed` is emitted for each entity.

## `prospect_convert`: the status to record

`prospect_convert(id, prospect_status_id?: string | null) -> Client`

- Left out or null: as today, the default `converted` value.
- Given: a value of the prospect-status list, active, of semantic `converted`.

Checks, in this order; the first failure is returned and nothing is written:

| Check | Error |
| --- | --- |
| the record exists | `not_found { entity: "client" }` |
| it is a prospect | `Conflict { key: "client.already_converted" }` |
| the value exists | `not_found { entity: "ref_value" }` |
| it is in the prospect-status list | `Validation { field: "prospect_status_id", key: "ref.wrong_list" }` |
| it is active | same field, `ref.inactive` |
| its semantic is `converted` | same field, `prospect.status_not_converted` (new key) |
| billing profile | the three keys of #57 |

## `dashboard_get`: section `prospects_by_status`

```ts
type DashboardCards = { /* ... */ prospects_by_status: ProspectsByStatus | null };
type ProspectsByStatus = { statuses: { status: RefTag; count: number }[] };
```

- Live records (`archived_at` null) with `stage = "prospect"` and a status of semantic `open`, deactivated statuses included.
- One entry per status with at least one prospect, by the position of the status. The UI adds up the total.
- Always present: an empty list is the card's empty state. `null` only when the section failed (`failed` has it).
- One bounded query, in the read transaction of the dashboard. Counts only: no name.

## Setting

`ui.prospects_view`: `"table" | "board"`, scope `Device`, exposure `Ui`, default `"table"`, readable and writable from the main window
like `ui.sidebar_collapsed`.

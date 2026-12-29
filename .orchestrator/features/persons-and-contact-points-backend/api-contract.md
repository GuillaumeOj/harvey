# API contract: persons (#54)

The contract of the seven `person_*` commands, for #58 (screens), #113 (MCP) and #55 (same shapes for companies).
`spec.md` has the decisions. Specta generates the types into `ui/src/bindings.ts`; it may split a type into
`_Serialize` / `_Deserialize` variants.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `person_list` | `filter: PersonListFilter` | `PersonPage` |
| `person_get` | `id` | `Person` |
| `person_create` | `input: PersonCreate` | `Person` |
| `person_update` | `id`, `patch: PersonPatch`, `expected_updated_at` | `Person` |
| `person_archive` | `id` | `Person` |
| `person_restore` | `id` | `Person` |
| `person_delete` | `id` | `null` |

All return `Result<T, AppError>`. An unknown `id` is `not_found`.

## Types

```ts
type Civility = "monsieur" | "madame";
type ContactPointKind = "email" | "phone" | "address" | "other";

type Person = {
  id: string;
  civility: Civility | null;
  first_name: string | null;
  last_name: string;
  birth_date: string | null;        // YYYY-MM-DD
  birth_place: string | null;
  nationality: string | null;
  profession: string | null;
  notes: RichTextDocument | null;   // BlockNote block array; null = empty
  contact_points: ContactPoint[];   // by position
  archived_at: string | null;
  created_at: string;
  updated_at: string;               // send back as expected_updated_at
};

type ContactPoint = {
  id: string;
  kind: ContactPointKind;
  label: string | null;             // "Domicile", "Bureau"…
  value: string | null;             // email, phone, other; null on an address
  address_line1: string | null;
  address_line2: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;           // ISO 3166-1 alpha-2 on an address, else null
  is_primary: boolean;
};

// `id` absent = new point. Array order = position. A point is always sent whole: an absent field is empty.
type ContactPointInput = {
  id?: string | null;
  kind: ContactPointKind;
  label?: string | null;
  value?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  postal_code?: string | null;
  city?: string | null;
  country?: string | null;          // address: "FR" when absent or empty
  is_primary?: boolean;
};

type PersonCreate = {
  civility?: Civility | null;
  first_name?: string | null;
  last_name: string;
  birth_date?: string | null;
  birth_place?: string | null;
  nationality?: string | null;
  profession?: string | null;
  notes?: RichTextDocument | null;
  contact_points?: ContactPointInput[];   // an `id` here is refused: not_found
};

// Absent or null = leave unchanged. "" clears a text or birth_date, "none" clears civility, [] clears notes.
type PersonPatch = {
  civility?: Civility | "none" | null;
  first_name?: string | null;
  last_name?: string | null;              // "" is refused
  birth_date?: string | null;
  birth_place?: string | null;
  nationality?: string | null;
  profession?: string | null;
  notes?: RichTextDocument | null;
  contact_points?: ContactPointInput[] | null;   // the whole wanted list; [] deletes every point
};

type PersonListFilter = {
  query?: string | null;
  archived?: "exclude" | "include" | "only";     // default "exclude"
  sort?: "name" | "created" | "updated";         // default "name"
  direction?: "asc" | "desc";                    // default "asc"
  offset?: number;                               // default 0
  limit?: number;                                // default 100, 1 to 500
};

type PersonPage = { rows: PersonRow[]; total: number };   // total = matches, all pages

type PersonRow = {
  id: string;
  civility: Civility | null;
  first_name: string | null;
  last_name: string;
  profession: string | null;
  email: string | null;             // the primary one, else the first
  phone: string | null;             // same
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
```

#56, #57 and #71 add `affiliations`, `client` and `matter_roles` to `Person`: additions only.

## Normalisation and validation

Every text is trimmed; an empty text is `NULL`. The merged result (stored + patch) is checked in the order below and the
first failure is returned as `Validation { field, key }`. Lengths are in characters, after trimming.

| Field | Rule | Key |
| --- | --- | --- |
| `last_name` | not empty | `person.last_name_required` |
| `last_name`, `first_name` | ≤ 100 | `person.too_long` |
| `birth_date` | a real `YYYY-MM-DD` date | `person.birth_date_invalid` |
| `birth_date` | not after today (local date of the `Clock`) | `person.birth_date_future` |
| `birth_place`, `profession` | ≤ 200 | `person.too_long` |
| `nationality` | ≤ 100 | `person.too_long` |
| `notes` | `RichText` rules | `rich_text.*` |
| `contact_points` | ≤ 50 points | `contact_point.too_many` |
| `contact_points` | no `id` twice | `contact_point.duplicate_id` |

Then each contact point in order, with `field` = `contact_points.<index>.<field>`:

| Field | Rule | Key |
| --- | --- | --- |
| `label` | ≤ 100 | `contact_point.too_long` |
| `value` | required unless `address` | `contact_point.value_required` |
| `value` | email ≤ 254, phone ≤ 50, other ≤ 500 | `contact_point.too_long` |
| `value` (email) | no space, one `@`, 1 to 64 characters before it, a domain with a dot and no empty label | `contact_point.email_invalid` |
| `value` (phone) | at least one digit | `contact_point.phone_invalid` |
| `address_line1` | one of `address_line1`, `postal_code`, `city` is set | `contact_point.address_required` |
| `address_line1`, `address_line2` | ≤ 200 | `contact_point.too_long` |
| `postal_code` | ≤ 20 | `contact_point.too_long` |
| `city` | ≤ 100 | `contact_point.too_long` |
| `country` | two letters, uppercased | `contact_point.country_invalid` |
| `is_primary` | one per kind (spec, decision 13) | `contact_point.multiple_primary` |

An address ignores `value`; the other kinds ignore the address fields. The domain of an email is lowercased; the part
before `@` is kept as typed.

List: `query` over 200 characters → `{ field: "query", key: "person.too_long" }`; `limit` out of 1 to 500 →
`{ field: "limit", key: "person.limit_invalid" }`.

## Conflicts

| Key | When |
| --- | --- |
| `conflict.stale` | `expected_updated_at` is not the stored version. Nothing is written. |
| `person.has_linked_data` | Hard delete of a person that other data references. |

`person_delete` from anything but the app is `permission_denied { resource: "person" }`.

## Events

Any effective change emits `entity_changed` for `person` with the person's id, and one for `contact_point` when points
changed. Query keys start with `"person"`; nothing needs to listen to `contact_point`.

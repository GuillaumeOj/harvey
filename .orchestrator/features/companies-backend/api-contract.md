# API contract: companies (#55)

The contract of the seven `company_*` commands, for #56 / #57 (which add to `Company`), #58 (screens) and #113 (MCP).
`spec.md` has the decisions. `ContactPoint`, `ContactPointInput` and the rules of contact points are those of #54
(`../persons-and-contact-points-backend/api-contract.md`). Specta generates the types into `ui/src/bindings.ts`; it may
split a type into `_Serialize` / `_Deserialize` variants.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `company_list` | `filter: CompanyListFilter` | `CompanyPage` |
| `company_get` | `id` | `Company` |
| `company_create` | `input: CompanyCreate` | `Company` |
| `company_update` | `id`, `patch: CompanyPatch`, `expected_updated_at` | `Company` |
| `company_archive` | `id` | `Company` |
| `company_restore` | `id` | `Company` |
| `company_delete` | `id` | `null` |

All return `Result<T, AppError>`. An unknown `id` is `not_found { entity: "company" }`.

## Types

```ts
type Company = {
  id: string;
  name: string;
  legal_form: string | null;        // free text: "SARL", "SAS"…
  siren: string | null;             // 9 digits, no space
  siret: string | null;             // 14 digits, no space
  vat_number: string | null;        // "FR44732829320", "DE123456789"
  website: string | null;           // https URL, to open with link_open
  notes: RichTextDocument | null;   // BlockNote block array; null = empty
  contact_points: ContactPoint[];   // by position
  archived_at: string | null;
  created_at: string;
  updated_at: string;               // send back as expected_updated_at
};

type CompanyCreate = {
  name: string;
  legal_form?: string | null;
  siren?: string | null;
  siret?: string | null;
  vat_number?: string | null;
  website?: string | null;
  notes?: RichTextDocument | null;
  contact_points?: ContactPointInput[];   // an `id` here is refused: not_found
};

// Absent or null = leave unchanged. "" clears a text ("" is refused for name), [] clears notes.
type CompanyPatch = {
  name?: string | null;
  legal_form?: string | null;
  siren?: string | null;
  siret?: string | null;
  vat_number?: string | null;
  website?: string | null;
  notes?: RichTextDocument | null;
  contact_points?: ContactPointInput[] | null;   // the whole wanted list; [] deletes every point
};

type CompanyListFilter = {
  query?: string | null;
  legal_forms?: string[];                        // any of them, ASCII case ignored; blank ones dropped; [] = all
  archived?: "exclude" | "include" | "only";     // default "exclude"
  sort?: "name" | "created" | "updated";         // default "name"
  direction?: "asc" | "desc";                    // default "asc"
  offset?: number;                               // default 0
  limit?: number;                                // default 100, 1 to 500
};

type CompanyPage = { rows: CompanyRow[]; total: number };   // total = matches, all pages

type CompanyRow = {
  id: string;
  name: string;
  legal_form: string | null;
  siren: string | null;
  city: string | null;              // registered address, else the primary one, else the first
  email: string | null;             // the primary one, else the first
  phone: string | null;             // same
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
```

#56 and #57 add `affiliations` and `client` to `Company`: additions only.

**Registered address**: the contact point with `kind === "address"` and `label === "Siège social"` (the first one). The
service stores that exact label for any case or accent variant of it on a company's address.

## Normalisation and validation

Every text is trimmed; an empty text is `NULL`. `siren`, `siret` and `vat_number` lose every whitespace character;
`vat_number` is uppercased. The merged result (stored + patch) is checked in the order below and the first failure is
returned as `Validation { field, key }`. Lengths are in characters.

| Field | Rule | Key |
| --- | --- | --- |
| `name` | not empty | `company.name_required` |
| `name` | ≤ 200 | `company.too_long` |
| `legal_form` | ≤ 100 | `company.too_long` |
| `siren` | 9 digits, Luhn | `company.siren_invalid` |
| `siret` | 14 digits, Luhn; for SIREN `356000000` (La Poste), digit sum multiple of 5, except the head office `35600000000048`, which passes Luhn | `company.siret_invalid` |
| `siret` | starts with `siren` when both are set | `company.siret_siren_mismatch` |
| `vat_number` | `FR`: 2-digit key + SIREN, key = `(12 + 3 × (SIREN mod 97)) mod 97` | `company.vat_number_invalid` |
| `vat_number` | other prefix: `^[A-Z]{2}[A-Z0-9]{2,12}$` | `company.vat_number_invalid` |
| `vat_number` | `FR`: its SIREN is `siren` when both are set | `company.vat_siren_mismatch` |
| `website` | an `https` link the shared allowlist accepts, ≤ 2048 bytes | `company.website_invalid` |
| `notes` | `RichText` rules | `rich_text.*` |
| `contact_points…` | rules of #54 | `contact_point.*` |

List: `query` over 200 characters → `{ field: "query", key: "company.too_long" }`; `limit` out of 1 to 500 →
`{ field: "limit", key: "company.limit_invalid" }`.

## Conflicts

| Key | When |
| --- | --- |
| `conflict.stale` | `expected_updated_at` is not the stored version. Nothing is written. |
| `company.has_linked_data` | Hard delete of a company that other data references. |

`company_delete` from anything but the app is `permission_denied { resource: "company" }`.

## Events

Any effective change emits `entity_changed` for `company` with the company's id, and one for `contact_point` when points
changed. Query keys start with `"company"`; nothing needs to listen to `contact_point`.

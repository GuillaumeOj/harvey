# API contract: duplicate detection (#60)

For the modals of #58 and #59. `spec.md` has the decisions. `ContactKind` is that of #57. Specta generates the types into
`ui/src/bindings.ts`.

## Command (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `contact_find_duplicates` | `draft: DuplicateDraft` | `DuplicateCandidate[]` |

`Result<T, AppError>`. It reads only: no event, no `change_log`. The draft never gives a `validation` error; only a
database or startup error is possible.

## Types

```ts
type DuplicateDraft =
  | {
      kind: "person";
      exclude_id?: string | null;    // the record being edited
      first_name?: string | null;
      last_name: string;
      emails?: string[];
      phones?: string[];
    }
  | {
      kind: "company";
      exclude_id?: string | null;
      name: string;
      siren?: string | null;         // spaces allowed
      siret?: string | null;         // its first 9 digits count as a SIREN
      emails?: string[];
      phones?: string[];
    };

type DuplicateCriterion = "email" | "phone" | "siren";

type DuplicateCandidate = {
  kind: ContactKind;                 // that of the draft
  id: string;                        // of the person or the company
  display_name: string;              // "Prénom Nom", or the company name
  criteria: DuplicateCriterion[];    // at least one, in the order siren, email, phone
  archived: boolean;
};
```

## Rules

| Draft | A stored record is a candidate when |
| --- | --- |
| person | same name, and a shared email or phone |
| company | a shared SIREN; or same name, and a shared email or phone |

- Values are sent as typed: the server normalises them. Empty and incomplete ones are ignored.
- `criteria` has every criterion that matches.
- At most 5 candidates: live before archived, then the most criteria, then name, then `id`.
- An empty array means no duplicate, or nothing to compare yet.
- A candidate can already be a client or a prospect. `client_create` then answers `client.already_exists`, which #59 handles
  for any contact it lets the user pick.

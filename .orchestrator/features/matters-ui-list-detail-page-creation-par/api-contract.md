# API contract: matters UI (#73)

One change, for the *Annuler* of a client archive (spec, point 1). Everything else exists: see the contracts of
`matters-backend-reference-status-and-clo` (#70) and `matter-parties-backend` (#71).

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `client_archive` (changed) | `id`, `archive_open_matters: boolean` | **`ClientArchived`** |
| `client_restore` (changed) | `id`, **`matter_ids: string[]`** | `Client` |

```ts
type ClientArchived = {
  client: Client;
  matter_ids: string[];   // the matters this call archived, oldest first; [] without the cascade
};
```

## Rules

- `client_archive`: `matter_ids` has only what this call archived. Without `archive_open_matters`, or when nothing was open, it is empty.
  A client already archived is returned as it is, with the matters that the cascade still found open.
- `client_restore` restores the client, then each matter of `matter_ids`, **in one transaction**: all or nothing. `[]` is today's
  behaviour.
- A matter of `matter_ids` that is already live is left as it is: no write, no event. The same for the client. The same id twice
  counts once.
- An unknown id, or a matter of another client, is `not_found { entity: "matter" }`, and nothing is written.
- Each restored record has its `change_log` row (action `restore`), so `entity_changed` follows for `client` and for each `matter`.
- A restore runs no hook: pins and timers do not come back (#70).
- Matters are restored through the one function that `matter_restore` also uses.

## For the screens

- The « (n) » of the dialog: `total` of `matter_list({ client_id, semantics: ["open"], limit: 1 })`. It can be out of date when the user
  confirms: the toast counts `matter_ids`.
- *Annuler*: `client_restore(id, matter_ids)` with the answer of the archive. « Restaurer » of the page: `client_restore(id, [])`.

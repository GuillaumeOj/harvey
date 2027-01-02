# API contract: duplicate a matter (#75)

One new command. `Matter`, `NumberingPreview` and `matter_reference_preview` exist: see the contract of
`matters-backend-reference-status-and-clo` (#70). Specta generates the type into `ui/src/bindings.ts`.

## Command (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `matter_duplicate` | `id` (the source), `input: MatterDuplicate` | `Matter` (the new one) |

```ts
type MatterDuplicate = {
  title: string;
  client_id: string;
  practice_area_id?: string | null;   // null, absent or blank = none, never "that of the source"
  copy_parties: boolean;
  copy_fee_agreement?: boolean;       // default false; nothing reads it before #91
};
```

## Rules

In this order; the first failure is returned, and nothing is written.

| Case | Error |
| --- | --- |
| Unknown source | `not_found { entity: "matter" }` |
| Unknown client | `not_found { entity: "client" }` |
| Archived client | `Validation { client_id, matter.client_archived }` |
| Blank title, or over 200 characters | `Validation { title, matter.title_required }`, `{ title, matter.too_long }` |
| Practice area: unknown, of another list, deactivated | `not_found { entity: "ref_value" }`, `Validation { practice_area_id, ref.wrong_list }`, `{ practice_area_id, ref.inactive }` |
| `{AREA}` without an area or its code | `Validation { practice_area_id, numbering.area_code_missing }` |
| `{CLIENT}` without a short code | `Validation { client.short_code, numbering.client_short_code_missing }` |

- Over IPC, `not_found` carries no entity (`AppError` in `ui/src/bindings.ts`): the UI reads the source, the client, then the
  practice area again to know which one is gone.
- The source can be archived or closed. It is not changed, so there is no `expected_updated_at`.
- The new matter: generated reference, default open status, opened today, no summary, not archived.
- `mcp_excluded` is `true` when the source has it, or when the source's client has it and `client_id` is another client.
- Parties: all columns but `id`, `matter_id` and the audit columns, same positions. A deactivated role and an archived person or
  company are copied as they are.
- Two calls make two matters: the form must not send twice.

## Events

`entity_changed` for `matter` (the new id) and, when parties were copied, for `matter_party`. Nothing for the source.

## For the screens

- Everything to prefill is in the `Matter` of the page: `title`, `client` (`archived_at`), `practice_area` (`active`), `archived_at`.
- The preview checks less than the command: an archived client or a deactivated area still gets a reference there.

## For #91: the hook

```rust
pub trait MatterDuplicatedHook: fmt::Debug + Send + Sync {
    fn on_duplicated<'a>(
        &'a self,
        tx: &'a mut WriteTx<'_>,
        source_id: Id,
        new_id: Id,
        options: DuplicateOptions, // { copy_parties: bool, copy_fee_agreement: bool }, Copy
    ) -> HookFuture<'a>;
}
```

Append it to `matters::MATTER_DUPLICATED_HOOKS`. It is called on every duplication, so it must read `options.copy_fee_agreement`. It
runs in the same transaction, after the matter and its parties are written. Its error rolls everything back. Database work only: it
may run again. The copied agreement is a draft; a signature is never copied.

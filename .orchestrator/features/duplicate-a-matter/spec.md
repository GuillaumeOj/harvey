# Duplicate a matter (#75)

Issue: GuillaumeOj/harvey#75 (epic #10). Spec refs: FR-24, FR-08, FR-13, FR-21, FR-166, §9.2, §10, NFR-02, NFR-07. It builds on #69
(numbering), #70 (matters) and #71 (parties), merged, and on #73 (matter screens), **in progress in another feature**.

## Goal

From a matter, the lawyer opens a second one with the same set-up: same client or another, same practice area, same parties, and a
new reference. Later, the fee agreement follows through a hook (#91).

Shapes and rules of the command: `api-contract.md`. Screens: `ux-brief.md`.

## Points to approve

These depend on other work, differ from the issue, or settle something it leaves open.

1. **The screens wait for #73.** The matter page, its « … » menu (`registerMatterAction`), the client field and the reference
   block of « Nouveau dossier » do not exist on `main` yet: #73 builds them. The issue only names #71 as a blocker. The backend
   and the UX spec start now. The frames start once the page **Matters** is in Harvey.figcraft and you have validated it. The
   frontend starts once #73 is merged and brought in here. One pull request, at the end.
2. **No reference by hand in the modal.** The issue says « always newly generated », so the block shows the preview without
   « Modifier ». When the format needs a code that is missing, the modal says which one and where to add it, and « Dupliquer » is
   refused until then. « Nouveau dossier », by contrast, lets the user type one.
3. **A party keeps its role even when that role was deactivated since.** It is a copy, not a new choice. `add_party` would refuse
   it, so the copy shares only its last step (write the row, log it). This replaces the note of #71 that says to call `add_party`.
4. **A deactivated practice area is not carried over.** The matter itself is new, and `create` refuses such a value
   (`ref.inactive`). The modal then starts without an area and says why.
5. **An archived client is not prefilled.** `create` refuses one (`matter.client_archived`). The field starts empty and says why.
6. **« Exclure de Claude » also follows when the client changes.** The issue carries the flag of the matter. But a matter can be
   hidden only because its *client* is excluded (FR-166). Duplicated to another client, its parties would become visible to
   Claude. So the copy is also flagged when the source's client is excluded and the new client is a different one. With the same
   client nothing is added: the client's flag still covers the copy.
7. **« Copier la convention d'honoraires » is drawn but not built.** Billing does not exist. The command accepts
   `copy_fee_agreement` and hands it to the hook; the checkbox comes with #91 / #97.

## Decisions

### Backend

1. `MatterService::duplicate(source_id, MatterDuplicate)` runs in **one** `BEGIN IMMEDIATE` transaction: read the source, create the
   matter, copy the parties if asked, run the hooks, return the `Matter`. Any error rolls everything back, and no number is lost.
2. The matter is made by `service::create_matter`, the path of `create`: generated reference, default open status, opened today
   (local date of the transaction), empty summary. Title, client and area come from the input, checked by the same rules.
3. `mcp_excluded` is in the `INSERT` and in the `create` row of `change_log`, never in a later update.
4. **Parties**: in the order of `position`, every column but `id`, `matter_id` and the audit columns. Positions are copied as they
   are, gaps included. Archived persons and companies are kept.
5. **Nothing else is copied**: reference, status, dates, summary, archive, and every table that later features add.
6. The source is only read: no write, no event, no version check. It can be archived or closed; the copy is live and open.
7. **Hook**: `MatterDuplicatedHook::on_duplicated(tx, source_id, new_id, options)`, in the const registry
   `MATTER_DUPLICATED_HOOKS`, empty today, built like `MATTER_ARCHIVED_HOOKS`. It runs after the parties, on every duplication;
   `options` holds both booleans. Database work only, since a transaction can run again.
8. `change_log`: one `create` for the matter and one per party, with the source of the caller. `entity_changed` follows for `matter`
   and `matter_party`.
9. No title, name or reference in logs, errors or `Debug`.
10. Command `matter_duplicate`, main window only. No migration.

### Screens

11. **« Dupliquer le dossier »** in the « … » menu, through `registerMatterAction`: open, closed and archived matters alike. No
    shortcut.
12. **Modal** « Dupliquer le dossier », on `QuickCreateModal`: title, client, practice area, reference preview, « Copier les
    parties » (ticked). Primary « Dupliquer ». The client field and the reference block are those of #73, reused and not copied.
13. **Title** prefilled « <intitulé> (copie) », selected. At most 200 characters: a long title is cut so that « (copie) » stays.
14. The preview follows client and area. The final reference is the one that the command returns.
15. Status, opening date and summary are not in the modal: the page that opens next has them.
16. **Success**: the modal closes, the new matter's page opens, toast « Dossier dupliqué ». If the reference is not the one that was
    previewed, the toast gives it, as in #73.
17. A refusal keeps everything typed, with the error on its field.

## Out of scope

Copying the fee agreement (#91) and its checkbox (#97), duplicating from the list or the client page, duplicating notes, files,
time, invoices or events, an MCP tool, E2E (#76).

## Tasks (after approval)

| # | Node | Title | Starts |
| --- | --- | --- | --- |
| 1 | back | `matter_duplicate`: service, party copy, hook, command, bindings, tests, docs | at once |
| 2 | ux | `design/duplicate-ux.md`, from `ux-brief.md` | at once |
| 3 | ui | Frames in Harvey.figcraft, exports, token map | after 2, **once the Matters page of #73 is validated** |
| 4 | front | Menu action, modal, messages, tests | after 1 and 3, **your validation of the frames, #73 merged and brought in** |

**Ownership**: `back` has `crates/**`, the generated `ui/src/bindings.ts`, `docs/SPEC.md`, `docs/architecture.md`. `front` has the
rest of `ui/**`. `ux` and `ui` write in `design/`.

**Parallel work**: #73 also changes `service.rs`, the bindings and `fr.json`. We bring `main` in once it is merged, before task 4,
then generate the bindings again.

## Acceptance criteria

- You have validated the frames before task 4 starts.
- `harvey-core`, on a temporary database:
  - the three kinds of party copied column by column, in order, with a gap in the positions, a deactivated role and an archived
    contact; `copy_parties: false` copies none;
  - a fresh reference that skips a taken one; `{AREA}` and `{CLIENT}` with and without their code; the new client's short code;
  - nothing of the « not copied » list, from a source that has a summary, is closed and is archived;
  - `mcp_excluded`: from the source; from its client when the client changes; not added when it does not;
  - unknown source, archived client, deactivated area;
  - a fake hook gets both ids and the options, sees the parties already copied, and its error rolls everything back;
  - a party copy that fails leaves no matter, no party, no `change_log` row and no lost number;
  - the `change_log` rows, and the source of the caller;
  - the source and its parties are unchanged.
- `harvey-app`: round trip, error keys, main window only, events.
- Vitest with mocked IPC: prefilled values, long title, archived client, deactivated area, each missing code, preview that follows
  the choices, checkbox, refusal that keeps the input, navigation, toast.
- Keyboard only, VoiceOver names, light and dark, 960 px, text at 150 %.
- Coverage ≥ 90 % on `harvey-core` and `ui`, ≥ 70 % on `harvey-app`. CI green.

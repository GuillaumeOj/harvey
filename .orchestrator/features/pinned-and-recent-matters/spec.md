# Pinned and recent matters (#74)

Spec refs: FR-08, FR-81 to FR-84, FR-120, §7.2, §10, NFR-02. It builds on #45 (dashboard), #70 (matters backend, archive hook)
and #73 (matter page, header slots), all merged. The branch starts at `3bc90c3a`, the head of `main`.

## Goal

The lawyer pins the matters they work on, and Harvey remembers the last ones they opened. One service returns both, for the
dashboard now, and for the timer (#84, #85), the menu bar (#86) and the widget (#87, #88) later.

`api-contract.md` has the types and commands. `ux-brief.md` has what `ui` draws.

## Points to approve

These differ from the issue, or settle something it leaves open.

1. **The setting `widget.reference_only` becomes `display.reference_only`.** #37 declared it under the first name, and nothing
   uses it yet. #74, #86 and #87 use the second. No screen can change it and defaults are never stored, so no data has to be
   migrated. Default on, stored in the database, as today.
2. **The dashboard card always shows titles and client names.** FR-84 covers the widget and the menu bar. The card is in the main
   window, next to lists that show every name.
3. **No `matter_quick_list` command.** The card framework takes its data from `dashboard_get`, so the card is a new section of
   it, `recent_matters`. The command would have no caller. #85 can add it in a few lines if its matter picker needs it.
4. **The card has 8 lines, not the 5 of the dashboard design.** It lists the pinned matters first, as the issue asks. With 5
   lines, five pins would hide every recent matter. From 8 pins on, that still happens. Pinned lines carry a pin icon.
5. **An opening is recorded once.** The page reads the matter again after each change, and those reads do not count. If the
   recording fails, the page opens all the same.
6. **An archived matter cannot be pinned** (`matter.archived`), its page has no pin button, and opening it records nothing.
   *Annuler* after an archive does not bring the pin back: the issue says that a restore does not re-pin.
7. **A light design step, without a second validation.** The issue adds no screen, and you already validated the card
   (`dashboard-01`, `-02`) and the place of the pin (`matters-41`). `ui` draws only what is missing: the pinned state of the button,
   and the card with pins. You see the result in the pull request. If you want to validate the frames first, say so here.

## Decisions

### Data

1. One migration, both tables `STRICT`, `matter_id` as primary key and foreign key (`ON DELETE RESTRICT`), audit columns.
   `pinned_matter.position` is `>= 0`. `recent_matter.last_used_at` is a UTC instant, with an index in descending order. No unique
   index on `position`: it would refuse a renumbering halfway.
2. **Neither table ever holds an archived matter.** The service checks it and the archive hook keeps it. The read filters
   archived matters anyway.
3. Migration number: the next free one. If another feature takes it first, we renumber at the rebase.

### Service (`MatterService`, file `matters/quick.rs`)

4. **`pin(id)`** adds the matter after the last pin. Already pinned: nothing is written.
5. **`unpin(id)`** removes it and renumbers the others `0..n`. Not pinned: nothing is written.
6. **`reorder_pins(ids)`** takes every pinned id exactly once, as `ref_reorder` does. No command: no screen needs it yet.
7. **`touch_recent(id, at)`** keeps the latest of the stored and the given instant, then deletes what is beyond the 20 most
   recent. An instant that is not later writes nothing. The same function works on an open `WriteTx`, so that #84 records the
   matter in the transaction that starts the timer.
8. **`quick_matters(limit, privacy)`**: pinned by position, then recent and not pinned, latest first. `limit` counts both. It is
   one query. With `ReferenceOnly`, title and client name are `None` in what the service returns. A closed matter stays: only
   archived ones are left out.
9. **`get(id, record_recent)`** reads the matter. When asked, it then records the opening in its own write. A failed recording is
   logged by its kind only, and the matter is returned.
10. **Archive hook**: unpins and removes from the recents, in the archiving transaction. It is the first entry of
    `MATTER_ARCHIVED_HOOKS`, so the client cascade runs it too.
11. **`change_log`**, `entity_id` = the matter:

    | What | `entity` | Action |
    | --- | --- | --- |
    | pin | `pinned_matter` | `create` |
    | unpin, archive | `pinned_matter` | `delete` |
    | each pin that changes place | `pinned_matter` | `update` |
    | opening or timer | `recent_matter` | `touch` |
    | pruned, archive | `recent_matter` | `delete` |

    Ids, positions, instants and audit columns only. None of these writes moves the `updated_at` of the matter, so an open
    page does not become stale.
    **Openings are not a change for the backups.** A backup and the local safety copies are skipped when the last `change_log` id
    is the one of the previous copy (FR-133, FR-135). That id now leaves out the `recent_matter` rows, in the two places that
    read it (`backup/runner.rs`, `harvey-backup/src/snapshot.rs`), from one shared definition. Otherwise a day of only reading
    would make new backups and push useful copies out of the 3 that are kept. What is lost: after a restore, the recents may be older
    than the last openings. Pins count as a change. *(Added on 2027-01-02, after the approval.)*
12. `Matter` gains `pinned: bool`, so the page knows its state whoever changes it.

### Dashboard section

13. `recent_matters: Option<RecentMatters>`, from `quick_matters(8, Full)`, in the same read transaction as the other sections. An
    empty list is the empty state.

### UI

14. **Pin button** in the `pin` header slot, through `registerMatterHeaderSlot`. An icon button named « Épingler » or
    « Désépingler », with the same text as tooltip. The name changes, so there is no `aria-pressed` on top. It answers at once; if
    the command fails, it goes back and a toast says so.
15. **Recording**: opening `/dossiers/$id` calls `matter_get` with `record_recent` once per opening, also when the matter is in the
    cache. Changing tab is not an opening. Every other read passes `false`.
16. **Card « Dossiers récents »**, order 90, span 1 / 2, « Voir tout » to `/dossiers`. Each line links to its matter: reference, title,
    client, and the day it was last used (« Aujourd’hui », « Hier », « 16 déc. »; nothing for a pin that was never opened). Empty:
    « Aucun dossier pour le moment. » The line keeps room for the « Démarrer » button of #85, outside the link.
17. **Refresh**: an event on `pinned_matter` also refreshes `matter`. An event on `recent_matter` refreshes the dashboard only, as
    every event does. It must not refresh `matter`.

## Out of scope

Reordering pins on screen, settings section for the privacy option and menu bar (#86), FFI (#87), widget (#88), timer and
« Démarrer » (#84, #85), E2E (#76).

## Tasks (after approval)

| # | Node | Title | Depends on |
| --- | --- | --- | --- |
| 1 | back (opus) | Tables, service, hook, commands, dashboard section, setting renamed, bindings, docs | none |
| 2 | ui | Frames of the pin button and of the card, exports, notes for `front` | none |
| 3 | front | Pin button, recording of openings, card | 1, 2 |

`ux` has no task: the behaviour is settled here, and the two places come from validated UX specs.

**Ownership**: `back` owns `crates/**`, `ui/src/bindings.ts`, `docs/SPEC.md`, `docs/architecture.md` and `docs/schema.md`. It also makes the
smallest edits that keep `ui/` compiling: the setting's name in the tests that use it, `matter_get`'s new argument, the new fields in test
data. `front` owns the rest of `ui/**`. `ui` writes in `design/` and in Harvey.figcraft.

**Parallel work**: #75 (duplicate a matter) is in progress on the same page and service. We rebase before the pull request.

## Acceptance criteria

- Migrations run on an empty and on an existing database; foreign keys and checks are tested.
- Pin and unpin twice, unpin in the middle, reorder with a missing, repeated or foreign id, pin an archived or unknown matter.
- 21 openings keep 20 recents. An earlier instant changes nothing.
- `quick_matters`: order, no duplicate of a pinned recent, limit, archived matter left out, title and client name absent with
  `ReferenceOnly`.
- Archive, alone and through the client: pin and recent gone, positions compact; a refused archive leaves both. Restore brings back
  neither.
- After a backup, opening a matter leaves the next one skipped and makes no local copy; pinning one does not.
- Every line of the `change_log` table above is tested, and a call that changes nothing writes none.
- Opening a page records once, cached or not; a refetch, a saved field and a tab change record nothing.
- The pin button and the card work with the keyboard, in light and dark, at 960 px and at 150 % text, with French labels.
- Coverage ≥ 90 % on `harvey-core`, `harvey-db` and `ui`, ≥ 70 % on `harvey-app`; CI green.

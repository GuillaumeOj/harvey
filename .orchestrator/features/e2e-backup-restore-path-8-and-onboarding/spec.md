# E2E: backup/restore path 8 and onboarding, M1 part (#68)

Spec refs: §11 E2E paths 1 and 8, §14 M1, FR-130 to FR-137, FR-150. ADR-005, `docs/testing-e2e.md`.
Companion: [`api-contract.md`](api-contract.md) (what the test build offers, and the helpers of the harness).
The integration branch starts at `54fdf29c`, the merge of #66: both dependencies (#28, #66) are in.

## Goal

Prove on the real WKWebView that a new user can set up the profile, the backup folder and the recovery key, and that a
restore gives back exactly the data of the backup without ever taking a counter back.

## What is there, and what is missing

There: the harness (one app per spec file, temp `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR`), the `e2e` job, and with
`fake-platform` an in-memory `FakeKeyStore` and a folder platform without iCloud. So "no Keychain, no iCloud" already
holds, and this feature only adds tests for it where they are missing.

Missing:

- The **folder panel** and the **save panel** are native in every macOS build, the e2e one included: a spec that clicks
  « Choisir » would wait forever.
- **No counter exists yet** (matters are #69, invoices #94), so no production code uses the high-water marks.
- The harness has no backup folder, no way to read the database, and no spec has driven the settings window yet.

## Decisions

### Test build

1. **Panels**: with the `e2e` feature, the folder and save panels answer from `HARVEY_E2E_PICK_PATH`, a folder. The
   restore's open panel and the export's keep the `HARVEY_FAKE_*` variables they already have.
2. **Test counter**: with the `e2e` feature only, one more `RestoreHook` is registered. Its counter is the `settings` row
   `e2e.counter`. The restore engine and the high-water-mark file are the production ones; only the counter is fake.
3. **Never in a release**: `40-verify.sh` check 6, which `build-macos` runs on every pull request, also refuses a binary
   that holds `HARVEY_E2E_` or `e2e.counter`. This is the build check the issue asks for, on top of the four guards of
   ADR-005.
4. No test-only IPC command: the specs need none. #110 may add some.

### Specs

5. **Three files**, because the harness gives a fresh data dir per file:
   - `specs/onboarding/onboarding-m1.e2e.ts`: welcome → profile (name, address, valid SIREN, bar) → folder → key shown →
     « J'ai conservé ma clé de secours » → done. Then Réglages › Général and › Sauvegarde show the values, and the main
     window has no banner.
   - `specs/onboarding/onboarding-m1-skip.e2e.ts`: the backup step skipped → the banner « Vos données ne sont pas
     sauvegardées. » is there, and still there on another page and after a reload. (The issue quotes an older text; this
     is the one of the design approved in #66.)
   - `specs/backup/path-8.e2e.ts`.
6. **Path 8**, in this order:
   1. skip the onboarding, choose the folder in Réglages › Sauvegarde, confirm the key, wait for the first backup;
   2. seed two persons and two companies through the UI, two clients, and the test counter at 3;
   3. « Sauvegarder maintenant », wait for the new backup in the list, take fingerprint A;
   4. create a person, delete another one and edit a company through the UI; check that the fingerprint differs from A;
   5. restore that backup with the wizard; **fingerprint = A, table by table**; a new `pre-restore-…` file is in
      `<data dir>/snapshots/`; the main window shows the restored people;
   6. set the live counter to 7, restore the same backup again: the counter is 7, not 3, the mark in
      `high-water-mark.json` is 7, and every other row still equals A;
   7. one pending test, « une facture émise après la sauvegarde garde son numéro (#99) ».
7. **Clients are created through IPC** (`client_create`, already allowed to the main window): their screens are being
   built in another feature and are not on `main`. Persons and companies go through the UI, as asked. A later issue may
   switch the clients to the UI.
8. **Fingerprint exclusions**, each for a reason: `maintenance` (a restore raises its generation by design), `sqlite_*`
   (`sqlite_sequence` keeps the `change_log` ids going up by design), virtual tables and their shadow tables.
   `change_log` **is** compared. If another table turns out to differ after a restore, that is a finding to report to
   me, not a new exclusion.
9. Waits are on what the screen shows. No `pause`, no sleep. Each spec file ends in under 3 minutes.

### Harness and CI

10. A fresh backup folder per spec file, created, kept on failure and deleted like the two others.
11. **One retry per spec file, in CI only.** The artefacts of the first attempt are kept, so that a flaky spec stays visible.
12. Only invented data, such as « Éléonore Test ». The failure artefacts hold the database, the backups and a key made
    for that run, and nothing from the Mac they ran on.
13. `bun test` covers the fingerprint helper against small databases, in the `e2e` job: a helper that always answers the
    same thing would make path 8 pass for nothing.

## How the specs get run

**No agent can open the app window**: macOS refuses the window server to our sandbox. Agents typecheck, test the helper
and the Rust code, and build the app. The specs themselves run in two places:

- **on your Mac, before the pull request**: I ask you to run one command from the integration worktree and I read the
  artefacts. Expect two or three rounds, since no spec has driven the settings window or the wizard before;
- **in the `e2e` job**, which has the last word.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | Test build: panels from `HARVEY_E2E_PICK_PATH`, test counter hook, release check | none |
| 2 | front | Harness: backup folder, retry, fingerprint helper with its tests, page objects | none |
| 3 | front | `onboarding-m1` and `onboarding-m1-skip` | 1, 2 |
| 4 | front | `path-8` (opus) | 3 |
| 5 | front, back | Fixes after the runs on your Mac, as needed | 4 |

Ownership: `back` owns `crates/**`, `scripts/release/**` and `docs/architecture.md`; `front` owns `e2e/**`, `ui/**`, the
`e2e` job in `ci.yml`, `docs/testing-e2e.md` and the ADR-005 list of what cannot be driven. In `ui/**`, only a missing
accessible name or `data-testid`.

## Acceptance criteria

- `onboarding-m1`, `onboarding-m1-skip` and `path-8` pass on your Mac and in the `e2e` job, each in under 3 minutes.
- After the restore: same counts and hashes for every compared table, a safety copy, and the counter at
  `max(current, restored)`.
- `build-macos` fails if a test hook reaches the release binary.
- No spec reads or writes the Keychain, iCloud or anything outside its temp folders.

## Tests

- **Rust**: panels (folder, default file name, variable unset = cancelled); counter hook (live higher, restored higher,
  equal = nothing written, no row, a second run changes nothing), and one restore through the real engine.
- **bun**: fingerprint (same data = same result, one changed cell, a deleted row, NULL against empty text, blobs,
  excluded tables, composite key, missing database = error).
- **E2E**: the three files above.

## Out of scope

iCloud and the second Mac (#131), calendar and numbering onboarding (#110, #76), the invoice variant (#99), contact
paths 2 and 3 (#61).

## Risks

- **First use of the settings window by the driver.** ADR-005 says that switching windows works, but no spec does it. If
  it fails, the fix is in the harness and I tell you before changing a decision.
- **A real bug may show up**, since this is the first end-to-end restore. A small one is fixed here; otherwise I ask you.
- **Other features are in progress on the same files**: « fix-e2e-tests » (harness) and « clients-and-prospects »
  (contact screens). I bring `main` in before the pull request and have the specs run again.

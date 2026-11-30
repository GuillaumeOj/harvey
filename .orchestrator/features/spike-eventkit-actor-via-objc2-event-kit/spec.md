# Spec — Spike: EventKit actor via objc2-event-kit (#25)

- Issue: GuillaumeOj/harvey#25 (parent epic #4, milestone M0)
- Spec refs: SPEC §6.6, §6.8 / ADR-001, FR-100–FR-108, §14 M0, §15 (technical)
- Feeds: #100 (harvey-calendar production crate), #103, #104, #110 (EventKit checklist), #24/#116 (entitlements)
- Time box: ≤ 3 days of agent work, plus one manual session by the user on a Mac

## 1. Goal

Prove that Harvey can drive EventKit from Rust through `objc2-event-kit` on a
dedicated actor thread owning one `EKEventStore`, and record the findings as
**ADR-002** (`docs/adr/002-eventkit-actor.md`) with a go / no-go decision.
Prototype code is throwaway but must build and pass clippy in CI.

## 2. What is delivered

| # | Deliverable | Path |
|---|---|---|
| D1 | Prototype (example binary, macOS-only, cfg-gated, no-op `main` elsewhere) | `crates/harvey-calendar/examples/eventkit_spike.rs` (+ `examples/eventkit_spike/*.rs` sub-modules if it grows) |
| D2 | Dev bundle script: builds the example, wraps it in `HarveyEventKitSpike.app` with Info.plist (bundle id `com.fusily.harvey.dev.eventkit-spike`, French usage strings), ad-hoc signs it with hardened runtime + spike entitlements, prints the `open` command to run | `crates/harvey-calendar/examples/eventkit_spike/bundle.sh`, `Info.plist`, `spike.entitlements` |
| D3 | ADR-002 with the template headings from #24 (Context, Decision, Consequences, Alternatives considered, Evidence, Open questions), the manual runbook, and the checklist items for #110 | `docs/adr/002-eventkit-actor.md` |
| D4 | Workspace wiring: exact-pinned `objc2*` / `block2` deps in `[workspace.dependencies]`, `harvey-calendar` dev-dependencies under `[target.'cfg(target_os = "macos")'.dev-dependencies]`, `Cargo.lock` updated, `unsafe_code` lint allowed for the example only | `Cargo.toml`, `crates/harvey-calendar/Cargo.toml` |

The prototype stays in `examples/` so it is outside the library, outside the
coverage gate and never shipped in a release build.

## 3. Prototype behaviour

The example is a CLI with sub-commands (run inside the dev bundle via
`open -W --stdout … --stderr … --args <cmd>`, or directly from a terminal to
observe the unbundled behaviour):

| Command | Does |
|---|---|
| `status` | Prints `authorizationStatusForEntityType:` for events and reminders. |
| `request` | `requestFullAccessToEventsWithCompletion:` then `…RemindersWithCompletion:`; prints the result and any `NSError` domain/code. |
| `sources` | Lists every calendar and reminder list: title (redacted unless `--show-titles`), colour hex (CGColor → `#RRGGBB`), source title (redacted), **source type** (local / CalDAV-iCloud / Exchange / subscribed / birthdays / mobileMe / other), `allowsContentModifications`, `immutable`, subscribed/shared heuristics. |
| `roundtrip` | Creates the dedicated spike calendar, then for **one event and one reminder**: create (title, timed and all-day variants, location, 2 alarms, notes, `URL = harvey://matter/<uuid>`), save, fetch by `calendarItemIdentifier` and by `calendarItemExternalIdentifier`, update, move to a second spike calendar, re-fetch (record whether ids changed), read back the content-hash fields, delete. Reminder extras: due date vs due date-time (`dueDateComponents`), priority, completed/`completionDate`, fetch via `predicateForRemindersInCalendars:` (async). |
| `keep` / `check-url` | Leaves one event + one reminder with a `harvey://` URL in the spike calendars and prints their ids; `check-url <ids>` later re-reads them (after `refreshSourcesIfNecessary` / `reset`, after iCloud sync) to prove URL survival. `cleanup` deletes everything the spike created. |
| `watch` | Observes `EKEventStoreChangedNotification`; logs thread name, whether it is the main thread, timestamp and raw count; forwards through a **500 ms debounce** to a channel and logs the coalesced count. |
| `bench` | Seeds ~1 000 events in the spike calendar, times list (predicate over a year) / create / fetch-by-id (p50/p95), then deletes them. |
| `all` | `status`, `request`, `sources`, `roundtrip`, `bench`, `cleanup`, and writes a redacted Markdown report to `--report <path>`. |

### Actor model (what must be proven)

- One OS thread (`harvey-eventkit`) creates and exclusively owns the
  `EKEventStore` (`Retained<EKEventStore>`, never sent across threads).
- Commands arrive over `std::sync::mpsc` (or `crossbeam-channel` if the run
  loop integration needs `select`); each carries a `tokio::sync::oneshot::Sender`
  for its reply.
- Async EventKit APIs (`requestFullAccess…`, `fetchRemindersMatchingPredicate:`)
  take a `block2::RcBlock` that moves the oneshot sender in and resolves it.
- The actor thread pumps its own run loop if notification delivery or
  completion handlers need it — the spike must find out and document which.
- The caller is a Tokio runtime standing in for the Tauri main thread: a
  heartbeat task measures the max tick delay while commands run, proving the
  caller never blocks on EventKit (target: no tick delayed > 5 ms).
- All `unsafe` stays in the example, each block with a `// SAFETY:` comment.

## 4. Data and safety rules

- Test items only in **dedicated spike calendars** (`Harvey Spike A` / `B`,
  reminder list `Harvey Spike`) created by the spike and deleted by `cleanup`.
  The local ("On My Mac") source is used when present; when iCloud is on and
  no local source exists, the iCloud source is used — this is also required to
  test URL survival through iCloud sync (item 7). The spike never edits or
  deletes an item it did not create.
- Output is redacted by default: no calendar titles, account names, emails or
  real identifiers. The ADR and committed logs contain only redacted output
  (ids replaced by `<id-1>`, …).
- Never commit personal data from the developer's Mac.

## 5. Evidence: who runs what

The agent can build, lint, run the terminal-binary case and draft everything,
but cannot click a TCC prompt, toggle System Settings › Confidentialité, look
at an iPhone, or run macOS 14. So:

1. **Agent (back)**: builds D1–D4, runs what it can on the dev Mac
   (macOS 27.0.1, unbundled run, compile-time API checks), documents crate
   versions/features, entitlement keys (Apple docs: hardened-runtime
   `com.apple.security.personal-information.calendars`; whether reminders need
   anything more), and writes the ADR with every manual result marked
   `TO VERIFY` plus a step-by-step **runbook**.
2. **User (one manual session, ~45 min)**: follows the runbook on their Mac(s):
   grant prompt, `all --report`, revoke access while `watch` runs, edit in
   Calendar.app to see notifications, `keep` → check on iPhone → `check-url`.
   Pastes the redacted report back.
3. **Agent (back)**: fills Evidence and Decision from the report; ADR status
   `Accepted` when the acceptance criteria are covered, else `Proposed` with
   the gaps listed under Open questions.

macOS versions: the brief asks for 14 and 26; the dev Mac runs 27.0.1. The ADR
records exactly which versions were tested; a version that could not be tested
is listed as an open question for #110 rather than blocking the merge.

## 6. Dependency on #17

#17 (Cargo workspace, `harvey-calendar` skeleton, pinned toolchain, lints) is
**not merged yet** (running in its own feature). This branch has no
`Cargo.toml`. Plan: the prototype task is created in `backlog` and starts once
#17 is merged into `main` and this integration branch is rebased on it. If #17
slips, fallback: the back node builds on #17's branch layout conventions in a
throwaway way only after the user agrees.

## 7. Acceptance criteria

- [ ] Prototype demonstrates: permission request (events + reminders), list sources with type and colour, create/fetch/update/move/delete an event and a reminder with a `harvey://` URL, debounced `EKEventStoreChanged`.
- [ ] All EventKit calls run on the actor thread with async replies; heartbeat shows the caller never blocks.
- [ ] `cargo build/test --workspace --locked` and `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings` pass on macOS; Linux compiles the example as a no-op (macOS code behind `cfg(target_os = "macos")`, deps target-gated).
- [ ] ADR-002 contains: decision, crate versions + features, actor design, debounce value, permission-state → Harvey-state mapping, identifier strategy, URL survival (events and reminders, with fallback if Reminders drops it), notification threading, `refreshSourcesIfNecessary`/`reset` behaviour, content-hash read-back rules (time zones, floating all-day, alarm ordering), entitlement keys, timings, manual runbook, #110 checklist items, consequences for #100/#103/#104/#116.
- [ ] `docs/adr/README.md` index updated if #24 has merged (else ADR uses the same headings and the index line is noted for #24).
- [ ] No personal data in commits.

## 8. Out of scope

Production `CalendarProvider`, fake provider, Tauri commands (#100); reconcile
(#104); privacy templates (#103); RRULE beyond noting availability (#109);
any UI. No design or frontend work: `ux`, `ui` and `front` have no task.

## 9. Planned tasks

| Task | Node | Depends on | Notes |
|---|---|---|---|
| T1 Prototype + dev bundle + workspace wiring (D1, D2, D4) | back (opus) | #17 merged | `plan_first`: actor/run-loop design approved by lead before coding |
| T2 ADR-002 draft + runbook (D3) from T1 and docs research | back | T1 | Manual results marked `TO VERIFY` |
| — Manual session by the user | user (via ask_user) | T2 | Paste redacted report |
| T3 ADR-002 final: evidence + decision | back | T2 + report | Then PR |

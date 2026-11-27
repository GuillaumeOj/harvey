# ADR-002: EventKit actor via objc2-event-kit

- Status: Proposed
- Date: 2026-11-27
- Spec refs: §6.6, §6.8 (ADR-001), FR-100–FR-108, §14 M0, §15
- Related issues: #25, #4, #24, #100, #103, #104, #109, #110, #116

## Context

Harvey writes hearings, appointments and deadlines into Calendar.app and
Reminders.app through EventKit, so iCloud syncs them to the iPhone (§6.6).
EventKit is used only by `Harvey.app` (ADR-001). The plan is to call it
from Rust through `objc2-event-kit`, on a dedicated thread that owns one
`EKEventStore`, with commands sent over a channel and replies on Tokio
oneshots.

Before #100 builds the production `harvey-calendar` provider, the spike
(#25) has to show four things:

- The bindings cover what Harvey needs.
- The actor model works without blocking the Tauri main thread.
- Permissions, identifiers, `harvey://` URLs and change notifications
  behave well enough to support reconcile (#104).
- Which entitlement keys the signed app needs (#24, #116).

The prototype is
[`crates/harvey-calendar/examples/eventkit_spike.rs`](../../crates/harvey-calendar/examples/eventkit_spike.rs),
with its modules and the dev bundle script in
[`examples/eventkit_spike/`](../../crates/harvey-calendar/examples/eventkit_spike/).
It is throwaway code and is never shipped. Everything an agent could run
without a TCC prompt was run on a development Mac. That covers the build,
the unbundled terminal binary, both run-loop modes and the failure paths.
Everything else waits for the [manual session](#manual-runbook) and is
marked **TO VERIFY**.

## Decision

**Proposed: go.** Harvey drives EventKit from Rust through `objc2-event-kit`,
on a single actor thread. This becomes Accepted once the manual session
confirms the items marked TO VERIFY.

### Crates and features

All crates are exact-pinned in `[workspace.dependencies]`, with
`default-features = false` and only the features listed below.

<!-- markdownlint-disable MD013 -->

| Crate | Version | Features |
| --- | --- | --- |
| `objc2` | =0.6.5 | `std` |
| `objc2-foundation` | =0.3.2 | `std`, `block2`, `NSArray`, `NSBundle`, `NSCalendar`, `NSDate`, `NSError`, `NSNotification`, `NSOperation`, `NSProcessInfo`, `NSString`, `NSThread`, `NSTimeZone`, `NSURL`, `NSUUID` |
| `objc2-event-kit` | =0.3.2 | `std`, `block2`, `objc2-core-graphics`, `EKAlarm`, `EKCalendar`, `EKCalendarItem`, `EKError`, `EKEvent`, `EKEventStore`, `EKObject`, `EKReminder`, `EKSource`, `EKTypes` |
| `objc2-core-foundation` | =0.3.2 | `std`, `CFDate`, `CFRunLoop` |
| `objc2-core-graphics` | =0.3.2 | `std`, `CGColor` |
| `block2` | =0.6.2 | `std` |
| `tokio` | =1.54.1 | `rt`, `time`, `sync`, `macros` (+ `test-util` in tests) |

<!-- markdownlint-enable MD013 -->

- The objc2 crates are macOS-only:
  `[target.'cfg(target_os = "macos")'.dependencies]`. In the spike they are
  dev-dependencies.
- `NSBundle`, `NSProcessInfo` and `NSThread` are diagnostics for the spike.
  #100 can drop them.
- `objc2-app-kit` (`EKCalendar.color` as `NSColor`) is not needed:
  `CGColor` is enough to get `#RRGGBB`.
- Recurrence (`EKRecurrenceRule`) is available behind the `EKRecurrenceRule`
  feature. Mapping it is #109.

### Actor design

- **One thread owns the store.** A thread named `harvey-eventkit` creates
  the `Retained<EKEventStore>`, which is neither `Send` nor `Sync`. The
  store, and every EventKit object it hands out, stays on that thread. The
  thread returns plain Rust values only.
- **Commands.** Commands travel over `std::sync::mpsc`, and each one carries
  a `tokio::sync::oneshot::Sender` for its reply. The caller only `.await`s.
  The spike sends boxed closures. #100 should send a typed `Command` enum,
  which is easier to log and has the same shape as the fake provider. The
  channel and oneshot mechanics stay the same.
- **Async EventKit calls.** This covers `requestFullAccessToEventsWithCompletion:`,
  `requestFullAccessToRemindersWithCompletion:` and
  `fetchRemindersMatchingPredicate:completion:`. The oneshot sender is moved
  into the `block2::RcBlock`, inside a `Mutex<Option<_>>`, because the block
  is `Fn` and runs on another thread. The completion handler resolves the
  reply directly, from whatever thread EventKit uses. The caller guards
  every async reply with a timeout (30 s in the spike), because EventKit can
  drop a block without calling it.
- **Multi-step operations.** An operation that mixes sync and async EventKit
  calls is split into several actor jobs. One example is a reminder round
  trip that does a predicate fetch half-way. The actor never blocks waiting
  for its own completion handler.
- **Run loop.** The default is that the actor blocks on `Receiver::recv`
  and no run loop runs (`--runloop none`). Pumping a run loop is only
  needed if the manual session shows that completion handlers or
  `EKEventStoreChangedNotification` require one. **TO VERIFY.** If it is
  needed, the pump design is the one the spike validated:
  - The actor runs `CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1 s,
    returnAfterSourceHandled: true)` and drains the channel between runs.
  - A custom version-0 `CFRunLoopSource` with a no-op `perform` is attached
    to the loop. A sender calls `CFRunLoopSourceSignal` and then
    `CFRunLoopWakeUp` after each send.
  - `CFRunLoopWakeUp` alone is not enough (see Evidence).
- **Unsafe code.** It stays in a thin FFI module (`eventkit/ffi.rs` in
  #100). Each block has a `// SAFETY:` comment. The workspace keeps
  `unsafe_code = "deny"` and allows it only where it is needed.

### Change notifications and debounce

- **Observer.** Harvey observes `EKEventStoreChangedNotification` with
  `addObserverForName:object:queue:usingBlock:` and `queue = nil`, which
  delivers on the posting thread. The block only sends a tick on a Tokio
  unbounded channel. It never touches the store.
- **Delivering thread.** TO VERIFY: which thread delivers the notification,
  and whether this works with `--runloop none`.
- **Debounce.** A trailing debounce of **500 ms**: each tick restarts the
  window, and one coalesced event is forwarded when the window ends.
  #100 proposed 1 s. The spike keeps 500 ms until the count of
  notifications per edit is known. **TO VERIFY.**
- **Max-wait cap.** Add a cap of 5 s in #100, so that a continuous stream of
  ticks still flushes.
- **Reconcile.** On each coalesced event, #104 treats every cached EventKit
  object as stale and re-fetches by id. This follows Apple's guidance on
  `EKEventStoreChangedNotification`.
- **Refresh and reset.** `refreshSourcesIfNecessary` is cheap, and is called
  before a reconcile pass. `reset` drops every cached object, and is used
  only after an access change, if needed. **TO VERIFY:** whether a store
  created before a (re-)grant sees the calendars without `reset`. The
  `watch` poll compares the actor's store with a fresh store.

### Permission states

`EKEventStore.authorizationStatusForEntityType:` is checked before every
command batch and after every `EKEventStoreChangedNotification`. Each value
maps to #100's `AccessStatus`:

<!-- markdownlint-disable MD013 -->

| `EKAuthorizationStatus` | `AccessStatus` | Harvey behaviour |
| --- | --- | --- |
| `notDetermined` (0) | `NotDetermined` | Onboarding or settings offer "Autoriser l'accès"; `request_access` shows the prompt. |
| `restricted` (1) | `Restricted` | MDM or parental control: explain; no request, no Settings link. |
| `denied` (2) | `Denied` | Banner with a deep link to System Settings › Confidentialité et sécurité › Calendriers (or Rappels). |
| `fullAccess` (3) | `FullAccess` | Calendar features on. |
| `writeOnly` (4) | `WriteOnly` | Treated as unavailable for sync: Harvey must read back to reconcile. Banner asks for full access. |
| other | `Denied` | Log the raw value. |

<!-- markdownlint-enable MD013 -->

The two entity types are independent. Harvey can have events without
reminders, or the other way round.

**Revoked while running.** This is the expected behaviour, and all of it is
TO VERIFY:

- A notification is posted.
- `calendarsForEntityType:` returns an empty list.
- Saves fail with `EKErrorDomain` code 29 (`EKErrorEventStoreNotAuthorized`),
  or with a missing calendar.
- Nothing crashes.

`harvey-calendar` maps that state to `CalendarError::AccessDenied`, and
never treats an empty list as "the user deleted everything".

### Identifier strategy

- **What to store.** For each item, Harvey stores `calendarItemIdentifier`
  (`item_id`) and `calendarItemExternalIdentifier` (`external_id`, which may
  be nil until the server assigns one).
- **Lookup.** Look up by `calendarItemWithIdentifier:` first. If nothing is
  found, fall back to `calendarItemsWithExternalIdentifier:`, which may
  return several items. Keep the one whose URL is the item's `harvey://`
  URL. After each lookup, write back the current ids.
- **When ids change.** TO VERIFY: whether either id changes after a move
  between calendars, or after an iCloud sync. The spike's `roundtrip`
  records whether ids change on a move, and `check-url` re-reads the kept
  ids after a sync.
- **Do not use the other ids.** `eventIdentifier` and `UUID` are not part of
  the strategy.

### `harvey://` URL

- **Every item gets a URL.** Each event and reminder gets
  `URL = harvey://matter/{uuid}` (or `harvey://client/{uuid}`). This URL is
  how Harvey recognises its own items (FR-106).
- **Events:** TO VERIFY that the URL survives iCloud sync and shows on the
  iPhone. That is expected for CalDAV sources.
- **Reminders:** TO VERIFY. Reminders.app may not show `URL`, and the
  iCloud (CloudKit) Reminders backend may drop it.
- **Fallback if Reminders drops it.** The proposal: write a marker as the
  last line of the notes, `harvey: harvey://matter/{uuid}`, and identify an
  item by the URL or, failing that, by the marker. `content_hash` hashes
  the notes without the marker line, so adding the marker does not count as
  a user edit.

### Content-hash read-back rules (for #100 `hash.rs`)

The hashed fields are title, start, end, all-day, location, notes, alarms
and calendar id (§6.6). The same canonical form is computed from what
Harvey sent and from what EventKit returns.

- **Timed events.** `startDate` and `endDate` as UTC instants, truncated to
  whole seconds, in ISO-8601 with `Z`. The event's `timeZone` is not hashed;
  the spike only records it.
- **All-day events.**
  - Hash local dates (`YYYY-MM-DD`), never instants.
  - Read the dates in the event's `timeZone`, or in the current calendar
    when it is nil (a floating event).
  - Harvey's end date is inclusive (#100). EventKit is expected to return
    the last day at 23:59:59 local. On DST days, the check uses the span
    modulo one hour, not one day. Exclusive end = `endDate + 1 s`.
  - TO VERIFY: the raw `endDate`, and whether `timeZone` is nil for
    all-day events. The spike records both.
  - When creating an all-day event, set the end with
    `NSCalendar dateByAddingUnit:Day`, never `+ 86400 s`.
- **Alarms.** Hash the relative offsets in seconds, sorted ascending.
  Absolute-date alarms are hashed as UTC instants after the offsets. Do not
  rely on the order EventKit returns (TO VERIFY: the spike prints it).
- **Notes.**
  - Normalise `\r\n` to `\n`.
  - Trim trailing whitespace on each line and at the end.
  - Drop the `harvey:` marker line, if the fallback is used.
- **Location.** The plain `location` string, trimmed. Structured locations
  are not used.
- **Calendar id.** `EKCalendar.calendarIdentifier`.
- **Reminders.** Hash `dueDateComponents`.
  - Date only (`hour` undefined) hashes as `YYYY-MM-DD`.
  - A date-time hashes as a UTC instant, using the components' `timeZone`,
    or the current zone when it is nil.
  - Also hash the priority, mapped to `none` / `high` / `medium` / `low`
    (EventKit 0 / 1–4 / 5 / 6–9).
  - Also hash `completionDate`, as a UTC instant.
  - TO VERIFY: what `timeZone` reads back as for a date-only due date.

### Entitlement keys (for #24 and #116)

- **Calendars.** `Harvey.app` needs
  `com.apple.security.personal-information.calendars` (hardened runtime,
  resource access: Calendars; Apple's documentation for
  [`com.apple.security.personal-information.calendars`](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.personal-information.calendars)).
- **Usage strings.** `NSCalendarsFullAccessUsageDescription` and
  `NSRemindersFullAccessUsageDescription`, in French, as in #100. Add
  `NSCalendarsUsageDescription` and `NSRemindersUsageDescription` with the
  same text; they are harmless on macOS 14+.
- **Reminders.** Apple's list of hardened-runtime resource-access
  entitlements has no separate key for Reminders
  ([Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime)).
  The spike bundle is signed with the calendars key only. If `request`
  grants reminders and the reminder round trip works, that proves the
  calendars key covers Reminders. **TO VERIFY.**
- **Signing identity.** TCC keys the grant on the code-signing identity.
  The spike's ad-hoc signature changes with every rebuild, so a rebuilt
  bundle may prompt again. Release (Developer ID) and dev builds keep a
  stable identity (#116).

### Timings

Bench numbers on about 1 000 events are TO VERIFY: list (1-year predicate),
create (save + commit), fetch by id, p50/p95.

Observed without access:

- A whole `status` run (process start, store creation, status check)
  takes about 10 ms. The first run after a build took 0.39 s.
- The 7-day predicate fetch in each `watch` poll takes 0.7–11 ms, the first
  one being the slowest. With no access it returns nothing, so this is a
  floor, not a real figure.

### Non-blocking criterion

The spike's caller heartbeat proves that the Tokio thread never blocks on
EventKit. The original target was "no tick later than 5 ms", but a strict
max fails on OS scheduling jitter that has nothing to do with EventKit.
The proposed criterion for the spike, and for a #100 test, is:

- **p99 of the 1 ms heartbeat delay ≤ 5 ms**, and
- **no over-target tick aligned with an actor call**: each outlier is
  timestamped and compared with the actor command times.

## Consequences (positive / negative / follow-ups)

### Positive

- Everything stays in Rust: no Swift bridge for EventKit. A `cargo build`
  is enough, and the code is testable with the fake provider on Linux.
- The store never crosses threads, so the threading rules are simple and
  the compiler enforces them, because `EKEventStore` is not `Send`.
- The caller never blocks: Tauri commands `.await` a oneshot.
- The pure parts are testable on Linux CI with a paused clock: mappings,
  hash rules, debounce and redaction. The spike already has 20 unit tests.

### Negative

- Every EventKit call is `unsafe` through objc2, so a thin FFI layer with
  `// SAFETY:` comments has to be maintained.
- The objc2 bindings are generated code and change shape between minor
  releases. Pins are exact, and upgrades need care.
- The open questions below need a person with a Mac, an iCloud account and
  an iPhone. They cannot run in CI.
- If Reminders drops the URL, Harvey needs the notes-marker fallback, which
  is visible to the user.

### Follow-ups

- **#100:**
  - Reuse the actor skeleton (`actor.rs`), with a typed `Command` enum.
  - Reuse the pure mappings (`mapping.rs`) and the debounce, with a 5 s
    max-wait cap.
  - Apply the lookup fallback and the hash rules above.
  - Check status before each batch and after each change notification.
  - Map `EKErrorDomain` code 29 to `AccessDenied`.
  - Implement the run-loop mode the manual session confirms.
  - Make the heartbeat test the non-blocking criterion.
- **#103:** titles sent to EventKit follow the privacy templates. Never
  log titles, notes or locations: the spike redacts titles by default, and
  prints only `harvey://` URLs.
- **#104:**
  - Reconcile on each debounced notification.
  - Call `refreshSourcesIfNecessary` first.
  - Re-fetch by id with the external-id fallback.
  - Compare content hashes.
  - Treat an empty calendar list under a non-`FullAccess` status as
    "access lost", not as deletions.
- **#116:**
  - The app entitlement file keeps
    `com.apple.security.personal-information.calendars`, plus a reminders
    key only if the manual session shows one is needed.
  - Put the four usage strings in Info.plist.
  - Sign with the hardened runtime and a stable signing identity, so TCC
    grants survive updates.
- **#24 / ADR-001:** the open question on EventKit entitlement keys is
  answered here once the manual session is done.

### Checklist items for #110 (EventKit manual checks)

1. A fresh install shows both prompts in French with the #100 wording,
   attributed to Harvey.
2. Denying events but allowing reminders (and the reverse) gives the right
   banner for each.
3. Revoking access in System Settings while Harvey runs gives a banner, no
   crash, and no deletions in Harvey.
4. Re-granting access recovers without restarting Harvey, or the needed
   restart is documented.
5. An event created by Harvey appears on the iPhone with its title, time,
   alarms and URL.
6. A reminder created by Harvey appears on the iPhone with its due date,
   priority and URL (or the notes marker).
7. Editing the event on the iPhone or in Calendar.app is detected by
   reconcile within the debounce window plus the sync delay.
8. Moving the event to another calendar in Calendar.app is still found (id
   fallback).
9. Deleting the event in Calendar.app is detected as a remote deletion.
10. An all-day event on a DST-change day (last Sunday of March or October,
    Europe/Paris) keeps the same dates on the Mac and the iPhone.
11. A subscribed or read-only calendar is not offered as a target, and
    shows a warning (FR-100).
12. Run on macOS 14 and on the current macOS release.

## Alternatives considered

- **EventKit in Swift through `harvey-swift-bridge`.** Rejected for now. It
  would need a Swift build step and an FFI boundary for every DTO, and the
  objc2 bindings cover every API the spike needed. This option comes back
  only if the manual session finds an API objc2 cannot call.
- **EventKit on the main thread** (the Tauri or AppKit main run loop).
  Rejected: EventKit calls, for example a predicate fetch over a year, would
  block the UI, and the main thread is not ours to block in Tauri.
- **A new `EKEventStore` per call** (`spawn_blocking`). Rejected: change
  notifications need a long-lived observer, and objects cannot cross
  stores (EventKit raises an exception when an object fetched from another
  store is saved). The cost of creating a store was not measured; it is not
  the reason for the rejection.
- **A pump-mode run loop woken by `CFRunLoopWakeUp` only.** Rejected: the
  run loop wakes, finds no source to handle, and sleeps until the timeout.
  Each command then waited about 1 s.
- **`crossbeam-channel` with `select!`.** Not needed: `std::sync::mpsc`
  plus the signalled run-loop source covers both modes.

## Evidence (spike results, measurements, links to prototype code)

### Environment

- Prototype:
  [`examples/eventkit_spike.rs`](../../crates/harvey-calendar/examples/eventkit_spike.rs),
  [actor](../../crates/harvey-calendar/examples/eventkit_spike/actor.rs),
  [EventKit glue](../../crates/harvey-calendar/examples/eventkit_spike/ek.rs),
  [README](../../crates/harvey-calendar/examples/eventkit_spike/README.md).
- Dev bundle: `bundle.sh` builds `HarveyEventKitSpike.app`. It has bundle
  id `com.fusily.harvey.dev.eventkit-spike`, the French usage strings, an
  ad-hoc signature with the hardened runtime (`flags=0x10002(adhoc,runtime)`),
  and the calendars entitlement. `codesign --verify --strict` passes.
- Checks: `cargo build --workspace --locked --all-targets`,
  `cargo test --workspace --locked` (20 spike unit tests), clippy with
  `-D warnings` and `scripts/fmt.sh --check` all pass on macOS 27.0.1,
  toolchain 1.100.0.
- Linux was checked with `cargo tree` only (see Open questions).

### Agent runs: macOS 27.0.1, unbundled terminal binary, no access

<!-- markdownlint-disable MD013 -->

| Command | `--runloop none` | `--runloop pump` |
| --- | --- | --- |
| `status` | events and reminders `notDetermined`; jobs run on `harvey-eventkit`, `main=false` | same |
| `request --no-prompt` | both skipped (would prompt) | same |
| `sources` | 0 sources, 0 calendars, 0 lists; exit 0; no prompt, no abort, nothing on stderr | same |
| `watch --secs 6/8` | every poll: `notDetermined`, 0/0 calendars on the actor store and on a fresh store, 0 events; no notification | same |
| `roundtrip`, `keep`, `bench` | clean "no writable source" error, exit 1, no write | same |
| `check-url` | "no ids and no state file", exit 1 | same |
| `cleanup` | "nothing to remove", exit 0 | same |

<!-- markdownlint-enable MD013 -->

### Findings from the agent runs

- **Terminal binary without access.** Reading calendars while access was
  never requested does not prompt and does not crash. It sees nothing.
  - `status` returns `notDetermined` for the terminal binary.
  - The TCC log could not be read from the agent's sandbox (`log show`
    refuses to run there).
  - TO VERIFY: which app the prompt names when an unbundled binary calls
    `request` (expected: the terminal app).
- **Running the bundle binary directly.** Running
  `HarveyEventKitSpike.app/Contents/MacOS/HarveyEventKitSpike` from a shell
  finds the main bundle (the report header says "bundled"), but the
  terminal stays the responsible process for TCC. Only `open` (Launch
  Services) makes the `.app` the responsible process. `open` was blocked in
  the agent's sandbox.
- **Pump-mode wake-up.** With only `CFRunLoopWakeUp`, a `status` command
  took about 1.4 s. With the signalled `CFRunLoopSource`, it takes about
  10 ms.
- **Dispatch queue label.** `dispatch_queue_get_label(NULL)` on the actor
  thread reports `com.apple.root.default-qos.overcommit` (the default root
  queue). The label is only meaningful in EventKit's own blocks.

### Heartbeat (1 ms ticks on the caller, unbundled `watch`)

<!-- markdownlint-disable MD013 -->

| Build | Mode | Ticks | p50 | p99 | Max | Over 5 ms | Outliers at |
| --- | --- | --- | --- | --- | --- | --- | --- |
| release | none | 3 206 | 1.51 ms | 1.66 ms | 8.9 ms | 1 | +3.865 s |
| release | pump | 3 191 | 1.51 ms | 2.88 ms | 12.2 ms | 7 | +0.065, +0.803, +2.384, +4.847, +6.573 s, … |
| debug | none | 2 392 | 1.51 ms | 2.65 ms | 9.2 ms | — | — |
| debug | pump | 2 401 | 1.51 ms | 2.06 ms | 15.1 ms | — | — |

<!-- markdownlint-enable MD013 -->

- **p50 of about 1.5 ms.** This is Tokio's 1 ms timer granularity, not
  blocking.
- **No outlier lines up with an actor call.** The polls ran at +0, +2, +4,
  +6 and +8 s. That points to OS scheduling jitter on the caller thread,
  which is why the criterion above uses p99 instead of a strict max.
- **Scope.** The debug runs predate outlier timestamps, so they have no
  "over 5 ms" count.

### Manual session results

TO VERIFY: paste the redacted reports from the runbook here. They cover
macOS versions, bundled runs, prompts, the full run, revocation,
notifications, URL survival and timings.

## Open questions

- Do completion handlers and `EKEventStoreChangedNotification` work with
  `--runloop none`, and on which thread are they delivered? → manual
  session (#25), then #100.
- How many notifications does one edit produce, and is 500 ms the right
  debounce? → manual session (#25).
- What happens on revocation while running, and is a fresh store or `reset`
  needed after a re-grant? → manual session (#25).
- Do the ids change after a move or after an iCloud sync? → manual session
  (#25).
- Does the `harvey://` URL survive on events and on reminders, on the
  iPhone and after `refreshSourcesIfNecessary` / `reset`? → manual session
  (#25). If Reminders drops it, use the notes marker in #100.
- Does the calendars entitlement cover Reminders under the hardened
  runtime? → manual session (#25), then #24 / #116.
- What are the bench timings on about 1 000 events? → manual session (#25).
- Does it behave the same on macOS 14 and macOS 26? The dev Mac runs
  27.0.1. A version that cannot be tested stays open for #110.
- Does the example build on Linux? This was checked with `cargo tree`
  only: on Linux, `harvey-calendar` depends on `harvey-db` and `tokio` only,
  and all objc2 code is `cfg(target_os = "macos")`. The agent sandbox could
  not install the Linux target. The `test-rust` job on Ubuntu CI is the
  real check. → #25 PR CI.

## Manual runbook

<!-- markdownlint-disable MD013 -->

About 45 minutes on a Mac signed in to iCloud, with an iPhone on the same
account. Run every command from the repository root, in Terminal. Do not
rebuild the bundle between steps: an ad-hoc signature changes with every
build, and TCC may forget the grant.

The spike only writes to its own calendars, `Harvey Spike A` and
`Harvey Spike B`, and its own reminder lists, `Harvey Spike` and
`Harvey Spike B`. `cleanup` deletes exactly those. Reports are redacted:
ids become `<id-N>` and titles become `<title-N>`.

1. **Build the bundle** (about 2 min).

   ```sh
   crates/harvey-calendar/examples/eventkit_spike/bundle.sh --release
   OUT="$(pwd)/target/spike"
   APP="$OUT/HarveyEventKitSpike.app"
   ```

   The script prints the `open` command used below. `--report` paths must
   be absolute, because the app runs with `/` as its working directory.

2. **Record the versions.** Run `sw_vers -productVersion` and write it down.
   Note whether a macOS 14 or 26 Mac is also available: if it is, repeat
   steps 3–5 there later.

3. **Status before any grant** (1 min).

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args status --report "$OUT/01-status.md"
   cat "$OUT/out.log" "$OUT/err.log"
   ```

   Expected result: `notDetermined` for both. If it says `fullAccess`, an
   earlier grant exists. To start clean, run
   `tccutil reset Calendar com.fusily.harvey.dev.eventkit-spike` and
   `tccutil reset Reminders com.fusily.harvey.dev.eventkit-spike`.

4. **Full run, with both prompts** (5 min).

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args all --report "$OUT/02-all.md"
   ```

   Two prompts appear, one for Calendars and one for Reminders. Click
   **Autoriser** on both. Note:
   - the exact app name shown;
   - whether the French text matches #100;
   - whether each prompt names "HarveyEventKitSpike" or Terminal.

   `all` runs status, request, sources, roundtrip, bench and cleanup. When
   there is no local source, the bench is skipped unless you add `--yes`:
   1 000 events would sync to iCloud and the iPhone (they are deleted at
   the end). Then run `cat "$OUT/out.log" "$OUT/err.log"`.

5. **Same requests in pump mode** (1 min). These calls no longer prompt,
   but they show the completion thread in that mode.

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args request --runloop pump --report "$OUT/03-request-pump.md"
   ```

6. **List sources** (1 min). Find the index of the source whose type is
   `caldav-icloud`. It is printed as `source[N]: type=caldav-icloud …`.

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args sources --report "$OUT/04-sources.md"
   grep '^source\[' "$OUT/out.log"
   ```

7. **Keep items in iCloud** (2 min). Replace `N` with the iCloud index from
   step 6.

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args keep --source N --report "$OUT/05-keep.md"
   ```

   This creates "Spike URL survival" in `Harvey Spike A` (tomorrow,
   30 min) and a reminder in `Harvey Spike`.

8. **Watch notifications, run-loop mode `none`** (5 min).

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args watch --secs 120 --report "$OUT/06-watch-none.md"
   ```

   While it runs:
   - At about 20 s, rename the "Spike URL survival" event in Calendar.app
     once.
   - At about 50 s, move it by one hour.
   - At about 80 s, edit the reminder in Reminders.app (for example, flag
     it).

   Write down roughly when you made each edit. Wait for `open` to return.

9. **Watch notifications, run-loop mode `pump`** (5 min). Same edits as in
   step 8.

   ```sh
   open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args watch --secs 120 --runloop pump --report "$OUT/07-watch-pump.md"
   ```

10. **Revoke and re-grant while watching** (5 min).

    ```sh
    open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args watch --secs 150 --report "$OUT/08-watch-revoke.md"
    ```

    While it runs:
    - At about 20 s, open Réglages Système › Confidentialité et sécurité ›
      Calendriers and switch off "HarveyEventKitSpike".
    - At about 50 s, do the same under Rappels.
    - At about 80 s, switch Calendriers back on.
    - At about 110 s, switch Rappels back on.

    The 2 s polls show the status, the calendar counts on the actor's store
    and on a fresh store, and any error. Note whether the app kept running.

11. **Check on the iPhone** (5 min). Wait until the iPhone has synced:
    open Calendar and Reminders there, and pull to refresh.
    - Find "Spike URL survival" (tomorrow) in `Harvey Spike A`. Open it and
      note whether a URL field shows `harvey://matter/…`.
    - Find the reminder in the `Harvey Spike` list. Note whether a URL
      shows.

    Note what you see. Do not send screenshots.

12. **Check the URLs from the Mac** (2 min). This step needs the state file
    written by `keep` (its path is printed by `keep`).

    ```sh
    open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args check-url --report "$OUT/09-check-url.md"
    ```

    It re-reads the kept items three times: initially, after
    `refreshSourcesIfNecessary`, and after `reset`. Each time it reads by
    id and scans the spike calendars for `harvey://` URLs.

13. **Bench in iCloud** (optional, 5 min). Run this only if the bench in
    step 4 was skipped and you accept that 1 000 events sync to the iPhone
    for a few minutes.

    ```sh
    open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args bench --source N --yes --report "$OUT/10-bench.md"
    ```

14. **Clean up** (1 min).

    ```sh
    open -W --stdout "$OUT/out.log" --stderr "$OUT/err.log" "$APP" --args cleanup --report "$OUT/11-cleanup.md"
    ```

    Check that the `Harvey Spike*` calendars and lists are gone on the Mac
    and on the iPhone.

15. **Terminal binary** (optional, 2 min). This step shows what an
    unbundled binary gets.

    ```sh
    cargo run --locked --release -p harvey-calendar --example eventkit_spike -- request
    ```

    Note which app the prompt names, then click **Refuser**. To undo, run
    `tccutil reset Calendar` and `tccutil reset Reminders` for your terminal
    app's bundle id, for example `com.apple.Terminal`.

16. **TCC log** (optional, 1 min). Run
    `/usr/bin/log show --last 60m --predicate 'subsystem == "com.apple.TCC"' | grep -c HarveyEventKitSpike`
    and note only the count.

<!-- markdownlint-enable MD013 -->

### What to paste back

Before pasting, read each file and make sure it contains nothing personal:
no real calendar names, account names or emails. They should already be
redacted. Then paste:

1. The macOS version (step 2), and whether macOS 14 or 26 was also tested.
2. The contents of `target/spike/01-status.md` to `target/spike/11-cleanup.md`
   (whichever exist).
3. Short answers:
   - Step 4: the app name and text shown in each prompt, in French or not.
   - Steps 8–9: the approximate time of each edit.
   - Step 10: whether the app kept running, and anything shown in a dialog.
   - Step 11: whether the URL shows on the iPhone, for the event and for
     the reminder.
   - Step 14: whether the spike calendars disappeared on the iPhone.
   - Step 15: the app named in the prompt, if you ran it.
   - Step 16: the count, if you ran it.

Do not paste the `keep` state file (`harvey-eventkit-spike-keep.txt`, raw
ids), any `out.log` produced with `--show-titles`, or any screenshot of
real data.

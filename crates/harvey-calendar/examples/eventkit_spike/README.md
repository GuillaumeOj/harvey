# EventKit actor spike (#25)

Throwaway prototype for ADR-002: drive EventKit from Rust through
`objc2-event-kit` on one dedicated thread that owns the `EKEventStore`. It
lives in `examples/`, so it is outside the library, outside the coverage gate,
and never shipped. Production code is #100.

- Entry point: `../eventkit_spike.rs`. Modules are in this folder.
- Builds everywhere. On non-macOS targets `main` is a no-op. The pure modules
  (`cli`, `debounce`, `heartbeat`, `mapping`, `redact`, `report`) are
  unit-tested on every platform by `cargo test --workspace` (`[[example]]
  test = true`).
- All `unsafe` is in this example (`#![allow(unsafe_code)]` on the example
  only; the workspace keeps `deny`). Every block has a `// SAFETY:` comment.

## Crates and features

The versions are exact-pinned in the workspace `Cargo.toml`. They are
macOS-only dev-dependencies of `harvey-calendar`, except `tokio`.

<!-- markdownlint-disable MD013 -->

| Crate | Version | Features | Why |
| --- | --- | --- | --- |
| `objc2` | =0.6.5 | `std` | `Retained`, `AnyThread::alloc`, `Bool`, `ProtocolObject` |
| `objc2-foundation` | =0.3.2 | `std`, `block2`, `NSArray`, `NSBundle`, `NSCalendar`, `NSDate`, `NSError`, `NSNotification`, `NSOperation`, `NSProcessInfo`, `NSString`, `NSThread`, `NSTimeZone`, `NSURL`, `NSUUID` | dates and date components, URLs, UUIDs, notification centre (`NSOperation` is needed for the `queue:` parameter), thread and bundle introspection, OS version |
| `objc2-event-kit` | =0.3.2 | `std`, `block2`, `objc2-core-graphics`, `EKAlarm`, `EKCalendar`, `EKCalendarItem`, `EKError`, `EKEvent`, `EKEventStore`, `EKObject`, `EKReminder`, `EKSource`, `EKTypes` | store, items, calendars, sources, completion-handler methods (`block2`), `EKCalendar.CGColor` (`objc2-core-graphics`) |
| `objc2-core-foundation` | =0.3.2 | `std`, `CFDate`, `CFRunLoop` | `--runloop pump`: `CFRunLoopRunInMode`, a custom `CFRunLoopSource`, `CFRunLoopWakeUp` |
| `objc2-core-graphics` | =0.3.2 | `std`, `CGColor` | calendar colour → `#RRGGBB` |
| `block2` | =0.6.2 | `std` | `RcBlock` for completion handlers and the notification observer |
| `tokio` | =1.54.1 | `rt`, `time`, `sync`, `macros`, `test-util` | caller runtime, oneshot replies, debounce, heartbeat, paused-clock tests (not target-gated) |

<!-- markdownlint-enable MD013 -->

`objc2-app-kit` (`EKCalendar.color` as `NSColor`) is deliberately not
enabled; `CGColor` is enough.

## Actor design

See the module docs in `actor.rs`. In short:

- One `harvey-eventkit` thread creates and owns the `Retained<EKEventStore>`.
  Every EventKit object stays on that thread. Jobs return plain Rust values.
- Commands are boxed closures on a `std::sync::mpsc` channel. Each command
  carries a `tokio::sync::oneshot::Sender` for its reply.
- Async APIs: the oneshot sender is moved into the `block2::RcBlock`, so the
  completion handler resolves the reply from whatever thread EventKit uses.
  A 30 s timeout guards a block that never fires (5 min for an access
  request, which waits for a person to answer the TCC prompt).
- `EKEventStoreChangedNotification`: an observer with `queue = nil`, which
  delivers on the posting thread. Raw ticks go to a Tokio channel, then to a
  500 ms trailing debounce (`debounce.rs`), then to a channel of coalesced
  bursts.
- Caller: a Tokio current-thread runtime stands in for the Tauri main thread.
  A heartbeat task (`heartbeat.rs`) ticks every 1 ms and records how late
  each tick is (target: p99 within 5 ms, as in ADR-002). It also records
  when the outliers happen, so they can be lined up with commands.

### Run-loop modes (`--runloop`)

- `none` (default): the actor blocks on `Receiver::recv`. No run loop runs.
- `pump`: the actor runs `CFRunLoopRunInMode(default, 1 s,
  returnAfterSourceHandled)` and drains the channel between runs. Senders
  signal a custom version-0 `CFRunLoopSource` and call `CFRunLoopWakeUp`.
  **Finding:** `CFRunLoopWakeUp` alone does not make `CFRunLoopRunInMode`
  return, so each command waited for the full 1 s timeout (`status` took
  ~1.4 s). With the signalled source, commands return at once.

Which mode completion handlers and change notifications need is answered by
the manual session (`request`, `watch` with access granted). See ADR-002.

## Safety rules

- The spike creates only `Harvey Spike A` and `Harvey Spike B` (calendars),
  and `Harvey Spike` and `Harvey Spike B` (reminder lists; B is the target of
  the reminder move). `cleanup` deletes calendars with exactly these titles,
  nothing else. Items are only created in, and deleted from, these calendars.
- Source choice: `--source <index>` (index from `sources`), else the local
  source, else the CalDAV source titled `iCloud`. If none is found, the
  command exits with an error. A spike calendar that already exists in
  another source is never reused (the command fails and asks for `cleanup`
  or the matching `--source`), so `bench` cannot land in iCloud without
  `--yes`.
- `bench` on a non-local source requires `--yes`: N events would sync to
  iCloud and the iPhone. A guard deletes the seeded events even when a step
  fails.
- Output: ids are always `<id-N>`, and titles are `<title-N>` unless
  `--show-titles` is given (terminal only). Reports are always redacted.
  Their header holds only the macOS version, bundled or not, the run-loop
  mode, the command and the crate versions.
- `keep` writes the raw ids to `$TMPDIR/harvey-eventkit-spike-keep.txt` for
  `check-url`. That file is local only: never paste or commit it.

## Build and run

```sh
# terminal binary (unbundled: TCC attributes access to the terminal app)
cargo run --locked -p harvey-calendar --example eventkit_spike -- status

# dev bundle: HarveyEventKitSpike.app, ad-hoc signed, hardened runtime
crates/harvey-calendar/examples/eventkit_spike/bundle.sh [--release]
# then run the `open -W --stdout … --stderr … --args <cmd>` line it prints
```

- `Info.plist`: bundle id `com.fusily.harvey.dev.eventkit-spike`, and the
  French `NSCalendarsFullAccessUsageDescription` /
  `NSRemindersFullAccessUsageDescription` from #100. The pre-14 keys carry
  the same text.
- `spike.entitlements`: `com.apple.security.personal-information.calendars`.
  Apple documents no separate hardened-runtime key for Reminders; whether this
  key covers Reminders is TO VERIFY in the manual session.
- Only a launch through `open` (Launch Services) makes the `.app` the
  responsible process for TCC. Running
  `HarveyEventKitSpike.app/Contents/MacOS/HarveyEventKitSpike` from a shell
  makes the report header say `bundled` (the main bundle is found), but the
  terminal stays the responsible process.

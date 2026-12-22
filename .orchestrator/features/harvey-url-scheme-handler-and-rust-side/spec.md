# harvey:// URL scheme handler and Rust-side link opener (#48)

Issue: GuillaumeOj/harvey#48 (epic #6). Spec refs: §6.10 (links, `harvey://`), §6.6, §9.3, §13 step 2, NFR-02, FR-08.
Depends on #40 (merged). Unblocks the real link clicks of #50 / #51, which call an `openLink` stub today.

## Goal

A `harvey://{entity}/{uuid}` link, clicked in Calendar.app or in a note, brings Harvey to the front on the right page
and can do nothing else. Any other link opens in the default macOS app, through one Rust command with a scheme
allowlist. The webview itself never leaves the app.

## What already exists

| Piece | State |
| --- | --- |
| `harvey_core::links`: `ALLOWED_LINK_SCHEMES`, `is_allowed_href` (#49) | Kept as the only allowlist. It gains a variant that says why a link is refused. |
| Webview lock: `guarded_window` (`on_navigation`, `on_new_window` → `Deny`), both windows (#19, #42) | Done. This feature adds tests that keep it so. |
| `CFBundleURLTypes`, written by `scripts/release/30-assemble.sh`, checked by `40-verify.sh` | Done: `harvey` for release, `harvey-dev` for dev. This feature adds a test that ties the Rust constants to the script. |
| `openLink(url)` stub, called by the editor and mentions (#50, #51) | Body replaced, signature unchanged. |
| Routes `/personnes/$id`, `/societes/$id`, `/clients/$id`, `/dossiers/$id` (#40) | Placeholders until #58, #59, #73. |

## Decisions

1. **No plugin.** Tauri already delivers `application:openURLs:` as `RunEvent::Opened { urls }` on macOS. We use it
   directly, so there is no `tauri-plugin-deep-link` and no new capability.
2. **Dev builds use the scheme `harvey-dev`** (already so in the release scripts), so they never capture production
   links. The handler takes the scheme of its own build channel only. A dev build turns an exact `harvey-dev://`
   prefix into `harvey://` before parsing; a release build refuses `harvey-dev://`. The parser knows only `harvey`,
   and links stored in documents are always `harvey://`, in dev too. `bun run dev` has no bundle, so macOS cannot send
   it links: test with a dev bundle.
3. **Parser** `harvey_core::harvey_url::HarveyUrl::parse`: hand-written, no regex. It accepts exactly
   `harvey://{person|company|client|matter}/{uuid v7}`, at most 64 bytes. It reuses the strict `Id` parser.
   `UrlRejected` is a closed enum of reasons and never holds the input.
4. **macOS normalises URLs before we see them** (`NSURL`, then `url::Url` in tao): `HARVEY://…` arrives as `harvey://…`.
   So "uppercase scheme" is refused by the parser and by `link_open`, but a link the OS delivers may already have been
   lower-cased. This is harmless: what we parse is what we use. URLs that tao cannot parse are dropped before Harvey.
5. **One pending slot, pulled by the UI.** A valid URL is stored in Rust (`Navigator`, last one wins), the main window
   is shown and focused, or built again if it was closed, and `navigation_requested` is emitted. The event is only a
   signal. The UI answers with `navigation_take`, which returns the target once and clears it. The UI also calls it
   when its listener mounts. That listener lives in `AppShell`, which mounts only after startup and onboarding, so
   cold start, migration, first-run onboarding and a closed window are all covered by the same path.
   This replaces the issue's `navigate { route }` example: an event with a payload is lost if nobody listens yet.
   - **Main window closing.** Closing `main` waits up to 2 s for its editors to flush (`quit.rs`). A valid link that arrives
     then cancels that close, so the window stays and shows the page. A whole-app quit in progress is not cancelled: the
     link is dropped with the app.
   - **Open modal.** A link never changes the page behind an open modal, which could throw away what the user typed. The
     UI does not call `navigation_take` until the last modal closes; the target waits in Rust.
6. **Maintenance.** While maintenance is active `navigation_take` returns nothing. When it ends, `notify_maintenance`
   emits `navigation_requested` again if a target is waiting. No database read is involved.
7. **Rust sends `{ entity, id }`, the UI owns the routes.** One exhaustive `Record<HarveyEntity, …>` maps them, so a new
   entity does not compile until it has a route.
8. **Navigation only.** The handler has no access to services. It never checks that the entity exists.
9. **Cold start.** macOS may deliver the URL before Tauri's `setup` ran. `Navigator` is managed on the builder, and
   before `setup` the handler only stores the target: building a window there would clash with the one `setup` builds.
10. **`link_open(url)`**, main window only. The settings window has no links, so it gets no command.
    - `harvey` → strict parse, then the same `Navigator` path as an OS link.
    - `https`, `mailto`, `tel` → `NSWorkspace.openURL` behind a `LinkOpener` trait, with a fake outside macOS and with
      `fake-platform` (so also in the e2e app).
    - other schemes, and text without one → `Validation { field: "url", key: "link.scheme_not_allowed" }`.
    - an allowed scheme but a malformed link (whitespace, empty host, over 2048 bytes, bad `harvey` grammar) →
      `Validation { field: "url", key: "link.invalid" }`. This key is an addition to the issue.
    - macOS finds no app for the link → `Internal`.
11. **Logs.** `harvey_url.rejected` and `link_open.rejected` with a `reason` field, nothing else. tao traces the URLs it
    receives, but `telemetry` caps third-party crates at `warn`, so they never reach our logs.
12. **UI.** `openLink` never throws and never logs. When the command fails it shows an error toast. `<ExternalLink>` is
    an `<a>` whose click always goes through `openLink`. A test scans `ui/src` and refuses `window.open` and any raw
    `<a href>` outside `ExternalLink`.
13. **Allowlist, once.** Rust: `links.rs`. TypeScript: the editor's hand-written copy is replaced by the constant
    generated from Rust (`ui/src/lib/richtext/document.ts`).
14. **« Élément supprimé »** is the page's job. The four detail pages are placeholders, so #58, #59 and #73 show it when
    they load their entity. Nothing to build here.

## Out of scope

`harvey://` in calendar items (#103), paste and Markdown filtering (#49, #50, done), detail pages (#58, #59, #73),
signing and notarisation (#116, #117).

## Tasks

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | back | Core: `HarveyUrl`, `UrlRejected`, `check_href`, table and property tests | – |
| 2 | back | App: `Navigator`, `RunEvent::Opened`, `link_open`, `navigation_take`, opener, capability, bindings, docs | 1 |
| 3 | ui | Small design: `ExternalLink` states and the refusal toast (`ux-brief.md`) | – |
| 4 | front | `openLink`, `<ExternalLink>`, navigation listener, i18n, guard test, e2e spec; reviewed by `ui` | 2, 3 |

`ux` has no task: there is no new screen or flow. The issue is not labelled `needs-design`.

File ownership: `back` has `crates/**`, `docs/**`, `scripts/**`, `Cargo.*` and the generated `ui/src/bindings.ts`;
`front` has the rest of `ui/**` and `e2e/**`; `ui` has `design/`.

The login-item feature (#47) runs in parallel and may also change how `lib.rs` shows the main window. Whichever
merges second rebases.

## Acceptance criteria

- `harvey` is registered in the release bundle and `harvey-dev` in the dev bundle; opened URLs reach the handler.
- `HarveyUrl::parse` accepts only the grammar above; each rejection case has a test.
- A valid URL focuses the main window and lands on the right route, also from a cold start, during onboarding and after
  maintenance. An invalid one is refused and logged without its contents.
- `link_open` enforces the allowlist. External navigation and `window.open` do nothing in both windows.
- One allowlist in `harvey-core`, reused everywhere in Rust and generated for TypeScript.

## Tests

- **Rust core**: table per rejection reason; proptest: random strings never panic, anything accepted prints back to the
  same text, any one-character change to a valid URL is either refused or still canonical.
- **Rust app**: scheme matrix with the fake opener (nothing refused reaches it); `Navigator` (last wins, taken once, held in
  maintenance, before setup); channel scheme; captured logs hold no part of the URL; scheme constants equal
  `scripts/release/lib.sh`; every window is built by `guarded_window`.
- **Vitest**: `openLink` success, refusal, failure; `<ExternalLink>` click, ⌘-click, middle click and Enter; the listener on
  mount, on event, before onboarding ends; the route map; the source guard.
- **E2E** (CI only, it needs a GUI session): `window.open` and `location.href` to an external site leave the app in place; a
  `harvey://` link navigates; `http://` is refused through the real IPC.
- Coverage: `harvey-core` ≥ 90 %, `harvey-app` ≥ 70 %, frontend ≥ 90 %.

**Manual check, for you, on a bundle** (the sandbox cannot open apps): build with `HARVEY_CHANNEL=dev`, then
`open "harvey-dev://matter/<uuid v7>"` with the app closed, open, minimised, and with only Réglages open. The exact
steps will be in the pull request.

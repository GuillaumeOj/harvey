# ADR-006 evidence: the Tauri side

Written for the spike #29 (BlockNote in WKWebView). Scope: how the spike app is run, what Tauri does to the keyboard
and to drops before the page sees them, and what to change for #40 / #50.

Pinned versions read: `tauri` 2.12.7, `tauri-runtime-wry` 2.12.5, `wry` 0.57.4, `muda` 0.20.0, `tauri-utils` 2.10.4
(`~/.cargo/registry/src/*/<crate>-<version>/`). Paths below are relative to those crates.

**What was observed and what was read.** The agent sandbox has no window server: both modes build and the app process
starts and stays up (no early exit, no identifier-guard error), but no window can be seen or driven. So the build and
the CSP selection are verified; the keyboard and drag-and-drop behaviour below is **derived from the pinned sources**
and marked *to confirm* where only a manual run can settle it. The user's manual session confirms them (checklist at
the end).

## 1. Running the spike

Overlay: `crates/harvey-app/tauri.spike.conf.json` (identifier `com.harvey.spike.dev`, product name `Harvey Spike`,
window `main` with the same size, `incognito: true`, `create: false`, title `Harvey Spike`, URL `spike/editor.html`;
`build.frontendDist` = `../../ui/dist-spike`, `build.beforeBuildCommand` = `bun run --cwd ui build --mode spike`).

| Mode | Command | What runs |
| --- | --- | --- |
| Dev (HMR, dev CSP) | `bun run spike:dev` | `tauri dev` with `tauri.dev.conf.json` + `tauri.spike.conf.json`; `beforeDevCommand` starts Vite on `localhost:1420`; the window loads `http://localhost:1420/spike/editor.html`. |
| Recorded run (production CSP) | `bun run spike:app` | `tauri build --debug --no-bundle --config crates/harvey-app/tauri.spike.conf.json`, then runs `target/debug/harvey-app`. `beforeBuildCommand` builds `ui/dist-spike` first. |

Both must be run from the repository root (`spike:app` launches `target/debug/harvey-app`, so it assumes the default cargo target dir), in a logged-in macOS GUI session, after `bun install --frozen-lockfile`.
`spike:app` rebuilds the UI and the Rust crate each time; the front end is embedded in the binary.

### Which CSP `spike:app` uses

- `tauri build` (even with `--debug`) runs `cargo build --bins --features tauri/custom-protocol` (seen with
  `tauri build --verbose`: ``Running [tauri_cli] Command `cargo build --bins --features tauri/custom-protocol` ``).
- `tauri::is_dev()` is `!cfg!(feature = "custom-protocol")` (`src/lib.rs:317`), so it is `false` in this binary.
- `AppManager::csp()` returns `security.csp` when `!is_dev()` and only otherwise `dev_csp` (`src/manager/mod.rs:361-373`).
  Both strings are embedded in the binary (checked with `strings`), but only `csp` is ever selected here.
- The overlay sets neither `csp` nor `devCsp`: the effective policy is exactly `app.security.csp` of `tauri.conf.json`.
- With `is_dev()` false, `navigation::allowed_dev_url` returns `None`, so `devUrl` is not allowed either.

A page that tries a blocked load (for example `fetch("http://localhost:1420/")` or an inline `<script>`) must fail
with a CSP violation in `spike:app` and succeed (the fetch) in `spike:dev`: this is the recorded check 9 of the spec.

The debug build keeps `debug_assertions`, so the dev identifier guard (`check_dev_identifier`) applies and passes
(`com.harvey.spike.dev` ends with `.dev`). No Rust code was changed.

### Navigation lock and incognito

- `create_main_window` builds the window from the `main` entry of the merged config, then attaches
  `navigation::is_app_url`. `spike/editor.html` is a relative URL, resolved against the app origin
  (`tauri://localhost/spike/editor.html` in `spike:app`, `http://localhost:1420/spike/editor.html` in `spike:dev`).
  Both pass `is_app_url` (bundled origin in any path, and the exact dev origin in a dev build only).
- Anything else (including `window.open`) is denied: `on_new_window` returns `Deny`.
- `incognito: true` gives the webview a non-persistent `WKWebsiteDataStore`: `localStorage`, IndexedDB and cookies
  do not survive a restart. The spike therefore must not rely on browser storage; the simulated autosave of the spike is
  in memory only.
- The window array in an overlay replaces the base array (JSON merge patch), which is why the overlay repeats every
  window attribute.

## 2. The default macOS menu

No menu code exists in `harvey-app`, so `Builder::build` installs Tauri's default one
(`src/app.rs:2408-2412`: `self.menu.is_none() && self.enable_macos_default_menu`, default `true`, `src/app.rs:1683`),
built by `Menu::default` (`src/menu/menu.rs:142-230`):

| Menu | Items |
| --- | --- |
| *App name* | About, Services, Hide, Hide Others, Quit |
| File | Close Window |
| Edit | **Undo, Redo**, Cut, Copy, Paste, Select All |
| View | Enter Full Screen |
| Window | Minimize, Maximize (zoom), Close Window |
| Help | (empty on macOS) |

Edit › Undo and Redo are **native predefined items**. On macOS `muda` gives each predefined item the AppKit action of
the same name and no target (`platform_impl/macos/mod.rs:922-933`: `undo:`, `redo:`, `cut:`, `copy:`, `paste:`,
`selectAll:`), so the action travels the responder chain to the first responder, the WKWebView. Their key
equivalents are set on the `NSMenuItem` (`items/predefined.rs:617-636`):

| Shortcut | Item | What the page gets |
| --- | --- | --- |
| ⌘Z | Edit › Undo (`undo:`) | **No `keydown`** (*to confirm*): `NSMenu` handles a matching key equivalent before the view's `keyDown:`. WebKit runs its own *Undo* editing command on the focused editable. |
| ⇧⌘Z | Edit › Redo (`redo:`) | Same, with `redo:`. |
| ⌘X, ⌘C, ⌘V | Cut, Copy, Paste | A native action, but WebKit then fires the DOM `cut` / `copy` / `paste` events with `clipboardData`: paste handling (FR-41) is unaffected. No `keydown` either. |
| ⌘A | Select All (`selectAll:`) | No `keydown`; the selection changes natively. |
| ⌘B, ⌘I, ⌘U | none (no Format menu) | `keydown` reaches the page: BlockNote's own bindings handle them. |
| ⌘N, ⌘T, ⌘K, ⌘, | none (no File › New, no Settings item) | `keydown` reaches the page. |
| ⌘H, ⌘M, ⌘W, ⌘Q, ⌃⌘F | Hide, Minimize, Close Window, Quit, Full Screen | Consumed by the menu, never reach the page. |

**Why this matters for the editor.** BlockNote (ProseMirror) keeps its own undo history and drives it from a `keydown`
keymap (`Mod-z`, `Mod-Shift-z`). WebKit's native undo stack knows nothing about edits that ProseMirror made by
programmatic DOM changes, and ProseMirror does not act on the resulting `beforeinput` of type `historyUndo` (*to
confirm in the spike*). The expected outcome is that ⌘Z does nothing, or does something inconsistent with the editor
state, whenever it is intercepted by the menu: this is the failure the spike's undo check (and #40 / #50) must
look for first.

**Observed (run 3): this prediction was wrong.** With this default menu `⌘Z` / `⇧⌘Z` undo and redo correctly in the
spike. The table above (which item gets the key) holds; the "expected outcome" above and the fix below are not needed for
undo. Why undo works was not investigated.

### Optional: a custom menu for #40 / #50 (not implemented, not needed for undo)

Replace the default menu with an app menu built in Rust (`tauri::menu`, set with `Builder::menu`), keeping the
predefined items that are right as they are (About, Hide, Quit, Cut, Copy, Paste, Select All, Close Window,
Minimize, Full Screen) and replacing the two wrong ones:

1. Edit › **Undo** / **Redo** become plain `MenuItem`s (ids `edit-undo`, `edit-redo`) with the accelerators ⌘Z and
   ⇧⌘Z, so the shortcut and the menu entry behave the same and stay visible in the menu.
2. `on_menu_event` forwards them to the page (`app.emit_to("main", "menu://undo", ())`); the editor screen listens
   and calls `editor.undo()` / `editor.redo()`. The page owns the history, so it is also the only place that can
   disable the items (nothing to undo): it tells Rust through a command that calls `MenuItem::set_enabled`.
3. If an item must not hijack the keyboard (for example ⌘K for a link dialog), create it **without** an accelerator,
   or leave it out of the menu: an item with an accelerator never produces a `keydown`.
4. Format (Bold ⌘B, Italic ⌘I, Underline ⌘U) menu entries, if wanted later, follow the same rule: either no
   accelerator, or an accelerator plus an event forwarded to the editor.

The choice between "custom items that emit to the page" and "no menu accelerators at all" is for #50; the first is
the one that keeps the macOS menu bar honest (items show their shortcut and enabled state).

## 3. Native drops: `dragDropEnabled`

`dragDropEnabled` defaults to `true` (`tauri-utils` `config.rs:1993-1994`, `2414`). Its documentation only states
that disabling it "is required to use HTML5 drag and drop on the frontend **on Windows**"; nothing is said for macOS.
The sources show what happens there.

- Tauri registers a wry `drag_drop_handler` for every webview where it is enabled
  (`tauri-runtime-wry` `src/lib.rs:4786-4816`). The closure turns each wry event into a Tauri `DragDropEvent`
  (`Enter`, `Over`, `Drop`, `Leave`) and **always returns `true`**.
- On macOS wry overrides `draggingEntered:`, `draggingUpdated:`, `performDragOperation:` and `draggingExited:` on its
  WKWebView subclass (`src/wkwebview/drag_drop.rs:69-138`). When the handler returns `true` it answers
  `NSDragOperationCopy` / `YES` itself and does **not** call `super`; only when it returns `false` does it fall
  through to WebKit's implementation.
- With the default setting the webview therefore receives **no** HTML5 `dragenter` / `dragover` / `drop` for a
  Finder file drop. Tauri emits instead the events `tauri://drag-enter`, `tauri://drag-over`, `tauri://drag-drop`
  (with absolute `paths` and a position) and `tauri://drag-leave` (names in `src/manager/window.rs:36-39`, emitted from
  `src/manager/webview.rs:728-762`), and adds each
  dropped path to the asset-protocol and fs scopes. No file content reaches the page: #79 / #80 would read it from
  the paths in Rust.
- The same overridden methods are on the view that is also the destination of a drag started inside the page
  (WebKit starts an AppKit dragging session for HTML5 drags and delivers it to the same view). Since the handler never
  returns `false`, **in-page HTML5 drag and drop, such as BlockNote's side-menu block drag, is expected not to
  work** with the default setting on macOS (*to confirm*: this is the main open point of the manual session, check
  “block drag with `dragDropEnabled` on / off”). A long-standing Tauri issue ("HTML5 drag and drop not working in the
  webview", `fileDropEnabled` before 2.0) reports exactly this and is answered with disabling the option; its number
  was not verified offline here.
- With `dragDropEnabled: false` the closure is not installed. The config field reaches the runtime in
  `tauri-runtime` 2.12.4 `src/webview.rs:483-485` (`if !config.drag_drop_enabled { builder.disable_drag_drop_handler() }`,
  which sets `drag_drop_handler_enabled = false`, `tauri` 2.12.7 `src/webview/mod.rs:1052-1054`), and
  `tauri-runtime-wry` 2.12.5 `src/lib.rs:4786` then skips `with_drag_drop_handler`. The spike's
  `create_main_window` (`src/lib.rs:76-90`) uses `WebviewWindowBuilder::from_config`, so the overlay value is honoured
  with no builder change.

### 3.1 Result with `dragDropEnabled: false` (derived from the pinned sources; the user confirms by hand)

Run 2 measured the "on" arm: `dragstart` counted, drop never moves the block. The "off" arm below is read from
`wry` 0.57.4 and not yet observed (the sandbox cannot show the window).

1. **WKWebView's own HTML5 drag and drop reaches the page.** wry still overrides the four `NSDraggingDestination`
   methods (`src/wkwebview/class/wry_web_view.rs:78-107`), but with no handler the ivar is the fallback
   `Box::new(|_| false)` (`src/wkwebview/mod.rs:347-351`). Every override then forwards to `super`:
   `draggingEntered:` (`src/wkwebview/drag_drop.rs:79-81`), `draggingUpdated:` (`:96-108`), `performDragOperation:`
   (`:124-126`), `draggingExited:` (`:134-136`). WebKit's implementation therefore runs for both sources, an in-page
   drag started by BlockNote's handle (`dragstart`, `dragover`, `drop` on the page) and a drag from outside. The only
   wry-side twist is `draggingUpdated:`: an operation of `None` from WebKit is rewritten to `Copy` (`:99-103`), so the
   cursor shows "copy" over any part of the view. This is cosmetic, but it is why the page cannot refuse a drop by the
   cursor alone: it has to cancel the `drop` in script.
2. **A Finder file drop is a plain DOM drop.** The path is the same, `super` → WebKit, which dispatches
   `dragenter` / `dragover` / `drop` with `DataTransfer.files` holding `File` objects (content readable, no absolute
   path) and `types` containing `Files`. wry does not touch the pasteboard in that path (`collect_paths`, `:20-67`, only
   runs inside `dragging_entered` / `perform_drag_operation` and its result goes to a handler that is absent). Whether
   WebKit also fills `text/uri-list` / `text/plain` with a `file://` URL for a Finder drag is **WebKit behaviour, not in
   wry: not derivable here**. The spike's `pasteGuard` cancels both shapes and counts them as « Dépôts de fichiers
   bloqués »; the counter and the recorded `types` tell which shapes occur. If a drop is not cancelled, WebKit's default
   would navigate the view to the file; `on_navigation` (`navigation::is_app_url`) is the second line of defence.
3. **`tauri://drag-*` events are gone for that window.** They are emitted only from the `drag_drop_handler` closure
   (`tauri-runtime-wry` `src/lib.rs:4789-4816`, via `WebviewEvent::DragDrop` / `SynthesizedWindowEvent::DragDrop`) into
   `on_webview_event` (`tauri` 2.12.7 `src/manager/webview.rs:730-760`) and the window twin
   (`src/manager/window.rs:205-264`); with no closure nothing emits `tauri://drag-enter`, `-over`, `-drop`, `-leave`,
   and the drop is not added to the asset or fs scope either (that happens only in the `Drop` arm,
   `src/manager/webview.rs:745-753`).

**What this decides for #79 / #80 (windows that have an editor).** With the option off, a drop zone in the page
works from `DataTransfer.files` (file content, no path, no scope grant, so the bytes must go to Rust through
IPC); the path-based Tauri flow is not available in the same window. With the option on, block drag is broken (run 2).
So an editor window gets either: a **drop zone fed by HTML5 `drop`**, or a **picker** (file dialog returns paths).
The two options are not combinable in one window on macOS. A window without an editor can keep the option on and use
`tauri://drag-drop` paths.

**Production value.** `tauri.conf.json` does not set `dragDropEnabled`, so production uses the default **true**. It is
unchanged by this spike; only `tauri.spike.conf.json` sets `false` on `main`. `capabilities.rs` tests pin this:
`overlay_windows_match_the_base` accepts the key only as `false` in the spike overlay.

**Observed (run 3, handler off): all three hold.** (a) block drag moves the block; (b) the Finder drop is counted and the
view does not navigate; (c) the recorded `types` are `Files` only (no `text/uri-list`, no `text/plain`).

**By hand (user).** Run `bun run spike:app` on the spike window and check: (a) dragging a block by its handle moves
it (drop lands, document order changes); (b) dropping a Finder file shows « Dépôts de fichiers bloqués » +1 and the
document does not navigate; (c) the recorded `types` of that drop (`Files` only, or also `text/uri-list`).

**Recommendation.** Block drag is part of BlockNote's UX, so **`dragDropEnabled: false` for the editor window** is the
expected production setting, with Finder file drops handled by the page (HTML5 `drop`, `DataTransfer.files`), subject to
check (a). The spike now runs this arm; the "on" arm was measured in run 2.

## 4. Limits of this run

- Built and started `spike:app` and `spike:dev` (Vite on `localhost:1420` up, `harvey-app` process alive for the whole
  8 s / 280 s probe, no identifier or navigation error). No window could be observed or driven.
- Not verified here: ⌘Z / ⇧⌘Z routing, block drag with the option on and off, the CSP violation page. All three go in
  the user's manual runbook.
- `spike:app` uses `--no-bundle`: the process is the bare `target/debug/harvey-app` binary (menu title and identifier
  come from the config, there is no `.app` bundle or `Info.plist`). IME and the pasteboard do not depend on the
  bundle; the manual session may prefer `tauri build --debug --bundles app` if a bundle is wanted.

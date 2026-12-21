# UX notes — Editor focus mode (#53)

Answers every point of `ux-brief.md`; nothing here contradicts `spec.md` §3 or `api-contract.md`. Strings are French and
go into `locale/fr.ts`. Sits on the #50 editor (variant `document`, `--font-lecture`, hidden polite live region
`announcer.ts`) and the #52 save status (reserved row above the first block, notices sticky at the top of the column).
No low-fi frame was drawn: the layout is simple enough to be specified here; ui draws the hi-fi directly.

## 0. Decision on spec decision 1: native full screen + in-window layout — **confirmed**

Keep both layers: the in-window focus layout is the feature; native full screen of the main window is added on top.

- **Why keep native full screen.** Hearing preparation is a long, full-screen reading session on a laptop: hiding the
  menu bar and Dock is what removes the last distractions, and the system gives Split View and the swipe between Spaces
  for free. The in-window layer alone would leave the Dock, menu bar and the title bar in view.
- **Why it is safe.** The layout never depends on it: it is applied at once, whatever the native call does; the call is
  fire-and-forget (the UI never waits for the ~0.5 s system animation, never shows an error if it is refused). The
  column is `ch`-based and centred, so the resize only changes the side margins, never the line wrapping.
- **Why not overturn.** Risks checked: Esc is not used by macOS to leave full screen (no clash with `Échap`); `⌃⌘F`
  stays the system item; with the traffic lights gone in full screen, the exit button, `Échap` and `⇧⌘↩` are three
  independent ways out; leaving full screen by the green button is handled (section 6). A window already in full screen
  (or Split View) is left as it is on exit.
- **No in-window animation** on enter/exit: the system animation is already one; a second fade on top would be noise
  and would show half-transparent text while the user may already be typing.

## 1. Entry button (variant `document` only)

- **Where.** In the reserved status row above the first block (#52 placement), right-aligned to the column edge, to the
  **right of the save status**: `[Enregistré] [⤢]`. Gap `--espace-2`. Same row height, so nothing shifts. Never on the
  compact variant (no `FocusMode` there). While focus mode is on, the row of the normal layout is not shown (the status
  lives in the top bar, spec 3.7: one element, one live region).
- **Look.** Icon-only ghost button, lucide `maximize-2` 16 px, hit target 28 × 28 px (24 px minimum), radius
  `--rayon-petit`, icon `--texte-secondaire`. No label next to it: the row is quiet chrome.
- **Label / names.** Accessible name and tooltip title: « Mode concentration ». Accessible description: « Raccourci :
  ⇧⌘↩ » (`aria-describedby`), plus `aria-keyshortcuts="Shift+Meta+Enter"`.
- **Tooltip.** Shell tooltip (same delay and style as the shell's), text « Mode concentration » then the `Keycap`
  `⇧⌘↩` (reuse `ui/src/app/shell/Keycap.tsx`, as in `Toolbar.tsx`). Shown on hover and on keyboard focus; hidden on
  `Échap`, on click, and when the pointer leaves.

| State | Look |
| --- | --- |
| idle | icon `--texte-secondaire`, no fill |
| hover | fill `--marque-accent-teinte`, icon `--texte-principal`, tooltip after the shell delay |
| focus-visible | 2 px `--ring`, offset 2 px; tooltip shown |
| pressed | fill `--marque-accent-teinte` one step darker (or 80 % opacity if no token), no scale |
| disabled (editor `disabled`) | 60 % opacity, `aria-disabled`, out of the tab order, no tooltip, shortcut ignored |

- **`readOnly` (including the #52 « supprimé ailleurs » state): the button stays visible and enabled, and the shortcut
  works.** Reading a long note full screen is the main use of the mode; read-only changes nothing about the layout.
  Inside focus mode a read-only editor keeps its #50 look (no frame, no menus), focusable by Tab for its links.
- Tab order of the normal layout: the button sits in the row above the first block, so Tab reaches it before the editor.
  `Entrée` / `Espace` / click toggle.

## 2. Focus layout

- **Layer.** The editor wrapper gets the state class and becomes `position: fixed; inset: 0` over the shell (decision
  2: same DOM, no remount). Sidebar and toolbar are `inert` and hidden from VoiceOver. Background: the page background
  token (ui picks the exact one, light and dark), no card, no frame around the editor.
- **Scroll.** The layer itself scrolls (overlay scrollbar, shown while scrolling, as macOS does).
- **Column.** `max-width: 68ch` of the document body font (`--font-lecture`, Newsreader, size from the existing
  `--texte-note-corps-*` tokens), centred; side margins at least `--espace-8` (room for the side menu in the left gutter,
  which keeps working: `+`, drag handle, slash menu, formatting toolbar, link popover). Measure target 66–72 characters:
  `68ch` gives ~66–70 of running French text. `ch` (not `px`) so the measure follows the font size. The layer sets
  `--texte-note-corps-largeur-max: none` for the editor body: the existing token is `680px` and `theme.css` caps the
  document body with it, which would stop the column from widening with the text size.
  `width: min(68ch, 100% - 2 × --espace-8)`.
- **Vertical rhythm.** Top padding of the column = top bar height + `--espace-8` (the largest spacing token; there is no `--espace-10`) (so the first line starts below the
  bar and never sits under it); bottom padding `35vh`, so the line being written can rise to the middle of the window
  instead of hugging the bottom edge. Block spacing is the #50 `document` rhythm, unchanged.
- **Caret kept.** After enter or exit, if the caret line is outside the viewport it is scrolled to the vertical centre;
  otherwise the scroll does not move (a toggle never makes the text jump).
- **Top bar** (one row, fixed at the top of the layer, `min-height: 3.25rem` ≈ 52 px at 100 %, so the traffic lights at
  x 16 / y 20 fit its height). Content, left to right: **title** (host-provided, `etiquette` → `corps` medium weight,
  one line, ellipsis, takes the free width) · **save status** (the host's `SaveStatus`, unchanged states, same slot
  height) · **exit button**. Horizontal padding `--espace-4`. Solid page background with a 1 px bottom border
  `--surface-bordure` (text scrolls under it; nothing shows through).
- **Exit button.** Icon-only ghost button, lucide `minimize-2` 16 px, 28 × 28 px, same states as the entry button.
  Tooltip: « Quitter le mode concentration » + `Keycap` `Échap` and `Keycap` `⇧⌘↩` side by side. Accessible name
  « Quitter le mode concentration », description « Raccourcis : Échap, ⇧⌘↩ ».
- **Fallback layout** (window **not** in native full screen: native call refused, user left it, or not yet entered):
  identical, except the top bar's left padding becomes `5.5rem` (88 px at 100 %: traffic lights end at ~x 68 + gap) so
  the title never goes under the traffic lights, and the bar's top stays draggable (window drag region on the empty
  parts of the bar, not on the buttons). In native full screen the left padding is `--espace-4`. The padding switches
  instantly when the window state changes (no animation).
- **Nothing else in the bar**: no breadcrumb, no word count, no menu, no theme toggle.

## 3. Hover-revealed chrome (top bar)

State machine, one `visible | hidden` state. The bar is **visible on enter** and stays so until the user types.

| Event | Effect |
| --- | --- |
| first typing keydown (a printable key, `Backspace`, `Delete` or `Entrée` in the editor; not a bare modifier, not an arrow key, not a chord with `⌘`/`⌃`) | start the hide timer |
| hide timer: **1000 ms** after the last typing keydown | hide, only if nothing below holds the bar |
| pointer movement (≥ 4 px, to ignore jitter) with the pointer in the **reveal zone** (top **64 px** of the layer, full width; it includes the bar's own area) | show at once; stays while the pointer is in the zone or over the bar |
| pointer leaves the zone | hide after **800 ms**, only if the user has typed since it was shown |
| keyboard focus enters the bar (`focus-within`: Shift+Tab from the editor, or any control inside) | show at once; stays while focus is inside |
| focus leaves the bar | hide after 800 ms (same rule) |
| pointer click anywhere in the text, scrolling, selection | no effect (a scroll with the wheel is not a reveal) |

- **Holds (the bar cannot hide):** a notice (#52 rebased / reloaded / deleted, or the #50 paste notice) is shown;
  the status is `offline` or `failed`; a tooltip of the bar is open; the pointer is over the bar; focus is inside it.
  When the hold ends, the normal rules apply (hide timer restarts only after the next typing).
  `saving`, `saved` and `conflict_resolved` do **not** hold the bar: those are transient and the user said « only my
  text ». (Unreliable-save states are the exceptions that matter.)
- **Notice in focus mode.** Notices keep their #52 shape and the sticky-at-top-of-column placement; their sticky offset
  is the bar height, which is why a notice pins the bar visible (the notice never sits under a hidden bar or at the
  very top edge). Rebased auto-dismisses after 10 s as before, then the bar can hide again. Notices never take focus.
- **Fade.** Opacity only, **150 ms** (`--duree`), ease-out in and out; no slide, no layout change (the bar is an overlay,
  the column does not move when it hides). When hidden: `opacity: 0`, `pointer-events: none` — **not** `display: none`
  or `visibility: hidden`, so it stays in the tab order and the accessibility tree.
- **Hidden bar is never unreachable.** Shift+Tab from the first position of the editor, or `Tab` from nowhere, reaches
  the exit button; `focus-within` reveals the bar. The bar comes **before** the editor in DOM order. Also reachable by
  VoiceOver (`VO` navigation) since the tree is unchanged.
- **Typing never moves anything:** hiding does not move the caret or the scroll; revealing does not either.

## 4. Reduced motion and larger text

- **`prefers-reduced-motion: reduce`:** the bar's fade becomes an instant opacity change (`transition: none`); the
  `saving` spinner is static (#52 rule); nothing else animates in the feature (the layer swap has no animation anyway).
  Timings (1000 / 800 ms) are unchanged: they are delays, not motion. The native full-screen animation is the
  system's; macOS shortens it when its own Reduce Motion is on, and we neither trigger nor suppress it.
- **Larger text.** All sizes in the layer are `rem` / `ch` / `em`: the column is `68ch` of the scaled font, so the
  measure keeps ~68 characters and the column widens as text grows; the bar's `min-height`, button targets and padding
  scale with `rem`. Up to 200 % (and the browser zoom of WKWebView): the column is capped by `100% − 2 × --espace-8`
  and never causes horizontal scrolling; the title truncates first (ellipsis), the status and the exit button never
  wrap or shrink; the row stays a single line.

## 5. Enter and exit flows

**Enter** (button click / `Entrée`·`Espace` on the button, or `⇧⌘↩` from anywhere, including inside the editor):
1. Remember the editor's selection (or none).
2. Switch to the layout (synchronous, no animation), `inert` on the shell, bar visible, status moved to the bar.
3. Call `windowFocusFullscreen(true)` every time; Rust decides whether to enter (it leaves a window already in full
   screen alone, `api-contract.md` §1). Failure → silent, fallback layout stays.
4. Focus the editor with the remembered selection (button click → focus leaves the button, goes to the editor; no
   selection ever seen → caret at the start of the document). Scroll rule of section 2.
5. Announce « Mode concentration activé. Appuyez sur Échap pour quitter. » (polite).

**Exit** (exit button, `⇧⌘↩`, `Échap`): switch back, remove `inert`, status back in its row, call `windowFocusFullscreen(false)`
**every time**: Rust leaves full screen **only if focus mode entered it** and decides from its own flag (the UI never
gates the call on the window state, which reads « not in full screen » during the ~0.5 s entering animation and would
leave the window stuck in full screen, `api-contract.md` §1), focus the editor with the same selection
(**always the editor**, also after the exit button, so the user resumes typing; the entry button is not refocused),
announce « Mode concentration désactivé. » (polite). The content, undo stack, IME state and the autosave session are
the same objects (decision 2), so there is nothing to restore beyond selection and scroll.

**Toggle repeated quickly** (key repeat): `event.repeat` is ignored (registry rule); a second press after the first
completed toggles back. Enter and exit never wait for the native call: if it is still animating, the layout answers
immediately and the native request is queued/last-write-wins in Rust.

**`Échap` precedence** (handled on the layer, spec decision 4). One `Échap` does exactly one thing, in this order:
1. IME composition in progress (`isComposing`) → the IME takes it; nothing else.
2. Any open editor overlay takes it first and closes: slash menu, formatting toolbar, link popover, side-menu popup,
   the callout-type dropdown, a bar tooltip. Detected as `defaultPrevented`, or an overlay present in the DOM when the
   key arrives.
3. A modal of the main window (`⌘K`) is above the layer and handles it; the layer never sees it. (`⌘,` opens the
   separate « Réglages » window, whose keys never reach this one.)
4. Otherwise, exit focus mode. (Notices are not dismissed by `Échap`, #52.)
A second `Échap` therefore exits. `Échap` pressed in the bar (focus inside it) also exits.

**Modals over focus mode.** `⌘K` and `⌘,` stay available (global, work in editable) and open **above** the layer (layer
below the modal's z-index; the layer is not hidden). `⇧⌘↩` is suspended while a modal is open (registry rule). While
the modal is open the layer neither exits nor hides the bar. On close, focus returns to the editor with its selection
(the modal returns it to the previously focused element, which is inside the editor). Native full screen stays.
**`⌘,` is not a modal:** it opens the separate « Réglages » window (`openSettings` → `settings_window_open`, a
top-level window with no parent and `fullscreen: false`), so the z-index rule above does not apply to it. With the main
window in native full screen, macOS may show it in another Space and switch the user out of the full-screen one.
**Decision (lead):** `⌘,` stays on in focus mode (it is always global, #40) and focus mode stays on. If macOS shows
« Réglages » in another Space, that is accepted for this feature: the user comes back with the usual Space switch or by
closing « Réglages ». Making « Réglages » a full-screen auxiliary window is a follow-up, not part of #53.
`go.*` (`⌘1…⌘9`) and `toggle_sidebar` must **do nothing while focus mode is on** (the shell they act on is inert):
front suppresses them for the duration (through a new `useSuppressedShortcuts` registry hook, spec decision 3; the modal
count cannot be used, it would also suspend `⇧⌘↩` and `⌘K`), or exits focus mode first — **decision: suppress** (no surprise route change
behind a layer the user cannot see). **`new` (`⌘N`) is suppressed too:** its global handler (`Toolbar.tsx`) opens the
toolbar's « + » menu, which sits in the inert shell behind the layer; it fires whenever focus is outside the editor
(e.g. on the exit button). The suppression applies in `dispatchShortcut`, so native-menu items (« Nouveau… », the
sidebar and section items of `menu.rs`, sent as `menu_action`) are suppressed as well as the keys.

**The user leaves native full screen by other means** (green button, `⌃⌘F`, mission control): focus mode **stays on**
with the in-window layout; the top bar switches to the fallback left padding (traffic lights back). No message, no
announcement. Rust's « I entered it » flag is cleared, so the later exit does not try to leave. If the user re-enters
full screen by themselves, same: we do not claim it. **Window closed / route unmounted while on:** `FocusMode` unmount
leaves the mode silently (and leaves full screen if it entered it); nothing is announced.

**Native refused or failed:** nothing is shown; the in-window layout is the whole mode (fallback layout above). Not
announced differently.

## 6. Copy (French, all new strings)

| Key (proposal) | Text | Used for |
| --- | --- | --- |
| `focus.enter` | Mode concentration | entry button name, tooltip, help-sheet row, layer `aria-label` |
| `focus.exit` | Quitter le mode concentration | exit button name and tooltip |
| `focus.shortcut_description` | Raccourci : {chord} | entry button description |
| `focus.exit_shortcuts_description` | Raccourcis : Échap, {chord} | exit button description |
| `focus.announce_on` | Mode concentration activé. Appuyez sur Échap pour quitter. | polite live region, on enter |
| `focus.announce_off` | Mode concentration désactivé. | polite live region, on exit |
| `shortcuts.focus_mode` | Mode concentration | help sheet, group `page` |
| `focus.bar_label` | Barre du document | `aria-label` of the bar's group |
| `focus.untitled` | Sans titre | title slot when the host gives none |

Tooltips contain the label only (the `Keycap`s are components, not text). Keycap `Échap` is the word, not the `⎋` glyph
(the exit tooltip shows « Échap » in a keycap). The chord is formatted by `chordOf("focus_mode")` → « ⇧⌘↩ »
(`formatChord` needs `Enter` → `↩` added to its key mapping; today it would print « ENTER »): **front: map `enter` to
`↩` in `formatChord`**.

## 7. Roles, landmarks, VoiceOver

- **Layer:** `role="region"` with `aria-label` « Mode concentration » (a landmark; **not** `role="dialog"` /
  `aria-modal`: it is not a focus trap, modals and the palette must open above it, and `inert` on the shell already
  keeps VoiceOver inside). Present only while on.
- **Shell** (sidebar, toolbar, main chrome): `inert` + `aria-hidden` while on, removed on exit. The layer is a
  descendant of `<main>`, so neither attribute may go on `<main>`, the shell root or any other ancestor of the layer:
  that would make the editor inert and hide the layer from VoiceOver. Set them on the skip link, the sidebar, the
  toolbar, and on every sibling of each ancestor between `<main>` and the layer (the host page's heading, fields and
  buttons), so nothing behind the opaque layer stays reachable by Tab or VoiceOver. Modal hosts and the toaster, which
  must stay usable above the layer, are left as they are.
- **Top bar:** `div role="group"` `aria-label` « Barre du document ». Not a `banner` (no second banner landmark).
  Contains the title (plain text), the status (plain text, **not** a live region, `aria-hidden` icon, #52) and the exit
  button. The bar is in the accessibility tree even at opacity 0 (section 3).
- **Editor:** unchanged (`role="textbox"`, `aria-multiline`, `aria-label` = `ariaLabel` prop). It is the first thing
  focused after enter, so VoiceOver reads the region name « Mode concentration » then the textbox.
- **Announcements:** only the two in section 6, through the editor's polite announcer (`announcer.ts`); no document
  content, no « barre masquée / affichée » announcements (they would chatter during typing). Save-status announcements
  of #52 (offline / failed / recovered) are unchanged and keep working while the bar is hidden.
- **Keyboard summary:** `⇧⌘↩` toggles from anywhere; `Échap` exits (rules above); `Shift+Tab` from the start of the
  editor reaches the exit button; `Entrée`/`Espace` activate buttons; every control has a visible 2 px `--ring`.
- **Contrast:** icons `--texte-secondaire` on the page background meet 3:1 (non-text) and text 4.5:1 in light and dark;
  ui verifies both modes (the hidden-then-revealed bar uses the same colours as the normal layout).

## 8. Open points of the brief — answers

| Brief item | Answer |
| --- | --- |
| Button placement, label, tooltip | status row, right of the status, icon `maximize-2`, « Mode concentration » + keycap `⇧⌘↩` (§1) |
| Button when `readOnly` | shown and enabled, shortcut works (§1) |
| Measure | `68ch`, side margins ≥ `--espace-8` (§2) |
| Hide delay / reveal zone / fade | 1000 ms after typing, zone top 64 px, 800 ms grace on leave, 150 ms opacity fade (§3) |
| Notice while shown | bar pinned visible; notice sticky below it (§3) |
| Fallback layout | left padding 88 px for traffic lights, drag region on the bar (§2) |
| Reduced motion / larger text | instant fade; `rem`/`ch` scaling, no horizontal scroll (§4) |
| Native refused | silent, fallback layout (§5) |
| Leaving native full screen manually | focus mode stays, in-window layout (§5) |
| VoiceOver copy, landmarks | §6, §7 |
| Modals over focus mode | open above, focus returns to the editor, `go.*`/sidebar suppressed (§5) |
| Spec decision 1 | **confirmed** (§0) |

## 9. For ui (hi-fi, light + dark, Harvey.figcraft page « Focus mode (#53) · hi-fi »)

1. `entry-button-{light,dark}`: top of the `document` editor (status row) with the button idle, hover with tooltip
   (label + keycap `⇧⌘↩`), focus-visible. Include the status « Enregistré » to its left.
2. `focus-bar-visible-{light,dark}`: focus mode, native full screen, bar visible (status « Enregistré »).
3. `focus-bar-hidden-{light,dark}`: same, bar hidden while typing (the text and column identical, nothing moved).
4. `focus-bar-hover-{light,dark}`: bar revealed by hover, exit button hover with its tooltip (« Quitter le mode
   concentration » + keycaps `Échap`, `⇧⌘↩`).
5. `focus-notice-{light,dark}`: a #52 notice (reloaded) shown, bar pinned visible, notice sticky under it.
6. `focus-fallback-{light,dark}`: window not in native full screen, traffic lights visible, title offset.
7. `focus-large-text-{light,dark}`: column at a larger text size (same `68ch`, wider column, bar scaled).
8. `focus-motion-{light,dark}` (annotation): fade 150 ms ease-out, reduced motion = instant; timing table of §3.

Plus `design/ui-notes.md`. Any new icon (`maximize-2`, `minimize-2` are lucide) goes under `brand/` only if the brand
set requires it.

# UX brief — Editor focus mode (#53)

For `ux` (flows, states, copy, timings, accessibility) then `ui` (hi-fi frames in **Harvey.figcraft**, light + dark,
`Harvey · Couleurs` / `Harvey · Dimensions` variables, existing components of the Brand guide page and the #50 editor
and #52 save-status frames). Exports go to `.orchestrator/features/editor-focus-mode-and-50-page-performanc/design/`
(PNG per frame and theme, plus `ux-notes.md` from ux and `ui-notes.md` from ui). Any new asset (icon) goes under
`brand/`.

## What the user must feel

« Only my text. » A long hearing preparation or minutes, full screen, a calm centred column in Newsreader, nothing
moving while typing. Getting in and out is instant and safe: nothing typed is ever lost, the caret is where it was.

## Elements

1. **Entry point on the long-document editor** (variant `document` only, never on compact fields): a quiet icon button
   near the editor's top-right, next to the save status (#52 placement). Tooltip: label + shortcut keycap `⇧⌘↩`
   (reuse the shell's `Keycap`). Proposed label: « Mode concentration ». States: idle, hover, focus-visible, pressed,
   disabled (read-only editor still allows reading in focus mode — ux decides whether the button shows when
   `readOnly`).
2. **Focus mode layout**: full screen (native macOS full screen of the main window, see spec decision 1), app chrome
   (sidebar, toolbar) hidden; centred reading column, Newsreader, comfortable measure (~66–72 characters, ux/ui fix it
   in `ch`), generous vertical rhythm; editor side menu / slash menu / toolbar keep working.
3. **Minimal top bar**: document title (one line, truncated), save status (same component and states as #52), exit
   button (« Quitter le mode concentration », with `Échap` / `⇧⌘↩` in its tooltip). Room for the traffic lights when
   the window is not in native full screen (fallback layout; traffic lights at x 16, y 20).
4. **Hover-revealed chrome**: the top bar fades out once the user types, comes back on pointer movement near the top
   edge, on hover, and when keyboard focus enters it. ux fixes: delay before hiding, reveal zone height, fade duration
   (token `motion.duration`, 150 ms), what happens while a notice (#52 conflict / paste notice) is shown (it must stay
   visible).
5. **Reduced motion**: no fade or slide (instant). Frames: one showing the reduced-motion transition spec (static
   annotation is fine).
6. **Larger text size**: one frame with the column at a larger text size (measure in `ch`, so it scales).

## Behaviour to specify (ux)

- Enter: button, `⇧⌘↩`. Exit: exit button, `⇧⌘↩`, `Échap` (rules in spec decision 4: menus/popovers/IME first).
- Focus after enter/exit: back in the editor at the same selection.
- What the user sees if native full screen is refused (fallback: same layout inside the window).
- Leaving native full screen by the green button / `⌃⌘F` while in focus mode: focus mode stays (in-window layout).
- VoiceOver: announcement copy on enter and leave; landmark/role of the focus layer; chrome hidden from the AT tree.
- Interaction with modals opened over focus mode (`⌘K` palette, `⌘,` settings): they open above; focus returns to the
  editor when they close.
- Decision 1 check: confirm native full screen (or argue for the in-window overlay only).

## Frames (ui)

Light + dark for each:
- Long-document editor with the entry button (idle, hover with tooltip, focus-visible).
- Focus mode, top bar visible (status « Enregistré »), and top bar hidden while typing.
- Focus mode with a notice shown, fallback (not native full screen, traffic lights visible), larger text size.
- Transition / reduced-motion annotation.

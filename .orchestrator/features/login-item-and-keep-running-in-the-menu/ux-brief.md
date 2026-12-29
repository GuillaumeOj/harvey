# UX brief — Réglages › Démarrage and the menu bar menu (#47)

Read `spec.md` (decisions 1, 5, 8, 11) and `api-contract.md` first. Write `design/login-item-ux.md`, then hand off
to `ui`. Match the #42 / #43 / #44 settings conventions (`SettingGroup`, `SettingRow`, help text, inline errors,
French typography: espaces insécables, « », …).

## What the user needs to understand

Harvey stays open in the menu bar after its window is closed, and opens at login, so that agenda changes waiting to
be sent to Calendar and the automatic backups happen even when the window is not on screen. Quitting (⌘Q or
« Quitter Harvey ») stops them until the next launch. Keep it short and non-technical: no « SMAppService », no
« login item » in the UI.

## Réglages › Démarrage — one group, states to specify

Row « Ouvrir Harvey à la connexion » with a switch, plus help text explaining why Harvey keeps running (sync with
the agenda, backups) and that closing the window keeps Harvey in the menu bar; quitting stops it.

States (one frame each, light and dark):
1. **Enabled** — switch on.
2. **Disabled** — switch off (`not_registered`).
3. **Requires approval** — switch on (registered) with an inline notice: macOS waits for the user's approval in
   Réglages Système › Général › Ouverture, and a secondary button « Ouvrir les Réglages Système ». Not styled as an
   error. Say what happens after approval (the section updates when the user comes back).
4. **Error** — `login_item_failed` after a toggle, and the `not_found` status: inline error under the row, switch
   back to the real state, and a way out (retry by toggling, or the System Settings button). Write the copy.
5. **Unavailable** — dev build or not in /Applications: switch disabled, text « Disponible uniquement pour
   l'application installée » (say where: dans le dossier Applications).
6. **Busy** — while `login_item_set` runs: switch disabled, no spinner flash under ~300 ms.
7. **Loading** and **read error** — reuse the #42 section patterns.

Also specify: keyboard (switch and button reachable, Space toggles), VoiceOver labels and how the requires-approval
notice is announced (live region on change), what happens on window focus (silent refresh; no flicker), and that
maintenance mode does **not** disable this section.

No « Garder Harvey actif… » toggle (spec decision 1): its explanation is part of the help text above.

## Menu bar (native, for reference frames)

Template icon `brand/icon/menubar/harvey-menubarTemplate(@2x).png` in a light and a dark menu bar (Tahoe
translucent bar), and the open native menu: « Ouvrir Harvey », « Réglages… », separator, « Quitter Harvey ». The
labels are fixed (they ship in Rust); confirm them or flag a problem. Native NSMenu: no custom styling, the frames
only show placement and wording. Note what #86 will add (timer section above) so the order leaves room for it.

## Frames for `ui`

List every frame `ui` must produce with its file name (`login-item-NN-<state>-{light,dark}.png`), the settings
window at its default size and at its minimum width, and the two menu bar frames.

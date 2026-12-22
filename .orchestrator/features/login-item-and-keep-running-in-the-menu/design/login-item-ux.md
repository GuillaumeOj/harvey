# Réglages › Démarrage and the menu bar menu: states, copy, behaviour (#47)

Input to `ui` (frames) and `front` (behaviour and strings). Sources: `ux-brief.md`, `spec.md` (decisions 1, 5, 8, 11),
`api-contract.md`, `settings-ux.md` of #42 (rows, groups, autosave, loading, error, keyboard). The #42 rules apply
unless this document says otherwise. No « Garder Harvey actif… » toggle (spec decision 1).

## 1. Layout

Section `startup`, `interactive: true`, inside the #42 panel (column 600 px max). Top to bottom:

1. **Intro** (one wrapping paragraph, `corps`, muted, as in Général): what closing and quitting do. It sits outside the
   card because it is true whether the switch is on or off.
2. **One group**, no title, `ariaLabel` « Ouverture de Harvey », with **one row**:
   - line 1: label « Ouvrir Harvey à la connexion » and its help text on the left, the switch on the right
     (as a `SettingRow` with `controlKind="toggle"`: the switch never drops under the label);
   - under it, only in some states, a **status block** across the full width of the row (8 px above it): notice, error
     or unavailable text, with its button. Text first, button under it, both left-aligned.

The row is not a `SettingRow` (that one is bound to a settings key); it reuses `ROW_BASE` and `SettingGroup`. Do not
copy its « Enregistré » slot, saved timers or inline error: extract them from `SettingRow.tsx` and use them in both.

## 2. States

« Switch » is its position. It only ever shows the last status read: **no optimistic update**.

| # | State | When | Switch | Under the row |
|---|-------|------|--------|---------------|
| 1 | Enabled | `enabled` | on | nothing |
| 2 | Disabled | `not_registered`, or `not_found` other than in 4b (macOS may report it for an item that is simply not registered) | off | nothing |
| 3 | Requires approval | `requires_approval` | **on**, usable (turning it off unregisters) | notice + button |
| 4a | Change failed | `login_item_set` returns `login_item_failed` | the status read again after the failure, usable | error + button |
| 4b | Not found | turning the switch **on** ends in `not_found` | off, usable (turning it on retries) | error + button |
| 5 | Unavailable | `unavailable` | off, `aria-disabled` | neutral text, no button |
| 6 | Busy | `login_item_set` running | previous position, locked | see §2.1 |
| 7 | Loading | first read pending | — | intro + one #42 `SkeletonRow` in the group |
| 8 | Read error | first read failed | — | the #42 error block (« Réessayer ») replaces the section, intro included |

**Notice (3)** is not an error: warning tint as the maintenance banner (`--statut-attention-fond` and its border),
`info` icon 16 px in `--statut-attention`, title in `corps-fort`, body in `corps`, foreground text. The secondary
(`outline`) button « Ouvrir les Réglages Système » is inside the tinted block. Share the notice markup with
`MaintenanceBanner` (`SettingsApp.tsx`) instead of copying it.

**Errors (4a, 4b)** use the #42 inline error look (`circle-alert` 14 px, 12 px `--destructive` text), left-aligned
across the row, then the same `outline` button. The switch gets no invalid border: nothing typed is wrong.

**Unavailable (5)**: 12 px muted text, no icon, no tint.

**Read error (8)** is the existing `SectionBoundary` / `ReadError` (`sections/ReadError.tsx`), reached with
`throwOnError: showsErrorBlock` (`loading.ts`) while there is no data yet. Do not render `ReadError` by hand.

**Only one block shows.** After a failed change (4a), a `not_found` status adds no text. Exception: if the status is still
`requires_approval` after a failure, the notice stays, the error line goes under it, and there is one button only.

### 2.1 Saving, busy and « Enregistré »

- On click or `Space` the call starts. The switch keeps its position and ignores further input.
- Lock it with `aria-disabled="true"` (not the native `disabled` attribute, which would drop keyboard focus).
- **Before 300 ms: no visual change.** After 300 ms: disabled opacity on the switch, and « Modification… » (12 px,
  muted) in the « Enregistré » slot left of the switch. No spinner.
- Success where the result matches the request (`true` → `enabled`, `false` → `not_registered`): the #42
  « Enregistré » (2 s, then fade) and the announcement « Ouvrir Harvey à la connexion : enregistré ».
- `true` → `requires_approval`: success, but no « Enregistré »; the notice is the feedback.
- `false` → `not_found`: success too, state 2 with « Enregistré » and its announcement.
- `true` → `not_found`: state 4b. `unavailable`: state 5. Any other mismatch: show the 4a error.
- A starting change clears the previous error and « Enregistré ».
- Errors other than `login_item_failed` use the catalog message of their kind (`formatAppError`), same place and button.

### 2.2 How an error goes away

It stays until the next change of the switch, a re-read that returns a different status, or leaving the section. It is
**not** cleared on blur (unlike a `SettingRow`): the button sends the user to another app and the message must still be
there when they come back.

## 3. Focus refresh

- On mount and on every `window` `focus` event, read `login_item_status` again. Follow `useDashboardFocusRefresh`
  (`features/dashboard/query.ts`), sharing the hook rather than writing another listener; the query library's default
  focus refetch is off in this app (`lib/query/client.ts`).
- Silent: keep showing the current state while reading. No skeleton, no dimming, no « Enregistré ». Same status:
  nothing moves, nothing is announced.
- A failed re-read keeps the last state and says nothing.
- While busy (§2.1), ignore focus reads; a read that started before a change must not overwrite its result.
- Keyboard focus stays where it was. If the focused button disappears (approval granted), move focus to the switch.

## 4. Maintenance

Nothing here writes to the database: **the section stays enabled** in maintenance, including the button. The shared
#42 banner still shows above it.

## 5. Keyboard

| Keys | Action |
|------|--------|
| `Tab` / `⇧Tab` | Section list → switch → « Ouvrir les Réglages Système » (when shown). Read error: list → « Réessayer ». |
| `Space` / `↩` | Toggles the switch, or activates the button. Nothing while busy or unavailable. |
| `Échap` | Nothing. |

The switch stays in the tab order when busy or unavailable, so its state and the reason can be read. Full `--ring`
focus, keyboard only. No new shortcut.

## 6. VoiceOver

| Element | Role | Name | Description (`aria-describedby`) |
|---------|------|------|----------------------------------|
| Group | `group` | « Ouverture de Harvey » | — |
| Switch | `switch`, `aria-checked` | « Ouvrir Harvey à la connexion » (its `<label>`) | help text, then the visible status block (title and body, not the button) |
| Button | `button` | « Ouvrir les Réglages Système » | — |
| Icons | `aria-hidden` | — | — |

Example: « Ouvrir Harvey à la connexion, activé, commutateur », then the help and notice.

Announcements go through the window's existing polite live region (`useAnnounce`), because a block inserted together
with its own live role is often not read. Announce **only on a change**, never on the first load:

| Change (after a toggle or a focus read) | Announced |
|------------------------------------------|-----------|
| Toggle succeeded (§2.1) | « Ouvrir Harvey à la connexion : enregistré » |
| Now `requires_approval` | notice title, then body |
| Now `enabled` after a focus read | « Harvey s’ouvrira à la connexion. » |
| Now `not_registered` or `not_found` after a focus read (a move between these two is not announced) | « Harvey ne s’ouvrira pas à la connexion. » |
| Turning on ended in `not_found` (4b) | the `not_found` message |

A failed change is not sent to that region: its error line has `role="alert"`.

## 7. Narrow width and larger text

- Minimum window 640 × 460 (column 368 px: 640 − 224 sidebar − 2 × 24): the intro and help wrap; the switch stays
  top right; the status block is full width; the button keeps its label on one line. The body scrolls if needed.
- 150 % and 200 % text: same rules, everything wraps, nothing truncates; the button label may wrap at 200 %. No
  dedicated frame (#42 covers the pattern).
- Reduced motion: « Enregistré » without fade, static skeleton.

## 8. Strings

Vouvoiement, no exclamation mark. In `fr.json`: U+00A0 before `:` `;` `?` `!` and inside « », `’` U+2019, `…` U+2026,
U+00A0 around `›`, and U+00A0 between « Réglages » and « Système » in every string (tables show normal spaces). No
space in « ⌘Q », like « ⌘K » elsewhere in the app.

| Key | French |
|-----|--------|
| `settings.startup.intro` | Fermer la fenêtre ne quitte pas Harvey : il reste dans la barre des menus pour envoyer à Calendrier les modifications d’agenda en attente et faire les sauvegardes automatiques. Quitter Harvey (⌘Q) les interrompt jusqu’au prochain lancement. |
| `settings.startup.group` | Ouverture de Harvey |
| `settings.startup.login.label` | Ouvrir Harvey à la connexion |
| `settings.startup.login.help` | Harvey s’ouvre tout seul quand vous ouvrez votre session sur ce Mac. |
| `settings.startup.busy` | Modification… |
| `settings.startup.approval.title` | En attente de votre autorisation |
| `settings.startup.approval.body` | Autorisez Harvey dans Réglages Système › Général › Ouverture. Cette page se mettra à jour à votre retour. |
| `settings.startup.open_settings` | Ouvrir les Réglages Système |
| `error.login_item_failed` | macOS n’a pas pu modifier ce réglage. Réessayez, ou passez par les Réglages Système. |
| `settings.startup.not_found` | macOS ne parvient pas à vérifier l’ouverture de Harvey à la connexion. Activez l’interrupteur pour réessayer. Si le problème persiste, quittez puis rouvrez Harvey. |
| `settings.startup.unavailable` | Disponible uniquement pour l’application installée dans le dossier Applications. |
| `settings.startup.announce.enabled` | Harvey s’ouvrira à la connexion. |
| `settings.startup.announce.disabled` | Harvey ne s’ouvrira pas à la connexion. |

Reused unchanged: `settings.section.startup`, `settings.saved`, `settings.saved_announce`, `settings.a11y.loading`,
`settings.error.title`, `settings.error.read_storage`, `settings.error.read_internal`, `settings.error.retry`, `error.*`.

macOS names the pane « Ouverture » on macOS 14 and « Ouverture et extensions » on later versions. « Ouverture » is
kept: it matches both, and the button opens the pane directly.

## 9. Menu bar (native)

Wording **confirmed**, no change:

| Order | Item | Id | Action |
|-------|------|----|--------|
| 1 | Ouvrir Harvey | `tray.open` | shows and focuses the main window |
| 2 | Réglages… (U+2026) | `tray.settings` | opens or focuses the settings window |
| — | separator | | |
| 3 | Quitter Harvey | `tray.quit` | the quit path of decision 4 |

- Native `NSMenu`: no icons, no keyboard equivalents shown, no custom styling. A click on the icon opens the menu.
- Tooltip and accessible name of the status item: « Harvey » (check with VoiceOver in the manual checklist).
- Icon: `harvey-menubarTemplate@2x.png` (36 × 36 px, shown at 18 pt) as a template image; macOS tints it. No title.
- #86 inserts its timer section **above** « Ouvrir Harvey », followed by a separator. The three items keep their order
  at the bottom.

## 10. Frames for `ui`

Page `Settings · Démarrage` of `Harvey.figcraft`. Each frame in light **and** dark; export to this folder as
`<name>-light.png` and `<name>-dark.png`. Window frames are the whole settings window, « Démarrage » selected.

| Name | Size | Content |
|------|------|---------|
| `login-item-01-enabled` | 760 × 540 | switch on |
| `login-item-02-disabled` | 760 × 540 | switch off |
| `login-item-03-requires-approval` | 760 × 540 | switch on, notice and button |
| `login-item-04a-error-change-failed` | 760 × 540 | switch off, `error.login_item_failed`, button |
| `login-item-04b-error-not-found` | 760 × 540 | after turning the switch on: switch off, `not_found` text, button |
| `login-item-05-unavailable` | 760 × 540 | switch off and disabled, neutral text |
| `login-item-06a-busy` | 760 × 540 | after 300 ms: dimmed switch, « Modification… » |
| `login-item-06b-saved` | 760 × 540 | switch on, « Enregistré » |
| `login-item-07-loading` | 760 × 540 | intro + skeleton row |
| `login-item-08-read-error` | 760 × 540 | error block, « Réessayer » |
| `login-item-09-minimum-640` | 640 × 460 | the requires-approval state (longest content) |
| `login-item-10-menu-bar-icon` | strip | the template icon in a light bar (`-light`) and a dark bar (`-dark`), Tahoe translucent, among other status items |
| `login-item-11-menu-open` | menu | the open menu under the icon, light and dark |

13 frames, 26 PNG files. 10 and 11 are the two menu bar frames.

# Réglages › Démarrage and the menu bar menu: hi-fi frames (#47)

Spec: [`login-item-ux.md`](login-item-ux.md). It wins on behaviour and strings; this file covers the look.

## Source file

Shared Drive file `Harvey.figcraft`, page **Settings · Démarrage** (after « Settings · Listes de choix »). Light on
the left, dark on the right. The window frames use the `Harvey · Couleurs` variables (dark is the variable mode, not
copied colours) and instances of the **Components** page masters. The PNGs are 2x exports.

## Files

Each name has a `-light.png` and a `-dark.png`.

| File | Shows |
|---|---|
| `login-item-01-enabled` | Switch on |
| `login-item-02-disabled` | Switch off |
| `login-item-03-requires-approval` | Switch on, notice and button |
| `login-item-04a-error-change-failed` | `error.login_item_failed`, button |
| `login-item-04b-error-not-found` | `not_found` text, button |
| `login-item-05-unavailable` | Switch off and locked, neutral text |
| `login-item-06a-busy` | After 300 ms, turning on: previous position dimmed, « Modification… » |
| `login-item-06b-saved` | Switch on, « Enregistré » |
| `login-item-07-loading` | Intro and one skeleton row |
| `login-item-08-read-error` | #42 error block (Storage), no intro |
| `login-item-09-minimum-640` | 640 × 460, requires approval: everything fits without scrolling |
| `login-item-10-menu-bar-icon` | Template icon in a light and a dark menu bar |
| `login-item-11-menu-open` | Open native menu under the icon |

## Element → token or class

The window, section list, header and column are those of the
[#42 README](../../settings-window-sections-skeleton-own-ca/design/README.md), unchanged.

| Element | Figcraft | Classes / tokens |
|---|---|---|
| Intro | text | `corps text-muted-foreground`, 16 above the card |
| Card | frame | `SettingGroup` with `ariaLabel`, no title: `rounded-(--rayon-moyen) border border-border bg-card` |
| Row | `Settings / Row` (toggle) | `ROW_BASE`; its `gap-y-2` gives the 8 above the status block |
| Label | | `corps-fort text-foreground` |
| Help | | `mt-0.5 text-[0.75rem]/[1rem] text-muted-foreground` |
| Switch | `Control / Toggle` | 36 × 20; on `bg-primary`, off `bg-input`, knob `bg-card` |
| Switch, busy or unavailable | `State=disabled` | `opacity-50`, from `aria-disabled` (not `disabled`) |
| « Enregistré » | `Settings / Saved feedback` | as `SettingRow`: `check` 14 `text-statut-succes`, 12 left of the switch |
| « Modification… » | same master, check hidden | same slot and text classes, no icon |
| Status block | frame | full width (`basis-full`), column, `items-start`, 12 (`gap-3`) between text and button |
| Notice | frame | `flex gap-2.5 rounded-(--rayon-moyen) border p-3 border-statut-attention/35 bg-statut-attention-fond`, as `MaintenanceBanner` without its `mb-6` |
| Notice icon | `Icon / info` | 16, `mt-px text-statut-attention` |
| Notice title, body | text | `corps-fort`, `corps`, both `text-foreground` |
| Notice button | `Button / Secondary` (hug) | `Button variant="outline"`, 12 (`mt-3`) under the body, aligned with the text, not the icon |
| Error (04a, 04b) | `Settings / Inline error` | `flex items-start gap-1.5 text-[0.75rem]/[1rem] text-destructive`, left-aligned, no max width |
| Error icon | `Icon / circle-alert` | 14, `mt-px` |
| Error button | `Button / Secondary` (hug) | `Button variant="outline"`, aligned with the icon (row's left edge) |
| Unavailable text | text | `text-[0.75rem]/[1rem] text-muted-foreground` |
| Loading | `Settings / Row` (loading) | `SkeletonRow` in the group |
| Read error | `Settings / Placeholder` (error) | `ReadError`, through `SectionBoundary` |

Icons: Lucide, stroke 1.5, `aria-hidden`. No new token.

## Contrast (WCAG 2 AA)

Computed from the variable values. Text needs 4.5, icons and control edges 3.

| Pair | Foreground / background | Light | Dark | Need |
|---|---|---|---|---|
| Intro | `texte/secondaire` / `surface/fond` | 5.94 | 7.08 | 4.5 |
| h1 | `texte/principal` / `surface/fond` | 14.93 | 14.77 | 4.5 |
| Selected section, label and icon | `marque/primaire-teinte-texte` / `marque/primaire-teinte` | 9.38 | 9.36 | 4.5 |
| Row label, button label | `texte/principal` / `surface/surface` | 16.68 | 13.56 | 4.5 |
| Help, unavailable, « Modification… », « Enregistré » | `texte/secondaire` / `surface/surface` | 6.64 | 6.50 | 4.5 |
| Error text and icon | `statut/erreur` / `surface/surface` | 6.25 | 7.35 | 4.5 |
| Notice title and body | `texte/principal` / `statut/attention-fond` | 13.96 | 12.18 | 4.5 |
| Notice icon | `statut/attention` / `statut/attention-fond` | 4.66 | 7.38 | 3 |
| « Enregistré » check | `statut/succes` / `surface/surface` | 5.56 | 7.90 | 3 |
| Switch on: track / card, knob / track | `marque/primaire`, `surface/surface` | 10.20 | 7.40 | 3 |
| Switch off: track / card, knob / track | `surface/bordure-controle`, `surface/surface` | 3.89 | 4.26 | 3 |
| Button border on the card | `surface/bordure-controle` / `surface/surface` | 3.89 | 4.26 | 3 |
| Button border on the notice | `surface/bordure-controle` / `statut/attention-fond` | 3.25 | 3.82 | 3 |
| Focus ring on the card | `marque/accent` / `surface/surface` | 5.89 | 7.71 | 3 |
| Focus ring on the notice | `marque/accent` / `statut/attention-fond` | 4.93 | 6.92 | 3 |
| Read error icon | `statut/erreur` / `surface/fond` | 5.59 | 8.01 | 3 |
| Locked switch (50 %) | | 1.81 | 2.05 | exempt (inactive control) |
| Notice border (35 %) on the card | | 1.66 | 2.17 | exempt (decorative) |

The menu bar and its menu are drawn by macOS and are not in the table.

## Menu bar frames: reference only

macOS draws the bar and the menu; nothing in 10 and 11 is to be styled in code. They show placement, order and wording.

- The icon is `harvey-menubarTemplate@2x.png` at 18 pt. The white one on the dark bar is the same file inverted, as
  macOS does with a template image; no white asset ships.
- Approximations: colours are raw values, text is Inter instead of San Francisco, and the search and Control Centre
  items are Lucide stand-ins.

## Deviations from the UX spec

None in content or behaviour. Two choices the spec left open:

- 12 between the text and its button, in the notice and under the errors.
- The notice keeps the banner's radius (10) inside the card, so its markup can be shared.

The `Settings / Banner` master has 16 side padding and 2 between title and body. The shipped `MaintenanceBanner` has 12
and 0; the notice follows the code.

## Open points

1. **« ⌘ Q »**: drawn with the no-break space the spec asks for. macOS writes « ⌘Q » without a space; I suggest
   dropping it.
2. **« Réglages Système »** breaks between its two words at 640. A no-break space there would keep the name whole.
3. **Notice master**: the notice is built on this page (frames 03 and 09), because this task was limited to its own
   page. If it is reused, it should become a variant with a button of `Settings / Banner` on the Components page.

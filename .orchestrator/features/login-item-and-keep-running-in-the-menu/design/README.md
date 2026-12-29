# Réglages › Démarrage and the menu bar menu: hi-fi frames (#47)

Spec: [`login-item-ux.md`](login-item-ux.md). It wins on behaviour and strings; this file covers the look.

## Source file

Shared Drive file `Harvey.figcraft`, page **Settings · Démarrage** (after « Settings · Listes de choix »). Light on
the left, dark on the right. The window frames use the `Harvey · Couleurs` variables (dark is the variable mode, not
copied colours) and instances of the **Components** page masters. The PNGs are 2x exports.

## Files

The 13 frames are listed in [UX §10](login-item-ux.md#10-frames-for-ui). Each has a `-light.png` and a `-dark.png`.
At 640 × 460 the longest state (09) fits without scrolling.

## Element → component, token or class

The window, section list, header, column, intro, card, row label and help text are those of the
[#42 README](../../settings-window-sections-skeleton-own-ca/design/README.md), unchanged. The card is a `SettingGroup`
with an `ariaLabel`, the row uses `ROW_BASE` (its `gap-y-2` gives the 8 above the status block).

| Element | Figcraft | In code |
|---|---|---|
| Label column | | `min-w-0 flex-1` (note 1) |
| Switch column | | `relative ml-auto shrink-0 self-start`, as wide as the switch (note 1) |
| Switch | `Control / Toggle` | `Switch` (`components/ui/switch.tsx`), size as shipped: 32 × 18 (note 2) |
| Switch, busy after 300 ms or unavailable | `State=disabled` | `opacity-50 cursor-not-allowed`, set by the state, not by `disabled:` or `aria-disabled:` (note 3) |
| « Enregistré » | `Settings / Saved feedback` | extracted from `SettingRow`; 12 left of the switch, at 640 too (note 4) |
| « Modification… » | same master, check hidden | same slot, without the icon |
| Status block | frame | `basis-full`, column, `items-start`, `gap-3` between text and button |
| Notice (03, 09) | frame | box, icon and text extracted from `MaintenanceBanner`; its `mb-6` and live region stay with the banner. Tone attention, icon `info` |
| Notice button | `Button / Secondary` (hug) | `<button>` with `ON_TINT_SECONDARY_BUTTON` (`ui-kit/buttons.ts`), `mt-3`, aligned with the text, not the icon (note 5) |
| Error (04a, 04b) | `Settings / Inline error` | extracted from `SettingRow`; here left-aligned, no max width |
| Error button | `Button / Secondary` (hug) | `Button variant="outline"` with `SECONDARY_BUTTON` (`ui-kit/buttons.ts`), at the row's left edge (note 5) |
| Unavailable text | text | same classes as the help text |
| Loading | `Settings / Row` (loading) | `SkeletonRow` in the group |
| Read error | `Settings / Placeholder` (error) | `ReadError`, through `SectionBoundary` |

Icons: Lucide, stroke 1.5, `aria-hidden`. No new token.

Notes:

1. `SettingRow`'s 160 px label minimum and 128 px control column suit fields. On a toggle row they wrap the help at 760,
   push « Enregistré » away from the switch and drop the switch under the label in larger text. If the row layout is
   shared with `SettingRow`, apply them only when `controlKind` is `field`.
2. The frames use the #42 master, 36 × 20. The app's `Switch` wins, so this toggle matches the others.
3. The lock sets `aria-disabled` as soon as the call starts (UX §2.1), so `aria-disabled:` would dim at once.
4. `SettingRow` applies its `@max-[25.5rem]:` classes to every row. On a toggle row they put « Enregistré » across the
   card's top edge: keep them for fields only. When larger text leaves no room, it goes under the switch,
   right-aligned (#42 UX §3.2).
5. Both buttons need `h-auto min-h-(--coque-controle) py-[0.375rem] max-w-full whitespace-normal`, so the label can wrap at 200 %
   (UX §7). One shared constant in `ui-kit/buttons.ts` avoids writing it twice.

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

## Choices and deviations

No deviation from the UX spec in content or behaviour.

- The switch is drawn 4 px wider and 2 px taller than the app's (note 2).
- The notice keeps the banner's radius (10) inside the card, so the markup can be shared. Its padding is 12 with no gap
  between title and body, as in the shipped `MaintenanceBanner` (the `Settings / Banner` master has 16 and 2).
- The notice is built on this page, not as a master. A `Settings / Banner` variant with a button is not part of this
  task (settled with the lead).

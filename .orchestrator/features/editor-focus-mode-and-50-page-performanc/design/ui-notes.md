# UI notes — Editor focus mode (#53)

Hi-fi for `design/ux-notes.md` §9. The frames are on the page **« Focus mode (#53) · hi-fi »** of the shared
`Harvey.figcraft` (Google Drive). It sits right after « Autosave (#52) · hi-fi ». Light frames are at x = 0 and dark
frames at x = 1800. Each dark frame is the same build as its light one, with the `Harvey · Couleurs` mode set to
« Sombre ». Every colour, radius and gap is bound to a `Harvey · Couleurs` / `Harvey · Dimensions` variable. Exports
are 2× PNGs, except `focus-large-text-*`, which is 4× (see that frame). Purple (dashed outlines, purple text) is
annotation, not UI.

| Frame | PNG |
| --- | --- |
| Entry button in the status row: idle, hover + tooltip, focus-visible + tooltip, pressed, disabled editor, read-only | `entry-button-{light,dark}.png` |
| Focus mode, native full screen 1440 × 900, bar visible, typing | `focus-bar-visible-{light,dark}.png` |
| Same, bar hidden while typing (text and column unchanged), reveal zone annotated | `focus-bar-hidden-{light,dark}.png` |
| Bar revealed by hover, exit button hover + tooltip | `focus-bar-hover-{light,dark}.png` |
| #52 reloaded notice pinned under the bar, note scrolled | `focus-notice-{light,dark}.png` |
| Fallback: window not in full screen, traffic lights, title offset 88 | `focus-fallback-{light,dark}.png` |
| Larger text, 200 % (title truncates) | `focus-large-text-{light,dark}.png` |
| Motion and timing annotation: 150 ms fade, reduced motion, timing table of ux-notes §3 | `focus-motion-{light,dark}.png` |

## Changes to ux-notes

These points of ui-notes override ux-notes. Front follows ui-notes on them:

1. The measure is `50ch`, not `68ch` (below).
2. Tooltip chords (`⇧⌘↩`, `Échap`) are plain-text spans, not `Keycap` chips (ux-notes §1, §2 exit tooltip, §6, §8,
   §9; see « Entry button »).
3. Pressed fill: `color-mix(in srgb, var(--texte-principal) 8%, var(--marque-accent-teinte))`, not the 80 % opacity
   fallback of ux-notes §1 (see « Components »).
4. Notice sticky offset: the bar height **plus** `--espace-2`, not the bar height alone (ux-notes §3; see « Focus
   layer »).

### The measure is `50ch`, not `68ch`

ux-brief asks for ~66–72 characters and lets ux/ui fix the value in `ch`. Measured on the shipped font
(`Newsreader[opsz,wght].ttf`): the « 0 » advances **0.55 em**, so `1ch` = 9.9 px at 18 px. Average running French text
is ~7.2 px a character. So `68ch` = 673 px ≈ **94 characters**, which is the #50 column (680) again. **`50ch`** = 495 px
gives **≈ 69 characters** a line; the frames show 60–72 on real lines. It is still in `ch`, so it scales with the text
size.

```css
width: min(50ch, 100% - 2 * var(--espace-8));   /* of the note body font, Newsreader --texte-note-corps-* */
--texte-note-corps-largeur-max: none;           /* as ux-notes §2 */
```

`ch` resolves against the font of the element it is set on, so put this width on an element that has the note body
font (`.bn-editor`, which already has `@apply note-corps` in `theme.css`), not on the layer or a wrapper in the UI font
(Inter), whose `ch` is different.

Apart from the four points above, ux-notes stands. Front: use `50ch` wherever ux-notes says `68ch`.

## Components (Components page)

The masters live on the Components page. The frames use instances only.

- **New `Icon button / Ghost 28`** (section « Controls », next to Keycap). It is a variant set, `State` = `rest |
  hover | focus | pressed | disabled`. It is 28 × 28 with `--rayon-petit`, and holds a lucide icon 16 instance that
  you swap per use.
  - **rest**: no fill, icon `--texte-secondaire`.
  - **hover**: fill `--marque-accent-teinte`, icon `--texte-principal`.
  - **pressed**: hover plus an 8 % `--texte-principal` layer on top. There is no pressed token for `accent-teinte`.
    In CSS: `background: color-mix(in srgb, var(--texte-principal) 8%, var(--marque-accent-teinte))`.
  - **focus**: a 2 px `--ring` (`marque/accent`) at a 2 px offset, radius 10.
  - **disabled**: 60 % opacity.

  In code, add it next to `SMALL_ICON_BUTTON` as one kit constant (for example `GHOST_ICON_BUTTON`, `size-7`), not as
  one-off classes on the two buttons.
- **New Lucide masters** in « Icons · Lucide »: `maximize-2` (entry) and `minimize-2` (exit). They come from
  lucide-react 1.82.0 and are not redrawn: 16 × 16, stroke 1.5, stroke bound to `texte/secondaire`. **No file goes
  under `brand/`.** The brand icon set is Lucide, imported from `lucide-react` (`Maximize2`, `Minimize2`). `brand/`
  holds only the empty-state illustrations and the app icon, so these icons are not copied there.
- **Reused unchanged**: `Editor / Save status` (`State=saved`), `Editor / Conflict notice` (`Tone=attention`) and the
  shell tooltip (`components/ui/tooltip.tsx`).

## Entry button

| | Value |
| --- | --- |
| Place | #52 status row (16 high), right of the save status, gap `--espace-2`, right edge = column edge |
| Size | 28 × 28 hit target in a 16 row: `margin-block: -6px` (`-my-1.5`), so the row and the title do not move |
| Icon | `maximize-2` 16, `--texte-secondaire` |
| Tooltip | shell `TooltipContent`, side bottom, 6 below the button, end-aligned: « Mode concentration » + chord `⇧⌘↩` |
| Disabled | 60 %, `aria-disabled`, `tabIndex=-1`, no tooltip |
| Read-only | the button as at rest, enabled. The status row is otherwise empty (idle). |

**Tooltip chords are text, not `Keycap` chips.** ux-notes asks for the `Keycap` component. The shell tooltip already
shows its chord as plain text in `--surface-bordure` (`<span className="text-border">` in `Sidebar.tsx`). A
`Keycap` (a `--surface-separateur` chip) on the inverse tooltip would look different from every other tooltip in the
app. For the exit tooltip, `Échap` and `⇧⌘↩` are two such spans with gap `--espace-2` between them. `Keycap` is still
used in the help sheet.

## Focus layer

| | Value |
| --- | --- |
| Layer | `position: fixed; inset: 0`, `--surface-fond`, scrolls itself; no card, no border. The `document` variant paints `.bn-container` in `--surface-surface` (`theme.css`): the layer overrides it to `--surface-fond` (or transparent), else the column shows as a white card |
| Column | `50ch` (above), centred, `padding-top` = bar height + `--espace-8`, `padding-bottom: 35vh`; #50 `document` block rhythm |
| Bar | `min-height: 3.25rem` (52), `--surface-fond`, 1 px `--surface-bordure` bottom, padding-inline `--espace-4` (fallback: left `5.5rem`) |
| Bar content | title `corps-fort` `--texte-principal`, `flex: 1`, one line, ellipsis · gap `--espace-4` · save status · gap `--espace-2` · exit button (Ghost 28, `minimize-2`) |
| Exit tooltip | below the button, end-aligned, 6 below it: « Quitter le mode concentration » + `Échap` + `⇧⌘↩` |
| Hidden bar | `opacity: 0; pointer-events: none`, `transition: opacity var(--duree) ease-out`; reduced motion: `transition: none` |
| Notice | #52 box unchanged, full column width, `position: sticky; top: calc(3.25rem + var(--espace-2))` |
| Fallback | bar `padding-left: 5.5rem`, `data-tauri-drag-region` on the bar's empty parts (not the buttons) |
| Larger text | all in rem / ch, so 200 % works like a ×2 zoom. The frame is drawn at 720 × 450 CSS px and exported ×4. The title truncates first. |

## Tokens

No new token and no new variable. These are used: `--surface-fond`, `--surface-surface`, `--surface-bordure`,
`--texte-principal`, `--texte-secondaire`, `--marque-accent`, `--marque-accent-teinte`, `--statut-attention` (with its
`-fond`, through the notice), `--rayon-petit`, `--rayon-grand`, `--espace-2`, `--espace-4` and `--espace-8`. The type
utilities are `corps-fort` (bar title, tooltip), `etiquette` (status) and `note-titre`, `note-titre-2`, `note-corps`
(content).

## Contrast (WCAG 2.2 AA), computed from the variables

| Use | Pair | Light | Dark | Needs |
| --- | --- | --- | --- | --- |
| Body text, bar title | `texte/principal` on `surface/fond` | 14.9:1 | 14.8:1 | 4.5 |
| Status label, icons at rest (bar) | `texte/secondaire` on `surface/fond` | 5.9:1 | 7.1:1 | 4.5 / 3 |
| Entry icon at rest (document) | `texte/secondaire` on `surface/surface` | 6.6:1 | 6.5:1 | 3 |
| Icon on hover | `texte/principal` on `marque/accent-teinte` | 13.7:1 | 11.2:1 | 3 |
| Icon pressed | `texte/principal` on the pressed fill | 11.8:1 | 9.0:1 | 3 |
| Focus ring | `marque/accent` on `surface/fond` / `surface/surface` | 5.3 / 5.9:1 | 8.4 / 7.7:1 | 3 |
| Tooltip label | `surface/fond` on `texte/principal` | 14.9:1 | 14.8:1 | 4.5 |
| Tooltip chord | `surface/bordure` on `texte/principal` | 11.0:1 | 10.8:1 | 4.5 |
| Disabled icon (60 %) | on `surface/surface` | 2.7:1 | 3.2:1 | exempt (disabled) |

The hover fill against the page (1.09 light, 1.31 dark) is not a contrast pair: the icon also changes colour.
Notices keep their #52 values.

# Export all data: hi-fi frames (#67)

Source: page **Settings · Backup** of the shared `Harvey.figcraft` (Google Drive), Settings window group. Light on the
left, dark on the right. The PNGs here are 2x exports of those frames. Behaviour, copy, focus and VoiceOver are in
[`export-ux.md`](export-ux.md); this file gives the look, and says where the frames depart from that spec.

## Files

Each file exists as `-light.png` and `-dark.png`. The window is 760 × 540 unless noted.

| File | Shows | UX spec |
| --- | --- | --- |
| `export-01-at-rest` | JSON selected. Also what shows behind the native panel and after a cancel | §2, §3, §9 |
| `export-02-csv-focus` | CSV selected, keyboard focus on its radio | §2 |
| `export-03-warning-icloud` | Dialog for iCloud Drive, initial focus on « Annuler » | §5 |
| `export-04-warning-synced` | Dialog for a synced Desktop or Documents folder | §5 |
| `export-05-progress` | After 400 ms: bar and count, controls inert | §6 |
| `export-06-done` | Success, row and table counts, « Afficher dans le Finder » | §7 |
| `export-07-reveal-not-found` | The file is gone; the section is scrolled to its end | §8 |
| `export-08a-error-not-writable` | A full window with an error | §8 |
| `export-08b-error-messages` | The five other messages. The grey captions name the error, they are not UI | §8 |
| `export-09-maintenance` | Banner on, controls disabled | §10 |
| `export-10-minimum-done` | 640 × 460, success scrolled into view | §11 |
| `export-11a-text-150-block`, `export-11b-text-200-block` | Larger text, whole section (taller than the window, which scrolls) | §11 |
| `export-11c-text-150-dialog`, `export-11d-text-200-dialog` | Larger text, dialog. At 200 % the text scrolls and the buttons stay | §11 |

## Departures from the UX spec

1. **Help and count text is not `legende`.** `legende` is the uppercase, letter-spaced 11 px group-title style. The
   option help, the row counts and the « introuvable » message use the 12/16 of `SettingRow`:
   `text-[0.75rem]/[1rem]`. It has no brand utility.
2. **Column width.** It is 488 px in the default window and 368 px at the minimum (24 px of padding on each side), not
   the 536 and 392 of the spec. At 200 % in the minimum window it is 144 px, not about 190 (not drawn): long words must
   break there, see « Larger text ».
3. **Inert controls are dimmed during progress** (50 %), from the moment the result area appears, not before: a short
   export and the open panel must not flash. The spec asks for `aria-disabled` and says nothing about the look.
4. **Full-width buttons start under 18rem of card width** (`@max-[18rem]`), a value the spec left open. The minimum
   window keeps normal buttons; 150 % and 200 % text get full-width ones.

Kept as proposed: 6 px bar, stacked dialog buttons, no title on errors. No copy was changed.

## Masters

On the **Components** page. Three are new, the rest existed. Layout frames are local to the page.

| Master | Status | Variants |
| --- | --- | --- |
| `Radio / Option` | new | `Value` on · off, `State` rest · focus · disabled, `Text size` 100 · 150 · 200 % (the nine used) |
| `Control / Progress bar` | new | none; the fill width is an override |
| `Icon / lock-open` | new | none |
| `Button / Secondary` (primary and secondary), `Settings / Banner`, `Settings / Sidebar item`, `Window / Traffic lights`, `Radio`, `Icon / check`, `Icon / circle-alert`, `Icon / wrench` | existing | |

Icons are Lucide 1.82.0 (`lucide-react`), stroke 1.5, not redrawn: `LockOpenIcon`, `CheckIcon`, `CircleAlertIcon`, with
`strokeWidth={1.5}` and `aria-hidden`.

## Element to token or class

`globals.css` resets Tailwind's type scale: `text-sm`, `text-xs` and `font-medium` produce nothing. Use the names below.
Sizes in rem follow the text size; `gap-*`, `px-*` and `p-*` steps are fixed px.

### Block

| Element | Classes / tokens |
| --- | --- |
| Group | `SettingGroup` with `title`, unchanged: `legende text-muted-foreground`, 8 above the card |
| Card | `rounded-(--rayon-moyen) border border-border bg-card divide-y divide-border` |
| Every row | `px-4 py-(--reglages-ligne-padding-y)`, the same 12 × 16 whatever it holds |
| Intro | `corps text-foreground` |
| « Format » | `corps-fort text-foreground`, 8 above the options |
| Options | `flex flex-col gap-2` |
| Option | `flex items-start gap-2`, no fixed height. The label and help are both clickable |
| Radio | `RadioGroupItem` (`size-(--kit-case)`), centred in a slot of one label line: `flex h-[1.125rem] items-center` |
| Option label | `corps text-foreground`, wraps |
| Option help | `text-[0.75rem]/[1rem] text-muted-foreground mt-0.5`, wraps |
| Note | `flex items-start gap-2`; icon `size-[1rem] shrink-0 text-statut-attention` in a one-line slot; text `corps text-foreground` |
| Footer | `flex justify-end`; button `PRIMARY_BUTTON`, `@max-[18rem]:w-full` |
| Focus ring | `FOCUS_RING` (`outline-2 outline-offset-2 outline-ring`) |
| Disabled or inert | `opacity-50` on the radio circles and on the button; labels, help and note unchanged |

`RadioGroupItem` has no disabled look yet: it needs `disabled:opacity-50`, as `Button` has. For the inert state, set
`opacity-50` from the « result area shows progress » state, **not** with an `aria-disabled:` variant: the controls are
`aria-disabled` as soon as the panel opens, and must not dim then (departure 3).

### Result area

One more row of the card, under the footer.

| Element | Classes / tokens |
| --- | --- |
| Progress | `flex flex-col gap-2`: title `corps-fort`, bar, count |
| Bar | track `h-[0.375rem] w-full overflow-hidden rounded-full bg-border`, fill `h-full rounded-full bg-primary` |
| Count | `text-[0.75rem]/[1rem] tabular-nums text-muted-foreground` |
| Done | `flex items-start gap-2`; `check` `size-[1rem] text-statut-succes`; title `corps-fort text-foreground` |
| Summary | `text-[0.75rem]/[1rem] text-muted-foreground mt-0.5` |
| « Afficher dans le Finder » | `SECONDARY_BUTTON`, 8 under the summary, aligned with the text, `@max-[18rem]:w-full` |
| « introuvable » | 6 under the button: `flex items-start gap-1.5 text-[0.75rem]/[1rem] text-destructive`, `circle-alert` `size-[0.875rem]`. Left-aligned, no max width |
| Error | `flex items-start gap-2`; `circle-alert` `size-[1rem] text-destructive`; text `corps text-foreground`; a second line is 2 below |

Numbers use the `fr-FR` formatter, whose thousands separator is the narrow no-break space (U+202F).

### Warning dialog

| Element | Classes / tokens |
| --- | --- |
| Overlay | `bg-translucide-voile`, over the whole window, section list included |
| Dialog | the `alert-dialog` primitive: `w-(--kit-confirmation-largeur) rounded-(--rayon-grand) border border-border bg-card p-6 gap-4 shadow-flottant` |
| Size limits | `max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)]` (today `max-w-[90vw]`, no max height) |
| Text part | title and paragraphs, `min-h-0 overflow-y-auto`, `gap-4` |
| Title | `titre-section text-foreground`, wraps |
| Paragraphs | `corps text-foreground`, `gap-2` |
| Buttons | `flex shrink-0 flex-col gap-2`, each `w-full`: `PRIMARY_BUTTON`, `SECONDARY_BUTTON`, `SECONDARY_BUTTON` |

None of the text part's content takes focus, so the keyboard could not scroll it: while it overflows, the text part
itself has `tabIndex={0}` and `FOCUS_RING`, and `↑` / `↓` scroll it. It is not a tab stop otherwise. Initial focus stays
on « Annuler ».

### Larger text

Buttons grow and wrap: `h-auto min-h-(--coque-controle) py-1.5 whitespace-normal` in place of the fixed height. At 100 % they
stay 32 px high.

The card and the dialog have `wrap-anywhere` (inherited by labels, texts and buttons): in the minimum window at 200 %,
« Exporter… » alone is wider than its button.

## Contrast (WCAG 2.2 AA)

Computed from `brand/generated/tokens.css`, rounded down. Text needs 4.5:1, a control or a meaningful icon 3:1.

| Text | Foreground | Background | Light | Dark | Needs |
| --- | --- | --- | --- | --- | --- |
| Intro, « Format », option labels, note, result titles, errors, dialog title and text | `--texte-principal` | `--surface-surface` | 16.68:1 ✓ | 13.56:1 ✓ | 4.5:1 |
| Option help, row counts | `--texte-secondaire` | `--surface-surface` | 6.63:1 ✓ | 6.50:1 ✓ | 4.5:1 |
| Group title | `--texte-secondaire` | `--surface-fond` | 5.94:1 ✓ | 7.08:1 ✓ | 4.5:1 |
| Section title « Sauvegarde » | `--texte-principal` | `--surface-fond` | 14.93:1 ✓ | 14.77:1 ✓ | 4.5:1 |
| Primary button label | `--marque-sur-primaire` | `--marque-primaire` | 10.20:1 ✓ | 8.12:1 ✓ | 4.5:1 |
| Secondary button label | `--texte-principal` | `--surface-surface` | 16.68:1 ✓ | 13.56:1 ✓ | 4.5:1 |
| Secondary button label, hover | `--texte-principal` | `--surface-separateur` | 13.42:1 ✓ | 12.09:1 ✓ | 4.5:1 |
| « introuvable » message | `--statut-erreur` | `--surface-surface` | 6.24:1 ✓ | 7.35:1 ✓ | 4.5:1 |
| Maintenance banner | `--texte-principal` | `--statut-attention-fond` | 13.96:1 ✓ | 12.17:1 ✓ | 4.5:1 |
| Selected section label | `--marque-primaire-teinte-texte` | `--marque-primaire-teinte` | 9.37:1 ✓ | 9.35:1 ✓ | 4.5:1 |

| Non-text | Foreground | Background | Light | Dark | Needs |
| --- | --- | --- | --- | --- | --- |
| Radio circle, off | `--surface-bordure-controle` | `--surface-surface` | 3.88:1 ✓ | 4.25:1 ✓ | 3:1 |
| Radio circle, on | `--marque-primaire` | `--surface-surface` | 10.20:1 ✓ | 7.39:1 ✓ | 3:1 |
| Radio dot | `--marque-sur-primaire` | `--marque-primaire` | 10.20:1 ✓ | 8.12:1 ✓ | 3:1 |
| Focus ring, card and dialog | `--marque-accent` | `--surface-surface` | 5.88:1 ✓ | 7.70:1 ✓ | 3:1 |
| Secondary button border | `--surface-bordure-controle` | `--surface-surface` | 3.88:1 ✓ | 4.25:1 ✓ | 3:1 |
| Primary button | `--marque-primaire` | `--surface-surface` | 10.20:1 ✓ | 7.39:1 ✓ | 3:1 |
| Progress fill on its track | `--marque-primaire` | `--surface-bordure` | 6.72:1 ✓ | 5.89:1 ✓ | 3:1 |
| `lock-open` icon | `--statut-attention` | `--surface-surface` | 5.57:1 ✓ | 8.21:1 ✓ | 3:1 |
| `check` icon | `--statut-succes` | `--surface-surface` | 5.56:1 ✓ | 7.90:1 ✓ | 3:1 |
| `circle-alert` icon | `--statut-erreur` | `--surface-surface` | 6.24:1 ✓ | 7.35:1 ✓ | 3:1 |
| `wrench` icon of the banner | `--statut-attention` | `--statut-attention-fond` | 4.66:1 ✓ | 7.37:1 ✓ | 3:1 |

Not held to a ratio: disabled controls (exempt), and the progress track, the card border and the hairlines, which are
decorative (1.51:1 light, 1.25:1 dark). The count line gives the progress in text.

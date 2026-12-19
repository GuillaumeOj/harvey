# UI notes — autosave status and conflict notices (#52)

Hi-fi for `design/ux-notes.md`. Frames are on the page **« Autosave (#52) · hi-fi »** of the shared
`Harvey.figcraft` (Google Drive), placed right after « Editor (#50) · hi-fi ». Light frames sit at x = 0, dark at
x = 1400. Each dark frame is a copy of the light one with the `Harvey · Couleurs` mode set to « Sombre ». Every
colour, radius and gap is bound to a `Harvey · Couleurs` / `Harvey · Dimensions` variable, so the two modes match
by construction. Exports are 2× PNGs in this folder.

| Frame | PNG |
| --- | --- |
| Save status, compact: the six states, plus paste notice + status and form error + status | `status-compact-{light,dark}.png` |
| Save status, document: the six states, top of the note | `status-document-{light,dark}.png` |
| Rebased notice: compact, document at the top, document scrolled (sticky) | `notice-rebased-{light,dark}.png` |
| Reloaded notice: compact × document, in three steps (before copy, after copy, copy failure) | `notice-reloaded-{light,dark}.png` |
| Deleted notice: compact and document, read-only editor | `notice-deleted-{light,dark}.png` |

The purple dashed outline in the « idle » cells marks the reserved empty slot. It is an annotation, not UI.

## Components (Components page, section « Editor autosave (#52) »)

The masters live on the Components page. The frames use instances only.

- **`Editor / Save status`**: a variant set with `State` = `idle | saving | saved | offline | conflict_resolved |
  failed`. In `idle`, the icon and the label are hidden and the slot is empty.
- **`Editor / Conflict notice`**: a variant set with `Tone` = `info | attention | erreur` (rebased / reloaded /
  deleted).
  - Layers: `icon slot` › `icon`, `body` › `message` + `copy error` (hidden by default), and `actions` ›
    `copy button` + `close`.
  - The info tone hides `copy button`.
- **New Lucide masters** in « Icons · Lucide »: `circle-x`, `cloud-off` and `git-merge` (lucide-static 0.468,
  not redrawn). The other icons used here already existed: `loader-circle`, `check`, `triangle-alert`, `info`, `x`
  and `circle-alert`.
- **Reused, with overrides**: `Button / Secondary` (`State=rest, Variant=secondary, Width=hug`, `Icon=no`, or
  `Icon=yes` for « Copié ») and `Icon button` (shown at 24 × 24). In code these are the kit's `SECONDARY_BUTTON`
  (`ui-kit/buttons.ts`) and `ICON_BUTTON` (`lib/controlClasses.ts`), but not as they are. Their hover is
  `--surface-separateur`, which is 1.0:1 against every `--statut-*-fond`: on the fill-less × it would not show at all.
  Inside a notice both hover to `--marque-accent-teinte` instead, and the × is 24 × 24 (not `--coque-controle`, 32).

## Save status

| | Value |
| --- | --- |
| Slot | one row, always present, **16 high** (`--espace-4`), `--espace-2` below the field (compact) or above the title (document); content right-aligned |
| Content | icon **14** (lucide, stroke 1.5, `aria-hidden`) + label, gap **`--espace-1`** (4) |
| Label type | **`etiquette`** (Inter 12/16, weight 500). The UX notes say `corps-petit`, but that utility does not exist. `etiquette` is the brand's 12 px utility and fits the 16 px row exactly. |
| Label colour | `--texte-secondaire` for saving, saved and conflict_resolved; `--texte-principal` for offline and failed |
| Icon colour | saving `loader-circle` and saved `check`: `--texte-secondaire`; offline `cloud-off`: `--statut-attention`; conflict_resolved `git-merge`: `--statut-info`; failed `triangle-alert`: `--statut-erreur` |
| Compact row with a paste notice or a form error | the row uses `justify-content: space-between`: the paste notice (`info` 16 + `corps` `--texte-secondaire`, gap 8) or the form error (`circle-alert` 16 + `corps` `--statut-erreur`, gap 8) sits on the left and the status on the right. The row grows to 18 for `corps` and never drops below 16. |
| Document | the same component, set in the UI font. It sits in the column (right edge = column edge, not the gutter) and scrolls with the page. |

## Notice

| | Value |
| --- | --- |
| Box | full width (field in compact, column in document); fill `--statut-<ton>-fond`; 1 px inside border `--statut-<ton>`; radius `--rayon-moyen` |
| Padding | `--espace-2` top, bottom and right (to the ×), `--espace-3` left |
| Gaps | icon slot → body → actions: `--espace-2`; message → copy-error line: `--espace-1`; « Copier ma version » → ×: `--espace-2` |
| Icon | 16, in a 16-wide slot that is as tall as the actions row (32 with the button, 24 without). The icon is centred in it, so it lines up with the first text line. Colour `--statut-<ton>`: `info` / `triangle-alert` / `circle-x`. |
| Message | `corps` (Inter 13/18) `--texte-principal` in both variants, wrapping. The body has a top padding (7 with the button, 3 without) so the first line is centred on the actions. |
| « Copier ma version » | `Button / Secondary`, 32 high, `--rayon-petit`, fill `--surface-surface`, border `--surface-bordure-controle`, label `corps-fort` `--texte-principal`; hover `--marque-accent-teinte`; focus 2 px `--ring` |
| « Copié » (3 s) | the same button with a leading `check` 16 + « Copié », both in `--texte-secondaire`, no hover. **The button keeps the width of « Copier ma version »**, so the message does not reflow. |
| Copy failure | the `copy error` line under the message: `circle-x` 14 `--statut-erreur` + « Impossible de copier. Réessayez. » in `corps` `--texte-principal`, gap `--espace-1`. The button shows « Copier ma version » again. |
| × | `Icon button` at **24 × 24**, `x` 16 in `--texte-secondaire`, hover `--marque-accent-teinte`, `aria-label` « Fermer la notice » |
| Placement | compact: under the status row, `--espace-2` below it, full field width. Document: sticky at the top of the scroll area, full column width, `--espace-2` above the status row at the top of the note. When scrolled, the content runs under it. |

Deleted reuses the #50 read-only mode unchanged. In compact, that means no frame, fill or padding: the text sits
directly under the label. The status row stays reserved and empty, and the notice sits under it.

## Tokens

No new token and no new variable. Used: `--surface-fond`, `--surface-surface`, `--surface-bordure`,
`--surface-bordure-controle`, `--texte-principal`, `--texte-secondaire`, `--statut-{info,attention,erreur}` and
their `-fond`, `--marque-accent-teinte`, `--ring`, `--rayon-{petit,moyen,grand}`, `--espace-{1,2,3,4}`, and the
type utilities `etiquette`, `corps`, `corps-fort` (plus `note-titre`, `note-titre-2`, `note-corps` for the
document content).

## Contrast (WCAG 2.2 AA), computed from the variables

Text needs 4.5:1. Icons, borders and other non-text UI need 3:1. Every pair passes in both modes.

| Pair | Foreground | Background | Light | Dark | Need |
| --- | --- | --- | --- | --- | --- |
| Status text, quiet (saving, saved, conflict) | `--texte-secondaire` | `--surface-fond` | 5.9:1 | 7.1:1 | 4.5:1 |
| Status text, quiet, document card | `--texte-secondaire` | `--surface-surface` | 6.6:1 | 6.5:1 | 4.5:1 |
| Status text, attention (offline, failed) | `--texte-principal` | `--surface-fond` | 14.9:1 | 14.8:1 | 4.5:1 |
| Status text, attention, document card | `--texte-principal` | `--surface-surface` | 16.7:1 | 13.6:1 | 4.5:1 |
| Icon saving/saved | `--texte-secondaire` | `--surface-fond` | 5.9:1 | 7.1:1 | 3:1 |
| Icon offline `cloud-off` | `--statut-attention` | `--surface-fond` | 5.0:1 | 8.9:1 | 3:1 |
| Icon offline, document card | `--statut-attention` | `--surface-surface` | 5.6:1 | 8.2:1 | 3:1 |
| Icon conflict `git-merge` | `--statut-info` | `--surface-fond` | 6.0:1 | 8.5:1 | 3:1 |
| Icon conflict, document card | `--statut-info` | `--surface-surface` | 6.7:1 | 7.8:1 | 3:1 |
| Icon failed `triangle-alert` | `--statut-erreur` | `--surface-fond` | 5.6:1 | 8.0:1 | 3:1 |
| Icon failed, document card | `--statut-erreur` | `--surface-surface` | 6.2:1 | 7.4:1 | 3:1 |
| Notice text, rebased | `--texte-principal` | `--statut-info-fond` | 13.8:1 | 12.4:1 | 4.5:1 |
| Notice text, reloaded | `--texte-principal` | `--statut-attention-fond` | 14.0:1 | 12.2:1 | 4.5:1 |
| Notice text, deleted | `--texte-principal` | `--statut-erreur-fond` | 13.5:1 | 12.4:1 | 4.5:1 |
| Notice icon `info` | `--statut-info` | `--statut-info-fond` | 5.6:1 | 7.1:1 | 3:1 |
| Notice icon `triangle-alert` | `--statut-attention` | `--statut-attention-fond` | 4.7:1 | 7.4:1 | 3:1 |
| Notice icon `circle-x` | `--statut-erreur` | `--statut-erreur-fond` | 5.1:1 | 6.7:1 | 3:1 |
| Copy-failure icon on reloaded | `--statut-erreur` | `--statut-attention-fond` | 5.2:1 | 6.6:1 | 3:1 |
| × icon on info notice | `--texte-secondaire` | `--statut-info-fond` | 5.5:1 | 6.0:1 | 3:1 |
| × icon on attention notice | `--texte-secondaire` | `--statut-attention-fond` | 5.6:1 | 5.8:1 | 3:1 |
| × icon on erreur notice | `--texte-secondaire` | `--statut-erreur-fond` | 5.4:1 | 5.9:1 | 3:1 |
| Notice border info vs page | `--statut-info` | `--surface-fond` | 6.0:1 | 8.5:1 | 3:1 |
| Notice border attention vs page | `--statut-attention` | `--surface-fond` | 5.0:1 | 8.9:1 | 3:1 |
| Notice border erreur vs page | `--statut-erreur` | `--surface-fond` | 5.6:1 | 8.0:1 | 3:1 |
| Notice border info vs document card | `--statut-info` | `--surface-surface` | 6.7:1 | 7.8:1 | 3:1 |
| Notice border attention vs document card | `--statut-attention` | `--surface-surface` | 5.6:1 | 8.2:1 | 3:1 |
| Notice border erreur vs document card | `--statut-erreur` | `--surface-surface` | 6.2:1 | 7.4:1 | 3:1 |
| Button label « Copier ma version » | `--texte-principal` | `--surface-surface` | 16.7:1 | 13.6:1 | 4.5:1 |
| Button label « Copié » + check | `--texte-secondaire` | `--surface-surface` | 6.6:1 | 6.5:1 | 4.5:1 |
| Button border vs attention notice | `--surface-bordure-controle` | `--statut-attention-fond` | 3.3:1 | 3.8:1 | 3:1 |
| Button border vs erreur notice | `--surface-bordure-controle` | `--statut-erreur-fond` | 3.2:1 | 3.9:1 | 3:1 |
| Form error text (paste/error row) | `--statut-erreur` | `--surface-fond` | 5.6:1 | 8.0:1 | 4.5:1 |

## For frontend

- The status and the notices have no motion beyond what the UX notes say: the 1 s spin on `loader-circle`, and
  the 150 ms fade of saved and conflict_resolved. Both are off under `prefers-reduced-motion`.
- The status row's 16 px height is reserved in every state, idle included. That is the only thing that must never
  shift. Notices push content down.
- Lucide names to import: `LoaderCircle`, `Check`, `CloudOff`, `GitMerge`, `TriangleAlert`, `Info`, `CircleX`,
  `X` (and `CircleAlert` for the existing form error).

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
- **Reused, with one change for tinted backgrounds**: `Button / Secondary` (`State=rest, Variant=secondary,
  Width=hug`, `Icon=no`, or `Icon=yes` for « Copié ») and `Icon button` (shown at 24 × 24). In code these are the
  kit's `SECONDARY_BUTTON` (`ui-kit/buttons.ts`) and `ICON_BUTTON` (`lib/controlClasses.ts`). Their hover,
  `--surface-separateur`, is 1.0:1 against every `--statut-*-fond`, so it does not show on a notice. On a tinted
  fill both hover to `--marque-accent-teinte`, the hover the #50 callout already uses (`.harvey-callout-icon` in
  `editor/theme.css`, a 24 px icon button). Add this once as kit constants next to `SMALL_ICON_BUTTON` (for example
  `ON_TINT_ICON_BUTTON`, 24 px, and an on-tint secondary button), not as a one-off override in the notice: the
  quick-create error box and the settings banners sit on the same fills.

## Save status

| | Value |
| --- | --- |
| Slot | one row, always present, **16 high** (`--espace-4`), `--espace-2` below the field (compact) or above the title (document); content right-aligned |
| Content | icon **14** (lucide, stroke 1.5, `aria-hidden`) + label, gap **`--espace-1`** (4) |
| Label type | **`etiquette`** (Inter 12/16, weight 500): the brand's 12 px utility, which fits the 16 px row exactly |
| Label colour | `--texte-secondaire` for saving, saved and conflict_resolved; `--texte-principal` for offline and failed |
| Icon colour | saving `loader-circle` and saved `check`: `--texte-secondaire`; offline `cloud-off`: `--statut-attention`; conflict_resolved `git-merge`: `--statut-info`; failed `triangle-alert`: `--statut-erreur` |
| Compact row with a paste notice or a form error | the row uses `justify-content: space-between`: the existing #50 paste notice or the kit form error, both unchanged, sits on the left and the status on the right. The row grows to 18 for `corps` and never drops below 16. |
| Document | the same component, set in the UI font. It sits in the column (right edge = column edge, not the gutter) and scrolls with the page. |

## Notice

| | Value |
| --- | --- |
| Box | the #50 callout box and tone map (`.harvey-callout`: `--callout-fond` / `--callout-trait`, 1 px border, `--rayon-moyen`), with `info` / `warning` / `error` for rebased / reloaded / deleted. Full width: the field in compact, the column in document. Only the padding differs. |
| Padding | `--espace-2` top, bottom and right (to the ×), `--espace-3` left (tighter than the callout's `--espace-3` / `--espace-4`: it is chrome, not content) |
| Gaps | icon slot → body → actions: `--espace-2`; message → copy-error line: `--espace-1`; « Copier ma version » → ×: `--espace-2` |
| Icon | 16, in a 16-wide slot that is as tall as the actions row (32 with the button, 24 without). The icon is centred in it, so it lines up with the first text line. Colour `--statut-<ton>`: `info` / `triangle-alert` / `circle-x`. |
| Message | `corps` (Inter 13/18) `--texte-principal` in both variants, wrapping. The body has a top padding (7 with the button, 3 without) so the first line is centred on the actions. |
| « Copier ma version » | `Button / Secondary`, 32 high, `--rayon-petit`, fill `--surface-surface`, border `--surface-bordure-controle`, label `corps-fort` `--texte-principal`; hover `--marque-accent-teinte`; focus 2 px `--ring` |
| « Copié » (3 s) | the same button with a leading `check` 16 + « Copié », both in `--texte-secondaire`, no hover. **The button keeps the width of « Copier ma version »**, so the message does not reflow. |
| Copy failure | the `copy error` line under the message: `circle-x` 14 `--statut-erreur` + « Impossible de copier. Réessayez. » in `corps` `--texte-principal`, gap `--espace-1`. The button shows « Copier ma version » again. |
| × | the on-tint icon button at **24 × 24**, `x` 16 in `--texte-secondaire`, hover `--marque-accent-teinte` (labels: ux-notes §4) |
| Placement | as ux-notes §2. The gap to the status row is `--espace-2`. |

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

Backgrounds: page `--surface-fond` (compact) and card `--surface-surface` (document). Each value is light / dark.

| Foreground | Used for | On `--surface-fond` | On `--surface-surface` | Need |
| --- | --- | --- | --- | --- |
| `--texte-secondaire` | quiet status text and icons; « Copié » + check | 5.9 / 7.1 | 6.6 / 6.5 | 4.5 |
| `--texte-principal` | offline / failed status text; « Copier ma version » | 14.9 / 14.8 | 16.7 / 13.6 | 4.5 |
| `--statut-attention` | `cloud-off` icon, attention notice border | 5.0 / 8.9 | 5.6 / 8.2 | 3 |
| `--statut-info` | `git-merge` icon, info notice border | 6.0 / 8.5 | 6.7 / 7.8 | 3 |
| `--statut-erreur` | `triangle-alert` icon, erreur notice border; form error text (4.5) | 5.6 / 8.0 | 6.2 / 7.4 | 4.5 |

Inside a notice, on its own `-fond`:

| Foreground | Used for | info | attention | erreur | Need |
| --- | --- | --- | --- | --- | --- |
| `--texte-principal` | message, copy-error text | 13.8 / 12.4 | 14.0 / 12.2 | 13.5 / 12.4 | 4.5 |
| `--statut-<ton>` | notice icon | 5.6 / 7.1 | 4.7 / 7.4 | 5.1 / 6.7 | 3 |
| `--statut-erreur` | copy-error `circle-x` | — | 5.2 / 6.6 | 5.1 / 6.7 | 3 |
| `--texte-secondaire` | × icon | 5.5 / 6.0 | 5.6 / 5.8 | 5.4 / 5.9 | 3 |
| `--surface-bordure-controle` | « Copier ma version » border | — | 3.3 / 3.8 | 3.2 / 3.9 | 3 |

## For frontend

- Motion: the 1 s spin on `loader-circle`, and the fades of saved and conflict_resolved over `--duree` with
  `--courbe` (150 ms; `0ms` under `prefers-reduced-motion`, so use the token, not a duration of your own).
  The spinner stays static under reduced motion.
- Lucide names to import: `LoaderCircle`, `Check`, `CloudOff`, `GitMerge`, `TriangleAlert`, `Info`, `CircleX`,
  `X`.

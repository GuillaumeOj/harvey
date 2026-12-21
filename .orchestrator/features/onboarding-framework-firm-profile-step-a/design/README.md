# Onboarding: hi-fi frames, token map and contrast (#46)

Source: [`onboarding-ux.md`](onboarding-ux.md) (§13 frame list), with lead's task-721 notes. There is no loading
skeleton (the gate shows only the window background). The numbering step is matter numbering (« Numérotation des
dossiers »). The reminder is a second banner in the dashboard `banner` region.

Design file: the shared **Harvey.figcraft** on Google Drive, page **Onboarding** (id 97356). The masters are on the
**Components** page, section **Onboarding (#46)** (id 97291). Three Lucide icons were added to « Icons · Lucide »:
`shield-question-mark`, `list-checks` and `arrow-up-right`. Every frame comes in light and dark. The dark frame is the
same build with `Harvey · Couleurs` set to `Sombre`, placed 200 px to the right of the light one. The welcome frames
use the dark brand icon (`Icône Harvey / Sombre`).

PNG exports are 2× by default. Larger-text frames are drawn at the logical width (÷1.5 or ÷2) and exported at 3× or
4×, as on #45. There is one file per frame and theme: `onboarding-NN-<state>-light.png` / `-dark.png`.

## Frames

| # | File stem | What it shows |
|---|---|---|
| 01 | `onboarding-01-container-anatomy` | 960 × 720 window on the firm-profile step, with numbered annotations: drag header 52, progress, step `h1` + intro, scrolling body, message slot (error shown), pinned pied 64, 480 column. |
| 02a | `onboarding-02a-progress-states` | Board: 3 steps with welcome current, profile current, and done current with profile skipped; 6 steps in the fixture (completed / skipped / current / pending) and with done current. |
| 02b | `onboarding-02b-progress-200` | 6-step strip at 200 % text and a 640 content width (272-logical column, exported ×4). Short connectors, circles grow. |
| 03a–c | `onboarding-03{a,b,c}-welcome-filevault-{active,inactive,unknown}` | Welcome, « Étape 1 sur 3 », in the three FileVault variants. Pied: Passer cette étape · Continuer (no Retour on the first step). |
| 04a | `onboarding-04a-profile-empty` | Firm profile inside the container, empty (the #43 `10a` groups, reused as instances). Whole step: the window grows so the full form is visible, and the pied sits at the bottom. |
| 04b | `onboarding-04b-profile-filled` | Filled, so the form is dirty. « Passer cette étape » is hovered and shows the D15 hint as a tooltip (also its `aria-describedby`). |
| 04c | `onboarding-04c-profile-errors` | Errors design sheet after « Continuer »: SIREN invalid and TVA mismatch, with focus on SIREN. The app shows one error at a time. |
| 04d | `onboarding-04d-profile-failed-save` | Failed save (Storage): error message slot above the pied. Values are kept and focus stays on « Continuer » (ring). |
| 04e | `onboarding-04e-profile-conflict` | Conflict (stale): attention message slot. The form keeps the typed values. |
| 04f | `onboarding-04f-profile-saving` | Save in flight for more than 400 ms: « Enregistrement… » with `loader-circle`. The three buttons are `aria-disabled` but look unchanged. |
| 05a | `onboarding-05a-done-nothing-skipped` | « Tout est en place » with the `circle-check` 40 illustration in a 72 `statut/succes-fond` circle. Pied: Retour · Commencer. |
| 05b | `onboarding-05b-done-one-skipped` | « Presque terminé », one row (Profil du cabinet › Réglages › Général, « Ouvrir »). |
| 05c | `onboarding-05c-done-several-skipped` | 6-step fixture: profile, backup and numbering skipped, calendar completed. Three rows. |
| 05d | `onboarding-05d-done-several-skipped-filevault-inactive` | 05c plus the FileVault-inactive reminder row above the summary (D16). |
| 06a | `onboarding-06a-new-steps-dialog-1-step` | « Nouvelles étapes de configuration » over the M1 dashboard (1200 × 800, scrim). One card (Agenda fixture). « Configurer maintenant » has the initial focus. |
| 06b | `onboarding-06b-new-steps-dialog-2-steps` | Same with two cards (Agenda, Numérotation des dossiers) and the plural description. |
| 06c | `onboarding-06c-new-steps-container-single` | Container with only the new step: « Étape 1 sur 1 », no Retour, primary « Terminer ». The calendar body is a dashed placeholder, because its own issue owns it. |
| 07a | `onboarding-07a-reminder-one-entry` | Dashboard with the reminder banner alone and one entry (M1). |
| 07b | `onboarding-07b-reminder-three-entries` | Three entries: they wrap under the heading and « Masquer » stays top right. |
| 07c | `onboarding-07c-reminder-under-welcome` | Welcome banner and reminder stacked 8 apart in one banner-region stack (§9.1). |
| 07d | `onboarding-07d-reminder-narrow-150` | 1100 × 700 at 150 % (#45 D9 frame), welcome plus three entries. The box is under 30 rem, so « Masquer » drops under the entries, right-aligned. |
| 08a–c | `onboarding-08{a,b,c}-about-filevault-{active,inactive,unknown}` | Réglages › À propos with the new group « Chiffrement du disque » after « Données stockées localement ». The #48 reserved slot moves down. |
| 09a–c-150 | `onboarding-09{a,b,c}-text-150-{welcome,profile,done}` | 150 % text at a 640 × 720 content size (drawn at 427 × 480, exported ×3). Viewport frames: the body is scrolled to the top and the pied wraps in DOM order. |
| 09a–c-200 | `onboarding-09{a,b,c}-text-200-{welcome,profile,done}` | 200 % text (drawn at 320 × 360, exported ×4). The pied takes two rows, and « Continuer » / « Commencer » is always last. |

## Masters (Components › Onboarding (#46))

| Master | Use |
|---|---|
| `Onboarding / Progress step`, `State` = completed, current, skipped, pending | A 24 circle (1.5rem). Completed: `marque/primaire-teinte` fill with a `check` 14 in `marque/primaire`. Current: `marque/primaire` fill with the number in `marque/sur-primaire` (`etiquette`). Skipped: 1.5 px dashed `texte/secondaire` outline with a `minus` 14. Pending: 1 px `surface/bordure-controle` outline with the number in `texte/secondaire`. |
| `Onboarding / FileVault notice`, `Status` = active, inactive, unknown | The welcome block, 480 wide. Icon 20, then title `corps-fort` and body `corps`. The path is a `corps-fort` range in the same text node. |
| `Onboarding / Message slot`, `Kind` = error, conflict | The one slot above the pied (D19). Icon 16, then title `corps-fort` and detail `corps texte/secondaire`. |
| `Onboarding / Done row` | Label `corps-fort`, destination `corps texte/secondaire`, and a ghost « Ouvrir » 28 with `arrow-up-right` 14. 48 min high, with a bottom hairline (none on the last row). |
| `Onboarding / Reminder entry` | Link-button: `corps marque/primaire` with `chevron-right` 12, 28 tall target. |

Buttons are `Button / Secondary` instances (primary / ghost / secondary) resized to the coded default `h-9` (36). The
« Ouvrir » and « Masquer » buttons are 28. The tooltip is `Tooltip / Multiline`, and the traffic lights are
`Window / Traffic lights`. Icon library: **Lucide 1.82.0** (`lucide-react` pinned in `ui/package.json`), with
paths copied from the package, not redrawn.

## Element → token / Tailwind class

Spacing steps 1/2/3/4/6/8 are 4/8/12/16/24/32 px. Type uses the brand utilities only (`titre-page`,
`titre-section`, `corps`, `corps-fort`, `etiquette`, `legende`). The spec's `text-xs` / `text-sm` map to `corps`,
because `globals.css` resets `text-*`.

### Container (§2)

| Element | Token / value | Class |
|---|---|---|
| `main` (full window) | `surface/fond`; column flex: header, body, slot, pied | `flex h-full flex-col bg-surface-fond` |
| Drag header | 52, empty, `data-tauri-drag-region` | `h-[52px] shrink-0` |
| Body | scrolls; padding 24 top and bottom; scroll resets on step change | `flex-1 overflow-y-auto py-6` |
| Column | `min(30rem, 100% − 3rem)`, centred; progress → step 32 | `mx-auto w-[min(30rem,calc(100%-3rem))] flex flex-col gap-8` |
| Step body | blocks 24 apart; `h1` → intro 8 | `flex flex-col gap-6`; header `flex flex-col gap-2` |
| `h1` | `texte/principal` (Inter, as #43) | `titre-page text-texte-principal` + `tabIndex={-1}` `outline-none` |
| Intro / lead | `texte/secondaire` | `corps text-texte-secondaire` |
| Message slot row | above the pied, column width, 24 under | `mx-auto w-[min(30rem,calc(100%-3rem))] pb-6` |
| Pied | min 64, padding 12, top hairline `surface/bordure`, `surface/fond` | `shrink-0 min-h-16 p-3 border-t border-surface-bordure bg-surface-fond` |
| Pied actions | column width; Retour left, Passer + Continuer right, 8 apart (right-aligned too when there is no Retour: welcome, 06c). Under 28 rem of column (150 % / 200 % text, 09b): left-packed in DOM order, wrapping when they don't fit | box `@container mx-auto w-[min(30rem,calc(100%-3rem))]`, inside it `flex flex-wrap items-center justify-end gap-2 @max-[28rem]:justify-start`; Retour `me-auto @max-[28rem]:me-0` |
| Buttons | default size 36: Retour and Passer `variant="ghost"`, Continuer / Commencer / Terminer `variant="default"`. Ghost hover is `surface/survol` + `texte/principal` (04b), not the kit ghost's `accent` (`marque/primaire-teinte`) | shadcn `Button`; every ghost here (Retour, Passer, « Ouvrir », « Masquer ») adds `hover:bg-surface-survol hover:text-texte-principal dark:hover:bg-surface-survol` |
| Saving | `loader-circle` 16 + « Enregistrement… » after 400 ms | `animate-spin motion-reduce:animate-none` |
| Dirty hint | `Tooltip` on Passer and Retour, plus `aria-describedby` | kit `Tooltip` |

### Progress (§2.2)

| Element | Token / value | Class |
|---|---|---|
| Group | « Étape n sur N » then the `ol`, 8 apart | `flex flex-col gap-2` |
| « Étape n sur N » | `texte/secondaire` | `corps text-texte-secondaire` |
| `ol` | circles and flexible connectors, 8 apart | `flex items-center gap-2` |
| Connector | 1 px `surface/bordure`, flexes | `h-px flex-1 bg-surface-bordure` (`aria-hidden`) |
| Circle | 1.5rem, round, number `etiquette`; grows with text (not `size-6`, which is the px `espace-6` token) | `size-[1.5rem] rounded-full inline-flex items-center justify-center etiquette` |
| Completed | `marque/primaire-teinte` + `check` 14 `marque/primaire` | `bg-marque-primaire-teinte text-marque-primaire` |
| Current | `marque/primaire`, number `marque/sur-primaire` | `bg-marque-primaire text-marque-sur-primaire` |
| Skipped | 1.5 dashed `texte/secondaire` + `minus` 14 | `border-[1.5px] border-dashed border-texte-secondaire text-texte-secondaire` |
| Pending | 1 px `surface/bordure-controle`, number `texte/secondaire` | `border border-surface-bordure-controle text-texte-secondaire` |

### Welcome (§3)

| Element | Token / value | Class |
|---|---|---|
| Stack | centred; hero → FileVault → closing line 24; icon → `h1` 16; `h1` → promise 8 | `flex flex-col items-center gap-6 text-center` |
| Brand icon | 96, `alt=""`, dark file in dark appearance | `size-24` |
| Promise | one `p`: first sentence `corps-fort`, the rest `corps`, all `texte/secondaire`, centred | `corps text-texte-secondaire` + `<strong class="corps-fort">` |
| FileVault block | 480, left-aligned text, icon 20 → text 12, title → body 2 | `w-full text-start flex gap-3`, `size-5` icon |
| · active | no fill, no border, padding 0; `shield-check` `statut/succes` | |
| · inactive | `statut/attention-fond`, 1 px `statut/attention`, `rayon/moyen`, padding 16; `triangle-alert` `statut/attention` | `rounded-(--rayon-moyen) border border-statut-attention bg-statut-attention-fond p-4` |
| · unknown | `surface/surface`, 1 px `surface/bordure`, padding 16; `shield-question-mark` `texte/secondaire` | `rounded-(--rayon-moyen) border border-surface-bordure bg-surface-surface p-4` |
| Path | `corps-fort` inside the body run; NBSP around `›` | `<strong class="corps-fort">` |
| Closing line | `texte/secondaire` | `corps text-texte-secondaire` |

### Done (§5)

| Element | Token / value | Class |
|---|---|---|
| Illustration (nothing skipped) | 72 circle `statut/succes-fond`, `circle-check` 40 `statut/succes` | `size-18 rounded-full bg-statut-succes-fond` |
| FileVault row | `statut/attention-fond`, 1 px `statut/attention`, `rayon/moyen`, padding 12 × 16; `triangle-alert` 16 | `px-4 py-3 flex gap-3` |
| `h2` « À compléter plus tard » | `corps-fort texte/principal`, hairline under in `surface/separateur`, 8 below | `corps-fort pb-2 border-b border-surface-separateur` |
| Row | min 48, padding 12 0, hairline under in `surface/separateur` except the last | `min-h-12 py-3 flex items-center gap-3 border-b border-surface-separateur last:border-b-0` |
| « Ouvrir » | ghost 28, padding 0 8, `corps-fort` + `arrow-up-right` 14 `texte/secondaire`, 4 apart | `Button variant="ghost" size="sm" className="h-7 px-2 gap-1"` |

### New-steps dialog (§7)

| Element | Token / value | Class |
|---|---|---|
| Scrim | `translucide/voile` | `bg-translucide-voile` |
| Dialog | 480 (`kit/modale-largeur`), `surface/surface`, 1 px `surface/bordure`, `rayon/grand`, padding 24, blocks 16 | `w-[30rem] rounded-(--rayon-grand) border border-surface-bordure bg-surface-surface p-6 flex flex-col gap-4` |
| Title / description | `titre-section texte/principal`; `corps texte/secondaire`, 8 apart | |
| Card | 1 px `surface/bordure`, `rayon/moyen`, padding 12 × 16; icon 16 `texte/secondaire`; label `corps-fort`; summary `corps texte/secondaire` | `px-4 py-3 flex gap-3`; list `flex flex-col gap-2 max-h-[…] overflow-y-auto` |
| Actions | right-aligned, 8 apart: secondary « Plus tard », primary « Configurer maintenant » (initial focus, ring `marque/accent`) | `flex justify-end gap-2` |

### Reminder (§9)

| Element | Token / value | Class |
|---|---|---|
| Banner | `surface/surface`, 1 px `surface/bordure`, `rayon/moyen`, padding 8 × 16 | `rounded-(--rayon-moyen) border border-surface-bordure bg-surface-surface px-4 py-2` |
| Row | icon box 28 tall, `list-checks` 16 `texte/secondaire`; 12 to the content | `flex items-start gap-3` |
| Content | `h2` inline `corps-fort` + « : », then the entries, 12 apart, wrapping | `flex flex-1 flex-wrap items-center gap-x-3` |
| Entry | `corps marque/primaire` + `chevron-right` 12, 28 tall | `min-h-7 inline-flex items-center gap-0.5 text-marque-primaire` |
| « Masquer » | ghost 28 at the right end; under 30 rem of box: own row, right-aligned | `Button variant="ghost" className="h-7 px-4"`; narrow `@max-[30rem]:…` |

### À propos (§6)

| Element | Token / value | Class |
|---|---|---|
| Group | the #42 group: `legende` uppercase title, then a card with one row | `Settings / Row group` |
| Row | label 160 `corps`; value = icon 16 + word, 6 apart | `SettingRow` read-only |
| Line under the row | `corps texte/secondaire`, padding 0 16 12, `aria-describedby` of the row | |

## Departures from the UX spec

1. **The `h1` is Inter `titre-page`**, not Newsreader, as in #43 (`general-10*`). The shell titles are Inter too.
2. **The connectors and the pending outline do not use `--separateur` / `--bordure`.** `surface/separateur` on
   `surface/fond` is almost invisible (1.07:1), so the connectors are `surface/bordure`. They are decorative. The pending
   outline is `surface/bordure-controle` so that it reaches 3:1 (`surface/bordure` gives 1.36:1).
3. **The failed-save slot has a tint**: `statut/erreur-fond` with a 1 px `statut/erreur` border. That mirrors the
   conflict slot, so the two read as one slot. The spec gave the error case only an icon and text.
4. **`shield-question` is `shield-question-mark`** in Lucide 1.82.0 (the old name is an alias), as the spec allows.
5. **The pied switches to its narrow layout under 28 rem of column**, not §2.1's « about 34 rem », which would always
   apply since the column is 30 rem at most. At 100 % the three buttons sit Retour left, Passer + Continuer right. At
   150 % and 200 % (rem follows the text size, so the column is under 28 rem) they are left-packed in DOM order: one
   row at 150 %, two rows at 200 %, « Continuer » always last.
6. **Banner region**: the frames wrap the welcome banner and the reminder in one stack (`flex flex-col gap-2`) inside
   the page's 24 px region rhythm. That is the #45 framework change in §9.1 / §14, which `front` implements.
7. **The larger-text frames are an approximation**: drawn at the logical size and scaled, as on #43 and #45.
8. **The brand icon is the full-bleed 1024 artwork**, as in À propos. The macOS squircle mask is not applied in the
   web view.

## Contrast (WCAG 2.2 AA)

Text needs 4.5:1, and UI boundaries and icons need 3:1. The values are computed from the `Harvey · Couleurs` light
and dark values.

| Pair | Use | Min | Light | Dark |
|---|---|---|---|---|
| `texte/principal` on `surface/fond` | h1, labels, body text on the window | 4.5:1 | 14.93:1 ✓ | 14.77:1 ✓ |
| `texte/secondaire` on `surface/fond` | « Étape n sur N », intro, lead, promise, closing line, destinations, pending number | 4.5:1 | 5.94:1 ✓ | 7.08:1 ✓ |
| `marque/sur-primaire` on `marque/primaire` | current step number, primary button label | 4.5:1 | 10.20:1 ✓ | 8.12:1 ✓ |
| `marque/primaire` on `marque/primaire-teinte` | completed check on its circle | 3:1 | 7.31:1 ✓ | 6.52:1 ✓ |
| `texte/secondaire` on `surface/fond` | skipped dashed outline + minus (non-text) | 3:1 | 5.94:1 ✓ | 7.08:1 ✓ |
| `surface/bordure-controle` on `surface/fond` | pending circle outline (non-text) | 3:1 | 3.48:1 ✓ | 4.64:1 ✓ |
| `texte/principal` on `statut/attention-fond` | FileVault inactive, conflict title, done FileVault row | 4.5:1 | 13.96:1 ✓ | 12.18:1 ✓ |
| `texte/secondaire` on `statut/attention-fond` | conflict detail | 4.5:1 | 5.56:1 ✓ | 5.84:1 ✓ |
| `statut/attention` on `statut/attention-fond` | triangle-alert / info icon, attention border | 3:1 | 4.66:1 ✓ | 7.38:1 ✓ |
| `statut/attention` on `surface/fond` | attention border against the window | 3:1 | 4.99:1 ✓ | 8.95:1 ✓ |
| `texte/principal` on `surface/surface` | unknown block, dialog, reminder, À propos row | 4.5:1 | 16.68:1 ✓ | 13.56:1 ✓ |
| `texte/secondaire` on `surface/surface` | unknown icon, dialog description, card summaries, À propos line | 4.5:1 | 6.64:1 ✓ | 6.50:1 ✓ |
| `statut/succes` on `surface/fond` | shield-check (welcome active) | 3:1 | 4.98:1 ✓ | 8.61:1 ✓ |
| `statut/succes` on `surface/surface` | shield-check (À propos) | 3:1 | 5.56:1 ✓ | 7.90:1 ✓ |
| `statut/succes` on `statut/succes-fond` | done illustration (decorative) | 3:1 | 4.72:1 ✓ | 7.00:1 ✓ |
| `texte/principal` on `statut/erreur-fond` | failed-save title | 4.5:1 | 13.53:1 ✓ | 12.38:1 ✓ |
| `texte/secondaire` on `statut/erreur-fond` | failed-save detail | 4.5:1 | 5.38:1 ✓ | 5.93:1 ✓ |
| `statut/erreur` on `statut/erreur-fond` | circle-alert icon, error border | 3:1 | 5.07:1 ✓ | 6.71:1 ✓ |
| `marque/primaire` on `surface/surface` | reminder entries | 4.5:1 | 10.20:1 ✓ | 7.40:1 ✓ |
| `marque/accent` on `surface/surface` | focus ring in the dialog | 3:1 | 5.89:1 ✓ | 7.71:1 ✓ |
| `marque/accent` on `surface/fond` | focus ring in the container | 3:1 | 5.27:1 ✓ | 8.39:1 ✓ |
| `texte/principal` on `surface/survol` | hovered ghost button | 4.5:1 | 11.90:1 ✓ | 12.58:1 ✓ |
| `surface/bordure` on `surface/fond` | pied hairline, connectors (decorative, never the only boundary) | — | 1.36:1 | 1.37:1 |

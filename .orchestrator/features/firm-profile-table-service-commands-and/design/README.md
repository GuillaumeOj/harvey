# Général: hi-fi frames, token map and contrast (#43)

Source: [`general-ux.md`](general-ux.md) (§10 frame list, D10 and D13 as confirmed by `lead`).
Design file: the shared **Harvey.figcraft** on Google Drive, page **Settings · Général** (id 46684). The masters
are on page **Components**, section **Forms · Général (#43)** (id 46562). Every frame comes in light and dark. The
dark frames are the same frames with the `Harvey · Couleurs` collection set to its dark mode, and they sit 860 px to
the right of the light ones.

PNG exports are at 2×, and there is one file per frame and theme: `general-NN-<state>-light.png` /
`general-NN-<state>-dark.png`.

## Frames

| # | File stem | What it shows |
|---|---|---|
| 01 | `general-01-empty` | Fresh install: every field shows its placeholder in `texte-secondaire`; Pays is read-only « France ». |
| 02 | `general-02-filled` | Filled. Nom du cabinet has focus (2 px `marque-accent` ring) and the Adresse control is hovered (`surface-survol` fill). |
| 03a | `general-03a-errors-sheet` | Design sheet, not a reachable state. Group A shows the three « invalid » errors (SIREN, SIRET, TVA). Group B shows the two mismatches (SIRET ≠ SIREN, TVA ≠ SIREN) against SIREN 732 829 320. |
| 03b | `general-03b-siret-mismatch` | Realistic flow: SIREN changed to 552 081 317, so SIRET no longer matches. SIRET shows the error and SIREN shows the held note « Pas encore enregistré. Corrigez d’abord le champ en erreur. » |
| 03c | `general-03c-tva-mismatch` | The user fixed SIRET, and now TVA fails. SIREN and SIRET are both held. |
| 04a | `general-04a-saving` | Nom du cabinet is saving: « Enregistrement… » with `loader-circle`, shown only after 400 ms. |
| 04b | `general-04b-saved` | Single field saved: « Enregistré » with a check, shown for 2 s, then a 150 ms fade. |
| 04c | `general-04c-saved-grouped` | Grouped identifier save: one « Enregistré » per field sent (SIREN, SIRET, TVA), with the new values. |
| 05 | `general-05-conflict` | Stale write on SIREN. The user's value is kept, with a `statut-attention` border and the conflict notice (« Enregistrer ma saisie »). The other fields show the fresh values. |
| 06a | `general-06a-long-content` | 120-character firm name (the control grows to 2 lines) and 60-character address lines, at 760 wide. |
| 06b | `general-06b-long-content-640` | 640 × 460 minimum window, scrolled to Identifiants. The header shows its bottom hairline and the TVA error wraps to 3 lines. |
| 07 | `general-07-maintenance` | Maintenance on: the #42 attention banner comes first, every control is disabled, and the typed Barreau « Lyon » is held (« Pas encore enregistré. »). |
| 08a | `general-08a-loading` | Loading: the intro and real group titles show, with 2 / 4 / 3 field skeletons (`surface-separateur` bars). They pulse, and stay static under reduced motion. |
| 08b | `general-08b-read-error` | Read error: the #42 placeholder `State=error` with « Réessayer », at 760 × 540. |
| 09a | `general-09a-text-150` | Larger text 150 %: postal code and city stack, and controls clamp to the column. |
| 09b | `general-09b-text-200` | Larger text 200 %: everything stacks, labels and help wrap, and values truncate inside their control. |
| 10a | `general-10a-onboarding-empty` | Onboarding « Profil du cabinet », empty. |
| 10b | `general-10b-onboarding-filled` | Onboarding, filled. |
| 10c | `general-10c-onboarding-errors` | Design sheet for onboarding after « Continuer »: SIREN invalid and TVA mismatch drawn together, with the focus moved to SIREN. The server returns only the first failure, so the app shows one error at a time (here SIREN invalid first). |

The onboarding frames (D13) have no cards. Each group is a plain heading with a hairline, and the fields save on
« Continuer » only, so they show no saving/saved feedback. The wizard progress and the Retour / Passer cette étape /
Continuer buttons are dashed **#46 annotations**: #46 owns them.

## Masters (Components › Forms · Général (#43))

| Master | Use |
|---|---|
| `Control / Input`, variants `State` = rest, hover, focus, error, attention, disabled, readonly | The text control: 36 tall, 0/12 padding, `rounded-petit`. |
| `Form / Field` | Label row (label + feedback slot), control, help, message and conflict notice. It has the booleans Help, Feedback, Message and Conflict. |
| `Form / Field message`, `Kind` = error, held | The error line and the held note. |
| `Settings / Saving feedback` | « Enregistrement… » with `loader-circle`. It is the sibling of the #42 `Settings / Saved feedback`. |
| `Form / Conflict notice` | The conflict notice: info icon, message, detail and a text button. |
| `Settings / Field group`, `Description` = no, yes | A settings group: `legende` title, optional description, then the card. |
| `Form / Plain group` | Onboarding group: a heading with a hairline and no card. |
| `Icon / circle-dashed` (in Icons · Lucide) | The held-note icon. It is new, and Lucide's own `circle-dashed`. |

## Element → token / Tailwind class

The spacing steps 1/2/3/4/6/8 are 4/8/12/16/24/32 px. Type uses the brand utilities only.

| Element | Classes |
|---|---|
| Content body | `px-6 pt-2 pb-8`, then a column `flex flex-col gap-4` (intro, banner, groups) |
| Intro paragraph | `corps text-texte-secondaire` |
| Groups stack | `flex flex-col gap-6` |
| Group block (title + description + card) | `flex flex-col gap-2` |
| Group title (`h2`) | `legende uppercase text-texte-secondaire` |
| Group description (Identifiants) | `corps text-texte-secondaire` |
| Group card (`role="group"`) | `bg-surface-surface border border-surface-bordure rounded-moyen p-4 flex flex-col gap-4` |
| Field | `flex flex-col gap-1` |
| Label row | `flex items-center justify-between`; label `libelle text-texte-principal` |
| « Enregistré » / « Enregistrement… » | `etiquette text-texte-secondaire inline-flex items-center gap-1`, with a 14 px icon: `check` in `text-statut-succes`, `loader-circle animate-spin` in `text-texte-secondaire` |
| Control, rest | `h-9 px-3 rounded-petit bg-surface-surface border border-surface-bordure-controle corps text-texte-principal` (the shadcn `Input`: `--input` = bordure-controle) |
| Placeholder | `placeholder:text-texte-secondaire` |
| Hover | `hover:bg-surface-survol` |
| Focus | `focus-visible:ring-2 ring-inset ring-marque-accent` (`--ring`) |
| Error | `border-statut-erreur` plus `aria-invalid` (`--destructive`) |
| Conflict (attention) | `border-statut-attention` |
| Read-only (Pays) | `bg-surface-barre-laterale border-transparent` |
| Disabled (maintenance) | `disabled:opacity-50` |
| Control widths | Nom, Adresse, Complément, Ville: `w-full`. Barreau and Pays: `w-60` (240). SIREN: `w-40` (160). SIRET and TVA: `w-56` (224). Code postal: `w-28` (112) at 640 and `w-32` (128) in onboarding. Ville gets `min-w-40`. At larger text, all widths become `max-w-full`. |
| Help | `corps text-texte-secondaire` (`aria-describedby`) |
| Error message | `corps text-statut-erreur flex gap-2`, with a 14 px `circle-alert` in `text-statut-erreur` |
| Held note | `etiquette text-texte-secondaire flex gap-2`, with a 14 px `circle-dashed` in `text-texte-secondaire` |
| Conflict notice | `bg-statut-attention-fond rounded-petit px-2.5 py-2 flex gap-2`; `info` 14 in `text-statut-attention`; message `etiquette text-texte-principal`; detail `etiquette text-texte-secondaire`; button `etiquette text-marque-primaire underline` |
| Maintenance banner | The #42 `Settings / Banner Tone=attention`, unchanged |
| Skeleton | Label bar `h-3 w-24`, control bar `h-9 w-full`, both `rounded-petit bg-surface-separateur animate-pulse motion-reduce:animate-none` |
| Read error | The #42 `Settings / Placeholder State=error`, unchanged |
| Onboarding column | `max-w-[480px] mx-auto pt-[116px] flex flex-col gap-6`; h1 `titre-page text-texte-principal`; intro `corps text-texte-secondaire` |
| Onboarding group heading | `pb-2 border-b border-surface-separateur`; title `corps-fort text-texte-principal`; description `corps text-texte-secondaire` |

## Departures from the UX spec (flag these to `ux` if they matter)

1. **The error text is `corps` (13/18)**, not the spec's `text-xs`. This matches the #41 kit field error, so every
   form in the app looks the same.
2. **The onboarding h1 is Inter `titre-page`**, not Newsreader. The other shell page titles are Inter `titre-page`,
   and Newsreader is kept for note content.
3. **At 640 the card interior is 336 px**, so postal code and city stay side by side (the city still has ≥ 160 px).
   They stack only when the interior cannot hold postal code + gap + the 160 px city minimum (112 + 12 + 160 =
   284 px), which in practice means larger text (09a/09b). This replaces the « below 360 px » rule of
   `general-ux.md` §2, which would stack them at 640.
4. **The larger-text frames are an approximation**: content laid out at the logical width and scaled ×1.5 / ×2, so
   stroke weights and paddings scale too. At 200 % long labels can break inside a word (« intracommunaut-aire »). In
   the app that is the browser's line breaking: add `hyphens-auto` on labels (with `lang="fr"`).
5. **« Enregistré » sits at the right edge of the full-width field row**, even for narrow controls (SIREN), so the
   feedback column lines up through a card.
6. **`loader-circle`** is used for « Enregistrement… », not `loader`, as in the #42 frames.
7. **A new icon, `circle-dashed`**, marks held values. It is distinct from `circle-alert` (error), so the held state
   does not read as a second error.

## Contrast (WCAG 2.2 AA)

Text needs 4.5:1. UI boundaries and icons need 3:1 (1.4.11). The ratios are computed from the `Harvey · Couleurs`
light and dark values. Disabled controls (maintenance, 50 % opacity) are exempt under 1.4.3.

| Pair | Min | Light | Dark |
|---|---|---|---|
| Label, value (`texte-principal`) on card | 4.5:1 | 16.68:1 ✓ | 13.56:1 ✓ |
| Help, description (`texte-secondaire`) on card | 4.5:1 | 6.64:1 ✓ | 6.50:1 ✓ |
| Intro, group title (`texte-secondaire`) on window (`surface-fond`) | 4.5:1 | 5.94:1 ✓ | 7.08:1 ✓ |
| Placeholder (`texte-secondaire`) on control | 4.5:1 | 6.64:1 ✓ | 6.50:1 ✓ |
| Value on hovered control (`surface-survol`) | 4.5:1 | 11.90:1 ✓ | 12.58:1 ✓ |
| Read-only value (Pays) on `surface-barre-laterale` | 4.5:1 | 13.42:1 ✓ | 14.77:1 ✓ |
| Error text (`statut-erreur`) on card | 4.5:1 | 6.25:1 ✓ | 7.35:1 ✓ |
| Error border (`statut-erreur`) against card | 3:1 | 6.25:1 ✓ | 7.35:1 ✓ |
| Control border (`surface-bordure-controle`) against card | 3:1 | 3.89:1 ✓ | 4.26:1 ✓ |
| Focus ring (`marque-accent`) against card | 3:1 | 5.89:1 ✓ | 7.71:1 ✓ |
| « Enregistré » check (`statut-succes`) on card | 3:1 | 5.56:1 ✓ | 7.90:1 ✓ |
| « Enregistré » text (`texte-secondaire`) on card | 4.5:1 | 6.64:1 ✓ | 6.50:1 ✓ |
| Conflict message (`texte-principal`) on `statut-attention-fond` | 4.5:1 | 13.96:1 ✓ | 12.18:1 ✓ |
| Conflict detail (`texte-secondaire`) on `statut-attention-fond` | 4.5:1 | 5.56:1 ✓ | 5.84:1 ✓ |
| « Enregistrer ma saisie » (`marque-primaire`) on `statut-attention-fond` | 4.5:1 | 8.54:1 ✓ | 6.64:1 ✓ |
| Conflict border, info icon (`statut-attention`) against card | 3:1 | 5.57:1 ✓ | 8.21:1 ✓ |

The card edge (`surface-bordure` against `surface-fond`) is decorative; the controls carry their own 3:1 boundary.

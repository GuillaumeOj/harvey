# Numbering UX: Réglages › Numérotation and the onboarding step (#72)

Input to `ui` (frames) and `front` (behaviour). Sources: `ux-brief.md`, `spec.md` (« D1 »…« D24 » below are its
decisions), `api-contract.md`, the validation keys of #69. Earlier rules apply unless restated: #42 `settings-ux.md`
(window, groups, maintenance, read error), #46 `onboarding-ux.md` (container), #41 kit (dialogs, buttons, fields).

UI copy is French with vouvoiement. In `fr.json`, put U+00A0 before `:` `?` `;` `!` and inside « », use `’` U+2019 and
`…` U+2026. The tables below show plain spaces. Sizes marked *proposal* are `ui`'s to adjust.

## 0. Summary of the choices

| Point | Choice | Reason |
|---|---|---|
| Preset names | « Année et numéro », « Format court », « Domaine et année », « Personnalisé » | They name what the reference shows. |
| Four cards | 2 × 2 at every normal width, 1 column when card A is under 22 rem | Four across gives 92 px per card at the 640 px minimum. |
| Reset and scope | A sentence for a preset, controls only with « Personnalisé » | A preset has nothing to decide. |
| Cards in Réglages | Arrows move the focus, `Espace` or `↩` selects | A selection overwrites pattern, reset and scope, so browsing must not select. |
| Chip label | Meaning and token (« Année `{YYYY}` ») | The meaning explains, the token links the chip to the field. |
| Disabled options | Vertical radios with the reason written under each | A tooltip on a disabled control is unreachable by keyboard. |
| Save | Footer of the format card: « Annuler les modifications », « Enregistrer », `⌘S` | It ends the block it saves, and « Prochain numéro » is visibly outside. |
| « Prochain numéro » | A second card with its own heading and button, after the footer | Nobody can read it as part of the format. |
| Leaving | Kit confirm dialog, initial focus « Annuler » | A stray `↩` neither saves nor loses. |
| Onboarding cards | Three full-width rows | The 480 px column cannot hold three cards side by side. |
| Custom format in onboarding | « Conserver mon format actuel » undoes a preset pick | A radio cannot be unchecked, and « Continuer » must be able to keep the format. |

One consequence of D2, kept as approved: choosing a preset and then « Personnalisé » starts from the preset's values, so a
typed pattern that was not saved is gone. Manual selection (above) prevents the accidental case.

## 1. Section layout

`h1` « Numérotation » (window header). Column: 488 px at 760, **368 px at 640** (window − the 224 px sidebar of
`--reglages-barre-laterale-largeur` − 2 × 24 px; the 200 px sidebar figures of `settings-ux.md` are out of date). The
section becomes `interactive` (the panel is no tab stop).

```
[maintenance banner]
DOSSIERS                                              h2
┌ card A: format ───────────────────────────────────┐
│ Format                                             │  radiogroup, 2 × 2 cards
│ [Année et numéro  ✓]   [Format court]              │
│ [Domaine et année  ]   [Personnalisé]              │
│ Réinitialisation : chaque année. Portée : globale. │  preset only
│ (custom only: Modèle, Réinitialisation, Portée)    │
├────────────────────────────────────────────────────┤
│ Prochaine référence        [Domaine d’activité ⌄]  │  picker only if needed
│ 2027-0042                                          │  mono
├────────────────────────────────────────────────────┤
│ Modifier le schéma ne renumérote pas les dossiers  │
│ existants.                                         │
│ status text     [Annuler les modifications] [Enregistrer] │
└────────────────────────────────────────────────────┘
┌ card B ───────────────────────────────────────────┐
│ Prochain numéro                                    │  h3
│ help                                               │
│ [ 43      ]  [Appliquer]                           │
│ Référence obtenue : 2027-0043                      │
└────────────────────────────────────────────────────┘
FACTURES                                              h2
┌────────────────────────────────────────────────────┐
│         (receipt) Disponible avec la facturation   │
└────────────────────────────────────────────────────┘
```

- Card A and card B belong to « Dossiers » (D1): one `h2`, 12 px between the cards, 24 px before « Factures ».
- Blocks inside card A are separated by hairlines, padding 16 px.
- « Factures »: empty state, Lucide `receipt` 20 px and the sentence, about 72 px high, nothing to click or focus.
- The form takes the target (`matter`) as a prop for #94 (D1).

## 2. Format

### 2.1 Cards

| Id | Name | Line | Example slot |
|---|---|---|---|
| `year` | Année et numéro | Repart à 1 chaque année. | `2027-0042` (from Rust) |
| `short_year` | Format court | Année sur deux chiffres. Repart à 1 chaque année. | `27/042` |
| `area_year` | Domaine et année | Une suite par domaine d’activité, qui repart à 1 chaque année. | `FAM-2027-001` |
| custom | Personnalisé | Composez votre propre modèle. | `pencil` icon, no example |

- Grid 2 × 2; one column when card A is under 22 rem. One radio-card component serves these cards and the onboarding
  rows (§7), with layout and activation as props.
- Card: name (`corps-fort`), line (12/16, secondary), example (mono) at the bottom. Equal height per row.
- Selected: 2 px `--primaire` border **and** a `circle-check` 16 px at the top right. Unselected: 1 px border, empty
  circle. Hover: `--surface-separateur`. Focus: full `--ring`, outside the border.
- One tab stop (the selected card). `←` `→` `↑` `↓` move the focus in reading order and stop at the ends; `Espace` or
  `↩` selects. This is not the Radix radio group default (which selects on arrow).
- The card shown at load is the preset whose pattern, reset and scope all match the stored scheme, else « Personnalisé »
  (D2). The same rule applies after a save and after an outside change of a clean form: a custom entry equal to a preset
  then shows as that preset, focus unchanged on « Enregistrer ». While editing, « Personnalisé » never jumps to a preset.
- With a preset, one line under the cards: « Réinitialisation : chaque année. Portée : globale. » or « …Portée : par
  domaine d’activité. » The controls are not rendered.

### 2.2 Pattern editor (« Personnalisé »)

In order: field, chips, width stepper, reset, scope. It appears under the cards; selecting the card does not move focus.

- **Field** « Modèle »: one line, mono, full width, no autocorrect, no autocapitalisation, no spellcheck. No `maxlength`
  (an insertion must not be cut silently). The counter « 87 / 100 » shows under it as `counterText(length, 100)` does
  (from 80 characters). Long patterns scroll inside the field. `↩` saves as `⌘S` does
  (§4.2).
- **Chips**, label « Ajouter au modèle », a `role="toolbar"` (one tab stop, `←` `→`, `Home`, `End`), wrapping:

| Chip (visible) | Inserts |
|---|---|
| Année `{YYYY}` | `{YYYY}` |
| Année courte `{YY}` | `{YY}` |
| Mois `{MM}` | `{MM}` |
| Numéro `{SEQ:4}` | `{SEQ:n}`, n = the stepper value, 4 without one |
| Domaine `{AREA}` | `{AREA}` |
| Client `{CLIENT}` | `{CLIENT}` |

  The token is `aria-hidden`, so the VoiceOver name is the visible word, under the toolbar name « Ajouter au modèle ». A
  chip inserts at the caret or replaces the selection, then focus returns to the field with the caret after the token
  (D4). Without an earlier caret it appends. Chips are never disabled by the pattern: a second number shows its error.
- **Width** « Chiffres du numéro »: − value +, range 1 to 8, rewrites `{SEQ:n}` in the field. One `role="spinbutton"`
  (`↑` `↓`, `Home`, `End`); the two buttons are mouse targets out of the tab order and hidden from VoiceOver. Enabled only
  when the pattern holds exactly one number; otherwise it shows « – » and the help « Le modèle doit contenir un seul
  numéro. » With a typed width out of range (`{SEQ:9}`), it shows that value and steps back into the range.
- Under `{CLIENT}` in the pattern: « Nécessite un code client sur chaque client. » (`info` icon, D5).
- The token reader (chips, stepper, disabled options) follows the engine: exact upper-case tokens, `{{` is a literal `{`.

### 2.3 Reset and scope

Two radio groups (`RadioOptions`, whose `help` line carries the reason; it gains a per-option `disabled`), vertical, «
Réinitialisation » (« Jamais », « Chaque année », « Chaque mois ») and « Portée » (« Globale », « Par domaine d’activité
»). Standard radio behaviour.

An unavailable option is disabled, with its reason on a second line (D7):

| Option | Missing | Reason shown |
|---|---|---|
| Chaque année | year | Ajoutez l’année au modèle. |
| Chaque mois | month and year / month / year | Ajoutez le mois et l’année au modèle. / Ajoutez le mois au modèle. / Ajoutez l’année au modèle. |
| Par domaine d’activité | `{AREA}` | Ajoutez le domaine d’activité au modèle. |

A **selected** option that becomes impossible stays checked and enabled-looking, without the reason line; the server's
error shows under the group. The form never changes a choice.

## 3. Preview

- Heading « Prochaine référence » (12/16, secondary), the reference below in mono, about 20 px, selectable, breaks anywhere when
  long.
- **Area picker** « Domaine d’activité »: select of the active areas (`useRefList("practice_area")`, inactive filtered
  out), shown when the pattern has `{AREA}` or the scope is per area (D10). Starts on `practice_area_id`. An area
  without a code reads « Droit de la famille (sans code) ». It sits right of the reference block; under it when the card
  is under 25.5 rem.
- `{CLIENT}`: the preview sends `DUPONT` and says « Aperçu avec le code client d’exemple DUPONT. »

| State | Shows |
|---|---|
| First load | Skeleton bar in place of the reference, `aria-busy`. |
| Updating (200 ms debounce, D9) | The previous reference stays, unchanged and undimmed, until the answer. No spinner, no flicker. |
| Scheme errors | « – » and « Corrigez le format pour voir la prochaine référence. » |
| Area without a code | « – », attention block (`triangle-alert`): « Le domaine « {area} » n’a pas de code. Ses dossiers ne pourront pas être numérotés. » Button « Ouvrir Listes de choix ». « Enregistrer » stays enabled (D8). |
| No active area | Same block: « Aucun domaine d’activité n’est actif. » Same button. No picker. |
| Preview call failed | « – », `circle-alert`, « Impossible de calculer l’aperçu. » and « Réessayer ». « Enregistrer » is disabled (no checked preview). |
| Preview refused in maintenance | Keeps the last answer; the window banner speaks. Refetched when it ends. |

The state and every preview are read again on `entity_changed` of `numbering_scheme`, `numbering_counter`, `ref_value` (a
code added in Listes de choix, an area deactivated) and, from #70, `matter` (a new matter moves the counter and sends no
`numbering_counter`). Without `ref_value`, the warning above would stay for the 30 s `staleTime` after the code is added.

They are also read again when the local day changes while the section is open, a midnight slept through included (the two
checks of `useMidnightRefresh` in `features/dashboard/query.ts`): the year, the month and the counter depend on the day.
These payloads carry no day: keep the last day seen and move it forward at each refresh, or the check would read again
every minute. Share the hook with the dashboard rather than copy it.

« Ouvrir Listes de choix » selects that section with the list « Domaines d’activité » chosen, through the guard of §6 when
the form has changes. Focus goes to the « Listes de choix » tab, as for any section change.

A failed first read of the section (`numbering_get`) shows the #42 section error block with « Réessayer »
(`SectionBoundary`). The groups are `SettingGroup`, the two warning blocks `Notice` (tone attention, no live role: the
announcer speaks).

## 4. Errors and save

### 4.1 Validation errors

Each error sits under its field: `pattern` under the field (after the counter), `reset` and `scope` under their group.
Several under one field stack, one line each with `circle-alert` 14 px, in the server's order. The field gets
`aria-invalid` and a destructive border; `aria-describedby` lists all its messages. Errors follow the preview, so they
change while typing; each is an `InlineError` with `alert={false}` (**not** `role="alert"`), the announcer speaks once
after a pause (§9).

| Key (`validation.` + server key) | French |
|---|---|
| `validation.numbering.pattern.too_long` | Le modèle ne peut pas dépasser 100 caractères. |
| `validation.numbering.pattern.unterminated` | Une accolade n’est pas refermée. |
| `validation.numbering.pattern.unknown_token` | Un élément entre accolades n’est pas reconnu. Remplacez-le à l’aide des boutons. |
| `validation.numbering.pattern.seq_width` | Le numéro doit compter de 1 à 8 chiffres. |
| `validation.numbering.pattern.seq_missing` | Ajoutez le numéro au modèle. |
| `validation.numbering.pattern.seq_multiple` | Le modèle ne doit contenir qu’un seul numéro. |
| `validation.numbering.reset.requires_year` | Pour repartir à 1, le modèle doit contenir l’année. |
| `validation.numbering.reset.requires_month` | Pour repartir à 1 chaque mois, le modèle doit contenir le mois. |
| `validation.numbering.scope.requires_area` | Pour numéroter par domaine, le modèle doit contenir le domaine d’activité. |
| `validation.numbering.area_code_missing` | Ce domaine d’activité n’a pas de code. |
| `validation.numbering.client_short_code_missing` | Ce client n’a pas de code. |
| `validation.numbering.area_required` | Choisissez un domaine d’activité. |
| `validation.numbering.next_below_one` | Le numéro doit être au moins égal à 1. |
| `validation.numbering.next_too_large` | Le numéro ne peut pas dépasser 99999999. |
| `validation.numbering.next_below_current` | Le numéro ne peut pas être inférieur au numéro actuel, {next}. |

Messages come from `keyMessage("validation", key)`, which gains a `params` argument passed to `t`, so that `{next}` is
filled on every path (field and dialog). `validation.ref.wrong_list` exists and is reused. The `numbering.invoice.*`
keys are for #94. `area_code_missing` and `client_short_code_missing` normally show as the blocks of §3, not as these
field messages.

### 4.2 Footer of card A

Notice « Modifier le schéma ne renumérote pas les dossiers existants. » (always visible, D11, `info` icon). Under it the
status text left, buttons right; the row wraps with « Enregistrer » last.

| State | Status text | « Annuler les modifications » | « Enregistrer » |
|---|---|---|---|
| No change | none | hidden | disabled |
| Changed, valid, preview current | Modifications non enregistrées. | shown | enabled |
| Changed, preview pending or failed | Modifications non enregistrées. | shown | disabled |
| Changed, invalid | Corrigez les erreurs pour enregistrer. | shown | disabled |
| In progress (label after 400 ms) | none | disabled | « Enregistrement… » |
| Saved | `check` « Enregistré » for 2 s | hidden | disabled |
| Failed | `circle-alert` + `formatAppError(err)`, `role="alert"` | shown | enabled |

- Disabled here means `aria-disabled` (the button keeps focus), with the status text in `aria-describedby`.
- « Annuler les modifications » restores the stored scheme and its card, with no question; focus goes to the selected
  card.
- « Enregistré » and the 400 ms label use `useSavedFeedback` and `SAVING_VISIBLE_AFTER_MS`.
- `numbering_update` returns the new state: it goes in the cache and the checked preview stays; no read of its own, the event of §3
  reads once.
- `⌘S` anywhere in the section = « Enregistrer » when enabled. While the preview is pending, `⌘S` and `↩` in « Modèle » flush
  the debounce, wait for the answer, then save if it has no blocking error, as §6 does. Otherwise nothing is saved: the
  errors, or the failed preview, show as usual. An edit made during the wait cancels the save.
- A save refused by the server shows the field errors through a new preview; focus stays on the button.
- Typed values are compared trimmed with the stored pattern, reset and scope. Back to the stored values means no change.

## 5. « Prochain numéro » (card B)

- `h3` « Prochain numéro », help: « Pour reprendre une numérotation en cours. Le compteur peut avancer, jamais revenir en
  arrière. »
- Per area (saved scope): second help line « Compteur du domaine « {area} », choisi dans l’aperçu ci-dessus. »
- Field (numeric keyboard, mono, 9 characters at most, about 140 px), filled with the current number, and « Appliquer »
  (secondary). Digits as typed, no thousands separator. Under them « Référence obtenue : 2027-0043 ».
- It always acts on the **saved** scheme (D12). It reads the preview of card A (`start_at: null`) for the current number
  and the resulting reference; a call with `start_at` is made only for a typed number that differs.

| State | Behaviour |
|---|---|
| Current value | « Appliquer » disabled (D14). « Référence obtenue » shows the next reference. |
| Typing | Preview with `start_at` after 200 ms; the previous line stays until the answer; « Appliquer » disabled meanwhile. |
| Empty | No call. No error, line hidden, « Appliquer » disabled. Leaving the field empty restores the current number. |
| Not a whole number | No call. « Saisissez un nombre entier. » |
| Below current / below 1 / too large | The message of §4.1 under the field (`{next}` = `next_value`); line hidden; disabled. |
| Form has unsaved changes | Field and button disabled, « Enregistrez vos modifications avant de changer le prochain numéro. » |
| Area without a code, or no active area | Disabled, « Ajoutez un code à ce domaine pour changer le prochain numéro. » (without area: « Activez un domaine d’activité pour changer le prochain numéro. ») |
| Preview call failed | « Impossible de calculer l’aperçu. », disabled; typing or « Réessayer » retries. |
| Counter changed elsewhere | An untouched field takes the new number; a typed one is kept and checked again. |

`↩` in the field = « Appliquer ». A typed, unapplied number is **not** an unsaved change: leaving drops it silently,
because it was never asked for.

**Confirmation** (kit `ConfirmDialog`, tone neutral, initial focus « Annuler »):

- Title « Passer au numéro {value} ? »
- « Le prochain dossier aura la référence {reference}. » (reference in mono)
- With `{CLIENT}` in the pattern, right under it: « Aperçu avec le code client d’exemple DUPONT. »
  (`settings.numbering.preview.client_sample`): the real reference takes the client's own code.
- Per area: « Domaine d’activité : {area}. Les autres domaines ne changent pas. »
- Yearly: « La numérotation repartira à 1 l’année prochaine. » Monthly: « La numérotation repartira à 1 le mois
  prochain. »
- « Le compteur ne pourra pas revenir en arrière. »
- Buttons « Annuler », « Appliquer ».

After success: dialog closes, « Enregistré » shows 2 s beside the button, focus goes to the field, announced (§9). The
`entity_changed` of `numbering_counter` refreshes the state and the preview (§3): no read of its own. On
`next_below_current` (the counter moved meanwhile): the dialog closes, data refetches, the field error shows. Other
failures stay in the dialog, which offers « Appliquer » again. « Annuler » returns focus to « Appliquer ».

## 6. Leaving with unsaved changes

Triggers (D16): another section (click, `↑` `↓` `Home` `End` in the list, `⌘⇧]` `⌘⇧[`), a section asked for by the main
window, « Ouvrir Listes de choix », closing the window (red button, `⌘W`). `⌘Q` does not ask (D17). The section on screen
does not change until the answer.

| | Valid (« Enregistrer » would be enabled) | Not saveable (invalid, preview failed, maintenance) |
|---|---|---|
| Title | Enregistrer vos modifications ? | Abandonner vos modifications ? |
| Text | La numérotation des dossiers a des modifications non enregistrées. | La numérotation des dossiers ne peut pas être enregistrée pour le moment. Si vous quittez, vos modifications seront perdues. |
| Buttons | « Enregistrer » (primary), « Annuler », « Abandonner » (stacked, kit `alternative`) | « Annuler », « Abandonner » (side by side, neutral) |

Initial focus « Annuler ». `Échap` and the scrim = « Annuler ». A pending debounce is flushed, and its answer awaited,
before the dialog chooses its variant. `role="alertdialog"`, named by the title, described by the text.

| Answer | Then | Focus |
|---|---|---|
| Enregistrer, success | Save, then go (or close) | The target section's tab |
| Enregistrer, failure | Stay; the request is dropped; footer error | « Enregistrer » in the footer, scrolled into view |
| Abandonner | Drop changes, go (or close) | The target section's tab |
| Annuler | Stay, nothing changes | Where it was: the field or control; from the list, the « Numérotation » tab |

- One path in `SettingsApp`: every trigger calls the same section request (target section, or close, plus an optional
  list for « Ouvrir Listes de choix »), and the section registers its guard with it. It extends the existing `asked`
  queue, so a new request replaces the target (a close wins), a request waits behind the « Prochain numéro »
  confirmation, and a request for « Numérotation » does nothing.
- The list is selected only when the navigation goes through.
- Once a request is answered, the stored section (`ui.settings_section`) is the one on screen. A click does not write it
  before; the main window's request has already written it (#42), so « Annuler » and a failed save write « Numérotation »
  back.

## 7. Onboarding step « Numérotation des dossiers »

Container of #46, between « Sauvegarde » and « Terminé » (« Étape 4 sur 5 »). Blocks, 24 px apart:

1. `h1` « Numérotation des dossiers ».
2. « Harvey attribue une référence à chaque nouveau dossier. Choisissez son format, par exemple pour continuer votre
   numérotation actuelle. »
3. Radiogroup « Format »: the three presets as full-width rows. Left: radio, name, line; right: example in mono (under the
   text when the column is under 24 rem). Selected: 2 px `--primaire` border and filled radio.
4. Under the `area_year` line, always: « Utilise le code du domaine d’activité, modifiable dans Réglages › Listes de
   choix. » Every seeded area has a code, so it must not read as something left to do.
5. « Pour un format sur mesure, ou pour fixer le prochain numéro, ouvrez Réglages › Numérotation après la
   configuration. » (secondary, plain text, no link).

- The preset in force is selected (D19). Standard radio behaviour (arrows select; nothing typed can be lost). One tab
  stop; with nothing selected it is the first row.
- The primary button (« Continuer » or « Terminer ») sends the selection; « Passer cette étape » changes nothing; no custom pattern here. The step omits
  `enterSubmits`, so the container already gives `⌘↩` and leaves `↩` alone.
- A selection other than the initial one marks the step dirty (the container's « Les informations saisies ne seront pas
  enregistrées. » hint).
- `current` changing elsewhere moves the selection only if the user has not picked.

**Custom format in force** (D20): block above the rows, « Votre format actuel » and the pattern in mono (wraps), then
« {action} le conserve. » No row is selected. After a pick the sentence becomes « {action} remplacera ce format. » and a
link button « Conserver mon format actuel » appears; it clears the selection and focuses the first row. `{action}` is the
label of the primary button, which the container passes to the step: « Continuer » on a first run, « Terminer » when the
step comes last in « Nouvelles étapes » (D24), the usual way to meet a custom format here.

**Failed save**: the container's existing slot (`errorSlot`): « Cette étape n’a pas pu être enregistrée. » and its
sentence. Selection kept, focus on the primary button. The container has no maintenance look of its own: this is its
maintenance state.

**End step** (existing #46 screens): skipped, « Presque terminé », row « Numérotation des dossiers », « Réglages ›
Numérotation », « Ouvrir ». Done, « Tout est en place », no row. A skipped step already in use is not listed (D23).

**« Nouvelles étapes » card** (D24): `hash` icon, « Numérotation des dossiers », « Choisissez le format de numérotation
de vos dossiers. » Dialog alone: singular lead. Then « Étape 1 sur 1 » with « Terminer ».

## 8. Keyboard, focus and states

Tab order in Réglages: section list → cards → (custom: field, chips, width, reset, scope) → area picker → « Ouvrir Listes
de choix » or « Réessayer » → « Annuler les modifications » → « Enregistrer » → number field → « Appliquer ». Hidden
items are skipped. `Échap` does nothing outside a select or dialog. Opening the section leaves focus on its tab.

| State | Focus | VoiceOver | Maintenance | 640 × 460 | 150 % / 200 % |
|---|---|---|---|---|---|
| Loading | stays on the tab | « Chargement des réglages » | banner, skeleton kept | one column, scrolls | skeletons grow |
| Preset | selected card | radio, name, line, example | all controls disabled | cards 2 × 2 | cards in 1 column |
| Custom, valid | where the user is | §9 | field read as « estompé », typed draft kept | chips wrap | chips and footer wrap, stepper under its label |
| Invalid | stays in the field | errors after a pause | same | errors wrap in the column | same |
| Area without code | unchanged | announced once | button « Ouvrir » stays enabled (navigation) | picker under reference | same |
| Saving, saved, failed | « Enregistrer » | §9 | save disabled | footer wraps | buttons stacked left, « Enregistrer » last |
| Card B, any | field or button | label, help, error | disabled | field and button on one row | button under the field |
| Factures | none | group « Factures », the sentence | unchanged | unchanged | wraps |
| Leave dialog | « Annuler » | alertdialog, title, text | variant without « Enregistrer » | text scrolls, buttons visible | same |
| Confirmation | « Annuler » | alertdialog | « Appliquer » disabled | same | same |
| Onboarding | `h1` on arrival | radiogroup | message slot | column scrolls, pied fixed | rows stack example under text |

- Light and dark: tokens only. No state relies on colour: selection has a check or filled radio and a thicker border,
  errors and warnings have an icon and a sentence, disabled options have a reason.
- Maintenance keeps the draft (unlike autosave rows): it was never written. After it ends, a clean form refreshes and a
  changed one is kept (D18).

## 9. VoiceOver names and announcements

- Card group: radiogroup « Format ». Each card: name = the preset name; description = its line, then « Exemple :
  2027-0042 ».
- Field « Modèle »: described by a spoken reading of the pattern, then the errors: « Le modèle contient : année, tiret,
  numéro sur 4 chiffres. » Words: année, année sur deux chiffres, mois, numéro sur n chiffres, code du domaine, code
  client, tiret, barre oblique, point, espace; other text is read as it is. The chips are toolbar « Ajouter au modèle ».
- Reference: region of the preview, labelled « Prochaine référence ».
- Announcements go to the window's polite announcer, never on first load:

| When | Text |
|---|---|
| A chip inserted | {element} ajouté au modèle. |
| Values changed and stable for 1 s, valid | Prochaine référence : {reference} |
| Same, invalid | each error message once, joined; not repeated while unchanged |
| Area warning appears | the warning sentence |
| « Référence obtenue » stable for 1 s | Référence obtenue : {reference} |
| Saved | Numérotation des dossiers : enregistré (`savedAnnouncement`) |
| Number applied | Prochain numéro : {value}. Prochaine référence : {reference}. |
| Changes cancelled | Modifications annulées. |

## 10. i18n keys

### Existing, reused

`settings.section.numbering`, `settings.saved`, `settings.saved_announce`, `settings.a11y.loading`,
`settings.maintenance.*`, `settings.error.*`, `error.storage`, `error.internal`, `error.maintenance`, `error.not_found`,
`form.counter`, `confirm.cancel`, `validation.ref.wrong_list`, `onboarding.step.numbering.label`,
`onboarding.step.numbering.summary`, `onboarding.reminder.step.numbering`, `onboarding.action.*`, `onboarding.error.save`,
`onboarding.done.*`, `onboarding.new_steps.*`.

### New (all keys below, and the `validation.numbering.*` keys of §4.1)

Shared by Réglages and onboarding:

| Key | French |
|---|---|
| `numbering.format` | Format |
| `numbering.preset.year.label` | Année et numéro |
| `numbering.preset.year.help` | Repart à 1 chaque année. |
| `numbering.preset.short_year.label` | Format court |
| `numbering.preset.short_year.help` | Année sur deux chiffres. Repart à 1 chaque année. |
| `numbering.preset.area_year.label` | Domaine et année |
| `numbering.preset.area_year.help` | Une suite par domaine d’activité, qui repart à 1 chaque année. |
| `numbering.preset.custom.label` | Personnalisé |
| `numbering.preset.custom.help` | Composez votre propre modèle. |
| `numbering.a11y.example` | Exemple : {example} |

Spoken reading of a pattern:

| Key | French |
|---|---|
| `numbering.spoken.pattern` | Le modèle contient : {parts}. |
| `numbering.spoken.year` | année |
| `numbering.spoken.short_year` | année sur deux chiffres |
| `numbering.spoken.month` | mois |
| `numbering.spoken.seq.one` | numéro sur {count} chiffre |
| `numbering.spoken.seq.other` | numéro sur {count} chiffres |
| `numbering.spoken.area` | code du domaine |
| `numbering.spoken.client` | code client |
| `numbering.spoken.hyphen` | tiret |
| `numbering.spoken.slash` | barre oblique |
| `numbering.spoken.dot` | point |
| `numbering.spoken.space` | espace |

Réglages:

| Key | French |
|---|---|
| `settings.numbering.group.matters` | Dossiers |
| `settings.numbering.group.invoices` | Factures |
| `settings.numbering.invoices.empty` | Disponible avec la facturation |
| `settings.numbering.summary.global` | Réinitialisation : chaque année. Portée : globale. |
| `settings.numbering.summary.area` | Réinitialisation : chaque année. Portée : par domaine d’activité. |
| `settings.numbering.pattern` | Modèle |
| `settings.numbering.chips` | Ajouter au modèle |
| `settings.numbering.chip.year` | Année |
| `settings.numbering.chip.short_year` | Année courte |
| `settings.numbering.chip.month` | Mois |
| `settings.numbering.chip.seq` | Numéro |
| `settings.numbering.chip.area` | Domaine |
| `settings.numbering.chip.client` | Client |
| `settings.numbering.chip.added` | {element} ajouté au modèle. |
| `settings.numbering.width` | Chiffres du numéro |
| `settings.numbering.width.unavailable` | Le modèle doit contenir un seul numéro. |
| `settings.numbering.client_required` | Nécessite un code client sur chaque client. |
| `settings.numbering.reset` | Réinitialisation |
| `settings.numbering.reset.never` | Jamais |
| `settings.numbering.reset.yearly` | Chaque année |
| `settings.numbering.reset.monthly` | Chaque mois |
| `settings.numbering.scope` | Portée |
| `settings.numbering.scope.global` | Globale |
| `settings.numbering.scope.practice_area` | Par domaine d’activité |
| `settings.numbering.need.year` | Ajoutez l’année au modèle. |
| `settings.numbering.need.month` | Ajoutez le mois au modèle. |
| `settings.numbering.need.month_year` | Ajoutez le mois et l’année au modèle. |
| `settings.numbering.need.area` | Ajoutez le domaine d’activité au modèle. |
| `settings.numbering.preview.title` | Prochaine référence |
| `settings.numbering.preview.area` | Domaine d’activité |
| `settings.numbering.preview.area_no_code_option` | {area} (sans code) |
| `settings.numbering.preview.client_sample` | Aperçu avec le code client d’exemple {code}. |
| `settings.numbering.preview.fix_format` | Corrigez le format pour voir la prochaine référence. |
| `settings.numbering.preview.area_no_code` | Le domaine « {area} » n’a pas de code. Ses dossiers ne pourront pas être numérotés. |
| `settings.numbering.preview.no_area` | Aucun domaine d’activité n’est actif. |
| `settings.numbering.preview.open_lists` | Ouvrir Listes de choix |
| `settings.numbering.preview.failed` | Impossible de calculer l’aperçu. |
| `settings.numbering.preview.announce` | Prochaine référence : {reference} |
| `settings.numbering.notice` | Modifier le schéma ne renumérote pas les dossiers existants. |
| `settings.numbering.status.dirty` | Modifications non enregistrées. |
| `settings.numbering.status.invalid` | Corrigez les erreurs pour enregistrer. |
| `settings.numbering.cancel` | Annuler les modifications |
| `settings.numbering.cancelled` | Modifications annulées. |
| `settings.numbering.save` | Enregistrer |
| `settings.numbering.saving` | Enregistrement… |
| `settings.numbering.next.title` | Prochain numéro |
| `settings.numbering.next.help` | Pour reprendre une numérotation en cours. Le compteur peut avancer, jamais revenir en arrière. |
| `settings.numbering.next.area` | Compteur du domaine « {area} », choisi dans l’aperçu ci-dessus. |
| `settings.numbering.next.apply` | Appliquer |
| `settings.numbering.next.result` | Référence obtenue : {reference} |
| `settings.numbering.next.not_integer` | Saisissez un nombre entier. |
| `settings.numbering.next.unsaved` | Enregistrez vos modifications avant de changer le prochain numéro. |
| `settings.numbering.next.no_code` | Ajoutez un code à ce domaine pour changer le prochain numéro. |
| `settings.numbering.next.no_area` | Activez un domaine d’activité pour changer le prochain numéro. |
| `settings.numbering.next.applied` | Prochain numéro : {value}. Prochaine référence : {reference}. |
| `settings.numbering.confirm.title` | Passer au numéro {value} ? |
| `settings.numbering.confirm.reference` | Le prochain dossier aura la référence {reference}. |
| `settings.numbering.confirm.area` | Domaine d’activité : {area}. Les autres domaines ne changent pas. |
| `settings.numbering.confirm.yearly` | La numérotation repartira à 1 l’année prochaine. |
| `settings.numbering.confirm.monthly` | La numérotation repartira à 1 le mois prochain. |
| `settings.numbering.confirm.irreversible` | Le compteur ne pourra pas revenir en arrière. |
| `settings.numbering.leave.title` | Enregistrer vos modifications ? |
| `settings.numbering.leave.text` | La numérotation des dossiers a des modifications non enregistrées. |
| `settings.numbering.leave.invalid_title` | Abandonner vos modifications ? |
| `settings.numbering.leave.invalid_text` | La numérotation des dossiers ne peut pas être enregistrée pour le moment. Si vous quittez, vos modifications seront perdues. |
| `settings.numbering.leave.discard` | Abandonner |

« Réessayer » reuses `settings.error.retry`.

Onboarding:

| Key | French |
|---|---|
| `onboarding.numbering.intro` | Harvey attribue une référence à chaque nouveau dossier. Choisissez son format, par exemple pour continuer votre numérotation actuelle. |
| `onboarding.numbering.area_codes` | Utilise le code du domaine d’activité, modifiable dans Réglages › Listes de choix. |
| `onboarding.numbering.custom_hint` | Pour un format sur mesure, ou pour fixer le prochain numéro, ouvrez Réglages › Numérotation après la configuration. |
| `onboarding.numbering.current` | Votre format actuel |
| `onboarding.numbering.current.keep` | {action} le conserve. |
| `onboarding.numbering.current.replace` | {action} remplacera ce format. |
| `onboarding.numbering.current.restore` | Conserver mon format actuel |

## 11. Frames for `ui`

A state already shown in a full frame is not redrawn in a strip. Settings frames on page `Settings · Numbering`, step
frames on `Onboarding`. Each light and dark; 760 × 540 unless said (full scrolled height where the content is longer).

1. Preset « Année et numéro », at rest (whole section, « Factures » included).
2. Same at 640 × 460.
3. Preset « Domaine et année » with the area picker.
4. « Personnalisé », valid, with `{CLIENT}`, changes not saved (card B disabled).
5. « Personnalisé » with several errors, a checked option that became impossible, disabled options with reasons.
6. Long pattern (100 characters) with counter and wrapped reference.
7. Preview states (component strip): first load, area without code, no active area, failed, fix the pattern.
8. Footer strip: no change, dirty, invalid, saving, saved, failed.
9. Card and chip states: rest, hover, selected, focus-visible, disabled.
10. Card B strip: current value, typing with result, below current, too large, unsaved, no code, applied; per-area scope.
11. Confirmation « Prochain numéro » (per area, yearly).
12. Leave dialog: with « Enregistrer » and without.
13. Maintenance: custom form disabled under the banner.
14. Loading and section read error.
15. Section at 150 % (640 wide) and 200 % (760 wide), preset and custom.
16. Onboarding: default selection; custom format in force; custom with a preset picked; failed save.
17. Onboarding at 150 % and 200 %.
18. End step: this step skipped; everything done.
19. « Nouvelles étapes » dialog with the numbering card, and « Étape 1 sur 1 » with « Terminer ».

# Général UX: layout, states, copy, keyboard (#43)

Input to `ui` (frames, page `Settings · Général` in Harvey.figcraft) and `front` (behaviour). Sources: `ux-brief.md`,
`spec.md` (decisions 7–10), `api-contract.md`, #42 `settings-ux.md` (section layout, « Enregistré », maintenance,
loading, error) and #41 `kit-ux.md` §6 (form kit). Anything not restated here is the #42 / #41 rule unchanged.
Vocabulary: **champ** = form field, **groupe** = card with a title. *Proposal for ui* = a size `ui` may adjust.

Typography of strings: U+00A0 before `:` `?` `!` `;` and inside « »; `’` U+2019; `…` U+2026. The tables show normal
spaces. Vouvoiement, no exclamation mark.

## 1. Decisions asked by the brief

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| D1 | Row pattern or stacked form | **Stacked fields** (label above, control below, help under) inside the #42 group cards. The `SettingRow` (label left, control right) is not used. | A 200-character name, a postal-code + city pair and 14-digit identifiers need the full card width; a 200–280 px control column would clip them, and at 392 px the row would stack anyway. The card, group title, hairline and 24 px rhythm stay #42's. |
| D2 | Groups | Three, in this order: **Cabinet** (name, barreau), **Adresse** (line 1, line 2, postal code + city, country), **Identifiants** (SIREN, SIRET, TVA). | Identity first, then where, then the legal numbers, which are the only fields that depend on each other. |
| D3 | Intro line | **Yes**, under the `h1`, `text-sm` secondary, max 2 lines: « Ces informations figurent sur vos factures. Tous les champs sont facultatifs et s’enregistrent au fur et à mesure. » | Says why it matters, that nothing is required (onboarding is skippable) and that there is no Save button. |
| D4 | « (facultatif) » marker | **Not shown** on any label here. | Every field is optional, so the marker would appear ten times; #41 §8.1 itself calls this case redundant. The intro says it once. `front`: `Field` needs a way to omit the marker (§11). |
| D5 | Grouped display of SIREN / SIRET / TVA | **Yes**, display grouped, store digits. SIREN `732 829 320`, SIRET `732 829 320 00074`, TVA `FR44 732 829 320`. Any spacing accepted on input and paste. | Matches how these numbers are written on a Kbis and eases checking by eye. Re-formatted on blur and after a save, never while typing. Groups use U+00A0 so a number never wraps. |
| D6 | « Calculer depuis le SIREN » | **No.** | The error « les 9 derniers chiffres doivent être le SIREN » and the help text already explain the structure; a button adds noise for a one-time entry and the user still has to check it. |
| D7 | Unsaved marker | **No dot or badge.** Exception: a *held* value, see §6.3 (note « Pas encore enregistré »). | Autosave debounces in 600 ms, so a pending state is invisible by design. A value that stays unsaved because of an error elsewhere is the only case where the user could lose it silently, and gets a note. |
| D8 | `Échap` | **Reverts the focused field** to its stored value (clears its error / conflict note, cancels a pending debounce). A field with no unsaved change: nothing happens, the window never closes (#42). | Gives a way out of an invalid value without retyping. |
| D9 | `↩` | Saves the focused field at once (for an identifier: its group's dirty fields). Focus stays. | As `SettingRow`. |
| D10 | Identifiers and the 600 ms debounce | **SIREN, SIRET and TVA save on blur or `↩` only, not on the debounce.** Other text fields keep blur / `↩` / 600 ms. | A half-typed number is always invalid; the debounce would flash « n’est pas valide » while the user is still typing. *This narrows spec decision 8 for these three fields; `lead` please confirm.* |
| D11 | Conflict placement | **Under the field being saved** (first dirty field of the group), as a notice, with a one-click retry. §6.5. | The error is about that user action; the other fields just show fresh values. |
| D12 | Name field | **Auto-grow**: one line, grows to 3 lines, then scrolls. `↩` saves (no manual line break; pasted line breaks become spaces). | A 120-char name must not be clipped. Address lines stay single line (a line is < 60 characters in practice). |
| D13 | Onboarding variant | Same fields and groups, **no cards**, 480 px column, no per-field « Enregistré », **saves once on « Continuer »**. §9. | A wizard step is a page, not a settings panel; one explicit action matches the step's buttons. |

## 2. Layout

Content body per #42 §3: column max 600 px (536 at 760 px, 392 at the 640 px minimum), 24 px side padding.
Top to bottom: intro (D3), maintenance banner if active, then the three groups, 24 px apart. The `h1` « Général » is
the content header.

```
Général                                               (header, h1)
Ces informations figurent sur vos factures. Tous les champs sont …

CABINET                                               (h2, text-xs medium)
┌────────────────────────────────────────────────────┐
│ Nom du cabinet                         ✓ Enregistré │
│ [ Cabinet Martin & Associés                      ] │
│ Tel qu’il doit apparaître sur vos factures.         │ (counter only from 80 %)
│                                                     │ (no hairline between
│ Barreau                                             │  fields: 16 px gap)
│ [ Paris                  ]                          │
│ Barreau d’inscription du cabinet, par exemple Paris.│
└────────────────────────────────────────────────────┘
ADRESSE
┌────────────────────────────────────────────────────┐
│ Adresse                                             │
│ [ 12 rue des Archives                            ] │
│ Complément d’adresse                                │
│ [                                                ] │
│ Code postal           Ville                         │
│ [ 75003     ]         [ Paris                    ] │
│ Pays                                                │
│ [ France  (grisé, lecture seule) ]                  │
│ Pour l’instant, seuls les cabinets en France …      │
└────────────────────────────────────────────────────┘
IDENTIFIANTS
Ces trois numéros sont vérifiés ensemble : le SIRET et …
┌────────────────────────────────────────────────────┐
│ SIREN                                               │
│ [ 732 829 320     ]                                 │
│ 9 chiffres, sur votre extrait Kbis ou l’avis de …   │
│ SIRET                                               │
│ [ 732 829 320 00074    ]                            │
│ N° de TVA intracommunautaire                        │
│ [ FR44 732 829 320     ]                            │
└────────────────────────────────────────────────────┘
```

- **Card interior:** padding 16 px, 16 px between fields (no inner hairlines: fields are not rows). Field frame is the
  #41 §6.1 one (label 14 px medium, 4 px gap, control 36 px, help 13 px muted, error below help).
- **Group description** (identifiants only): a `text-xs` secondary line between the title and the card, wraps, max 2
  lines. `aria-describedby` of the group. *Small addition to the #42 group (optional prop).*
- **Widths** *(proposal for ui)*: name, address, complement full width; barreau 240 px; postal code 128 px + 12 px gap
  + city flexible (min 160 px); country 240 px; SIREN 160 px; SIRET 224 px; TVA 224 px. At 392 px the card interior is
  360 px: postal code 112 px, city the rest; widths above 360 px clamp to 100 %. Postal code and city are two
  fields side by side with two labels; they stack only when the interior cannot hold postal code + gap + the
  160 px city minimum (112 + 12 + 160 = 284 px), so they stay side by side at the 640 minimum (336 px interior) and
  stack at larger text. *(Changed by `ui`; it was « below 360 px », which would stack them at 640.)*
- **Country:** #41 read-only field (no border, muted fill, focusable, `aria-readonly`), value « France ». It is a real
  tab stop (read-only controls are focusable, and VoiceOver reads it).
- **« Enregistré »:** on the **label line, right-aligned** in the field's width (`check` 14 px in `--statut-succes`
  + « Enregistré » `text-xs` secondary). Absolute, so nothing moves. 2 s visible then 150 ms fade, as #42 §3.2.
- **Counter** (#41): from 80 % of the limit, « 168 / 200 » at the trailing edge of the help line. Limits: name 200,
  address lines 200, postal code 20, city 100, barreau 100. The control stops accepting characters at the limit.

## 3. Fields: label, placeholder, help, width

| Field (`FirmProfile`) | Label | Placeholder | Help text | Limit |
|---|---|---|---|---|
| `name` | Nom du cabinet | Cabinet Martin & Associés | Tel qu’il doit apparaître sur vos factures. | 200 |
| `bar` | Barreau | Paris | Barreau d’inscription du cabinet, par exemple Paris. | 100 |
| `address_line1` | Adresse | 12 rue des Archives | none | 200 |
| `address_line2` | Complément d’adresse | Bâtiment, étage, escalier… | none | 200 |
| `postal_code` | Code postal | 75003 | none | 20 |
| `city` | Ville | Paris | none | 100 |
| `country` | Pays | (value « France ») | Pour l’instant, seuls les cabinets en France sont pris en charge. | read-only |
| `siren` | SIREN | 123 456 789 | 9 chiffres, sur votre extrait Kbis ou l’avis de situation Insee. | 9 digits |
| `siret` | SIRET | 123 456 789 00012 | 14 chiffres : le SIREN suivi du numéro d’établissement. | 14 digits |
| `vat_number` | N° de TVA intracommunautaire | FR12 345 678 901 | Commence par FR, suivi d’une clé de 2 chiffres et du SIREN. | FR + 11 |

Labels confirmed as the brief proposes. Placeholders are format examples (obviously fake numbers, not a valid
checksum, so they are never read as a stored value). Help texts are `aria-describedby`. The placeholder is never the
only carrier of the format (help carries it).

Group titles: **Cabinet**, **Adresse**, **Identifiants**. Identifiants description: « Ces trois numéros sont vérifiés
ensemble : le SIRET et le numéro de TVA doivent correspondre au SIREN. »

## 4. Field error messages

One message per key of `api-contract.md`. Catalog key `validation.firm.<key>` (`mapAppErrorToForm`). Shown under the
help text, `circle-alert` 14 px + message, `text-xs` `--destructive`, `role="alert"`, with the hidden prefix
« Erreur : » (#41).

| Key | Field | French message |
|-----|-------|----------------|
| `firm.siren_invalid` | siren | Ce SIREN n’est pas valide. Il comporte 9 chiffres. |
| `firm.siret_invalid` | siret | Ce SIRET n’est pas valide. Il comporte 14 chiffres. |
| `firm.siret_siren_mismatch` | siret | Les 9 premiers chiffres du SIRET doivent être le SIREN. |
| `firm.vat_number_invalid` | vat_number | Ce numéro de TVA n’est pas valide. Harvey accepte les numéros français : FR, une clé de 2 chiffres, puis le SIREN. |
| `firm.vat_siren_mismatch` | vat_number | Les 9 derniers chiffres du numéro de TVA doivent être le SIREN. |
| `firm.too_long` | name, address, postal, city, bar | Ce texte est trop long. |
| `firm.country_invalid` | country | Ce pays n’est pas valide. |
| `firm.late_rate_invalid` | late_rate_bp | Le taux doit être supérieur ou égal à zéro. |

`firm.too_long` carries no limit (the key has no parameter); in practice the control blocks typing at the limit and
shows the #41 message « Ce champ ne peut pas dépasser {max} caractères. » on a pasted overflow, so the server message
is a fallback. `firm.country_invalid` and `firm.late_rate_invalid` cannot be reached from Général (read-only country,
no rate field); they exist in the catalog for completeness, with no frame. Other write failures: `error.storage`,
`error.internal` (#42), shown on the field that was saved.

## 5. Other strings

| Key | French |
|-----|--------|
| `settings.general.intro` | Ces informations figurent sur vos factures. Tous les champs sont facultatifs et s’enregistrent au fur et à mesure. |
| `settings.general.group.firm` | Cabinet |
| `settings.general.group.address` | Adresse |
| `settings.general.group.identifiers` | Identifiants |
| `settings.general.group.identifiers.description` | Ces trois numéros sont vérifiés ensemble : le SIRET et le numéro de TVA doivent correspondre au SIREN. |
| `firm.field.name` … | the Labels of §3 (`firm.field.<field>`) |
| `firm.help.<field>` | the help texts of §3 |
| `firm.placeholder.<field>` | the placeholders of §3 |
| `firm.country_value` | France |
| `firm.saving` | Enregistrement… |
| `firm.saved_announce_many` | {labels} : enregistrés |
| `firm.held` | Pas encore enregistré. Corrigez d’abord le champ en erreur. |
| `firm.held.maintenance` | Pas encore enregistré. (shown on a value typed before maintenance started) |
| `firm.conflict` | Cet élément a été modifié entre-temps. |
| `firm.conflict.held` | Votre saisie n’est pas encore enregistrée. |
| `firm.conflict.retry` | Enregistrer ma saisie |
| `firm.errors_summary` | reuse `form.errors_summary.one/other` (onboarding) |
| `firm.onboarding.title` | Profil du cabinet |
| `firm.onboarding.intro` | Ces informations figurent sur vos factures. Vous pourrez les compléter ou les modifier plus tard dans Réglages, section Général. Tous les champs sont facultatifs. |

The single-field announce reuses `settings.saved_announce` (« {label} : enregistré »).

## 6. States (frames, each in light and dark, at 760 × 540 unless noted)

### 6.1 Empty (fresh install)
All ten fields empty, placeholders visible, country « France ». No « Enregistré », no error. Focus on nothing (the
sidebar item keeps focus on opening).

### 6.2 Filled
« Cabinet Martin & Associés » (name), barreau « Paris », « 12 rue des Archives », complement empty, « 75003 », « Paris »,
SIREN `732 829 320`, SIRET `732 829 320 00074`, TVA `FR44 732 829 320` (all three valid and consistent; checked).
Draw also one field in **focus** (full `--ring`) and one in **hover**.

### 6.3 Validation errors and the held value
- Frame A, **all errors at once** (a design sheet, not a reachable state): SIREN `123 456 788` → siren_invalid; SIRET
  `732 829 320 00075` → siret_invalid; a valid SIRET of another SIREN, `552 081 317 00018`, with SIREN `732 829 320`
  set → siret_siren_mismatch (it must pass the checksum, which is checked first); TVA
  `FR12 345 678 901` → vat_number_invalid; TVA `FR44 111 111 118` → vat_siren_mismatch.
- Frame B, **realistic**: the stored SIREN `732 829 320` / SIRET `…00074`; the user types the SIREN `552 081 317` and
  leaves the field. The save of the group sends SIREN only; the response is `siret_siren_mismatch`:
  - SIRET: `aria-invalid`, destructive border, message « Les 9 premiers chiffres du SIRET doivent être le SIREN. ».
    The SIRET value is unchanged (it is the stored one, not dirty).
  - SIREN: its **new value stays in the field** with no error, and under its help a `circle-dashed` icon + the note
    « Pas encore enregistré. Corrigez d’abord le champ en erreur. » (`text-xs` secondary, `role="status"`, not an
    error). No « Enregistré » on SIREN.
  - Fixing the SIRET (typing a matching one, e.g. `552 081 317 00018`) and leaving it sends SIREN + SIRET together
    (the group's dirty fields). The stored TVA `FR44 732 829 320` still embeds the old SIREN, so the merged row now
    fails on the next check: the error moves to the **TVA** (`firm.vat_siren_mismatch`, « Les 9 derniers chiffres du
    numéro de TVA doivent être le SIREN. »), and SIREN and SIRET both keep their value with the held note.
  - Fixing the TVA (e.g. `FR03 552 081 317`) and leaving it sends SIREN + SIRET + TVA together (every dirty field of
    the group, held ones included). All three succeed: three « Enregistré », the notes and the error clear. Draw the
    TVA-error step too (frame B2), since a filled profile always hits it when the SIREN changes.
  - The note also appears on any field of the group that was sent and not saved.
- An error clears as soon as the user edits **that field** (the typed value is unsaved), and returns on the next
  failed save. It also clears on `Échap` (revert) and on a successful save of that field. Blur does not clear it
  (differs from #42: here the unsaved value stays visible next to its message).
- Leaving the section or closing the window drops a held value (it was visible with its note). The section does not
  stay mounted.
- Server messages are shown **under the field named by `field`**, whichever field triggered the save.

### 6.4 Saving and saved
- **Typing:** nothing changes visually until the save.
- **In flight:** the field stays editable (typing continues, the next save queues behind it, spec decision 8). If the
  response takes more than **400 ms**, « Enregistrement… » (`loader` icon, spinner stops under reduced motion)
  replaces the « Enregistré » slot on the label line. Normally local and instant, so rarely seen.
- **Saved:** « ✓ Enregistré » on the label line for 2 s (§2). For a grouped save, **one « Enregistré » per field that
  was actually sent**, shown together. The live region says « {label} : enregistré » for one field, and « SIREN,
  SIRET, N° de TVA intracommunautaire : enregistrés » for several (`firm.saved_announce_many`, labels joined by
  « , »). Nothing is announced when a save changes nothing (the backend returns the row unchanged): no « Enregistré ».
- Draw: saving (label line spinner), saved (single), saved (grouped, three at once), and the held value (6.3).

### 6.5 Conflict
The profile was changed meanwhile elsewhere (onboarding), `Conflict { conflict.stale }`. The form refetches, updates
every field **the user has not touched** to the fresh value (no highlight, no toast), and keeps the user's dirty
value. Under the field that was being saved (the first dirty field of the group):

```
[ 552 081 317            ]   (border: --statut-attention, aria-invalid false)
 ⓘ Cet élément a été modifié entre-temps.
   Votre saisie n’est pas encore enregistrée.   [Enregistrer ma saisie]
```

- Notice: `info` icon, message `text-xs` medium + second line `text-xs` secondary, on `--statut-attention-fond`
  (a warning, not an error: nothing is wrong with the value). `role="alert"` for the first message.
- « Enregistrer ma saisie »: a text button (`text-xs`), sends the dirty fields against the fresh version. `↩` in the
  field does the same. Success shows « Enregistré » and removes the notice. `Échap` reverts to the fresh stored value
  and removes it.
- If the fresh stored value equals the user's value, no notice (nothing to save). If the refetch changes the field
  after the user edited it elsewhere, still the user's value wins until they revert.
- An `entity_changed` without a conflict (another window edited a field the user is not editing) just refreshes the
  untouched fields silently.

### 6.6 Long content
- **Name ≈ 120 characters** (« Cabinet Martin, Dupont, Lefèvre & Associés, société d’exercice libéral à responsabilité
  limitée d’avocats au Barreau de Paris »): auto-grow textarea shows 2 lines at 536 px, 3 lines at 392 px; counter
  « 120 / 200 » shows from 160 and not here. Label, « Enregistré » and help do not move relative to the field's top.
- **Address:** line 1 and line 2 filled, each ~60 characters; fine in a single line at 536 px and scrolling inside the
  field at 392 px (single-line inputs scroll, they never clip the card).
- At the minimum width 640 px: postal code and city side by side, identifiers at their width, TVA error wraps to 3
  lines. Nothing overlaps. Draw once at 640 × 460, scrolled.
- Error messages and help texts wrap; they never truncate.

### 6.7 Maintenance
Banner above the groups (#42 §6.3, identical copy). Every control is `disabled` (50 % opacity, not focusable, not
submitted); labels and help stay at full contrast. Error / conflict / held notes are cleared. A value typed but
not yet saved (pending debounce) is **kept in its field** with the held note « Pas encore enregistré. » (no error), and
is saved when maintenance ends and the field is blurred or `↩` is pressed; `Échap` reverts it. Other fields show their
stored values. Country stays read-only as before. On « Maintenance terminée » the controls
re-enable at once. A `Maintenance` error from an update shows the banner and rolls back, no field error.

### 6.8 Loading and read error
- **Loading:** chrome at once; body `aria-busy="true"`: the intro renders (static), then three card skeletons with
  the real group titles: 2, 4 and 3 field skeletons (label bar 96 px, control bar full width; pulse, static under
  reduced motion). Number of fields in the skeleton equals the real one.
- **Read error:** the #42 block (§6.5 there) with `circle-alert`, « Impossible d’afficher cette section »,
  `Storage` / `Internal` sentences and « Réessayer ». `Maintenance` on read: keep data, banner, refetch when it ends.
  Nothing new to draw beyond the Général header: one frame.

## 7. Keyboard

| Keys | Action |
|------|--------|
| `Tab` / `⇧Tab` | In DOM order: name, barreau, adresse, complément, code postal, ville, pays (read-only), SIREN, SIRET, TVA. A blur saves the field. No tab stop on help text, notices or « Enregistré ». The conflict button is a stop right after its field. |
| `↩` | Saves the field now (D9). In the name field it never inserts a line break. |
| `Échap` | Reverts the field (D8). |
| `⌘⇧]` / `⌘⇧[` | Section navigation as #42; the in-flight or pending save is flushed first (a blur precedes the switch). |
| Paste | Spaces, no-break spaces (U+00A0), narrow no-break spaces (U+202F) and tabs are accepted in identifiers; the field strips them client-side before sending (the backend strips ASCII and U+00A0 spaces only) and re-formats on blur. Name: line breaks become spaces. |

Focus is never moved by a save or an error: it stays on the field the user is in. After a failed blur-save the user
is already in the next field; the error shows under the failed one and is announced (`role="alert"`).
`front`: the kit's `mapAppErrorToForm` calls `form.setFocus` on the errored field, so the settings variant must not
use it as is: resolve the message with `validationMessageKey` and call `setError` only. The onboarding variant (§9)
does move focus, so it can use it.

## 8. Accessibility

- Real `<label for>`; group = `role="group"` + `aria-labelledby` the `h2` (+ `aria-describedby` the description for
  Identifiants); the form is not a `<form>` with a submit (no button), so `↩` is handled per field.
- `aria-invalid="true"` on a field with a server error; `aria-describedby` = help id, held / counter / error ids
  (order: help, held note, error). The conflict notice is `aria-describedby` of its field too.
- Errors: `role="alert"` with the visually hidden prefix « Erreur : ». « Enregistré » visual text is `aria-hidden`;
  announced through the #42 window-level live region (`role="status"`, polite, atomic), never at first load.
- Country: `aria-readonly="true"`, read as « Pays, France, lecture seule ».
- Contrast, both themes, to be tabled by `ui` (AA): label and field text on `--surface`; **placeholder** (needs
  4.5:1, it is text) and help `--texte-secondaire` on `--surface`; error `--destructive` on `--surface`; warning
  text on `--statut-attention-fond`; `--statut-succes` icon (non-text, 3:1); field borders and the focus ring (3:1);
  disabled text is exempt but must stay readable at 50 %.
- Larger text up to 200 %: fields grow in rem, the postal code and city stack, nothing is cut; the card scrolls with
  the body. Reduced motion: « Enregistré » fade, spinner and skeleton pulse are instant or static.
- Colour is never the only signal: errors carry the icon and text, the conflict notice carries an icon and text.

## 9. Onboarding variant « Profil du cabinet » (`variant="onboarding"`)

Mounted by #46 in the main window. `ui` draws only the container needed to place it (progress, « Retour »,
« Passer cette étape », « Continuer » are #46: outline them in a muted annotation).

- **Column:** 480 px max, centred, 32 px above the title. Title `h1` « Profil du cabinet » (Newsreader, as the shell's
  page titles), intro under it (`firm.onboarding.intro`, `text-sm` secondary, max 3 lines).
- **Groups:** same three, same fields, labels, placeholders, help, widths (clamped to 480). Differences:
  - **No card**: titles are `h2` `text-sm` semibold, a hairline under each, fields directly on the page background;
    24 px between groups. No `--surface` fill. (A wizard step is a page, not a panel.)
  - **No « Enregistré », no autosave, no 600 ms debounce, no « Enregistrement… », no held note, no conflict notice.**
    Values live in the form; `onChange` reports them to #46, which sends one patch on « Continuer ».
  - **Validation on « Continuer »:** the server error (same catalog) appears under its field and focus moves to
    it. `firm_profile_update` returns only the first failure (`api-contract.md`), so one error shows at a time:
    the next « Continuer » reveals the next one. The live region still uses `form.errors_summary` (« 1 champ à
    corriger »). Fixing a field clears its error. « Passer cette étape » discards nothing and sends nothing.
  - The group description of Identifiants stays (it explains the mismatch errors).
  - `Échap` does nothing here (the step has no window to close); `↩` moves nothing and sends nothing (a stray `↩`
    must not skip the step): this is the one place `↩` is inert.
  - Identifiers still display grouped on blur.
- **Maintenance / loading / error:** owned by #46; the form only needs `disabled` and a skeleton.
- Frames: empty, filled (same firm as 6.2) and with errors (a design sheet: SIREN invalid + TVA mismatch drawn
  together, though the app shows one at a time), light and dark, in a
  760 × 600 main-window outline.

## 10. What `ui` draws (summary)

Page `Settings · Général`, English layer names, French copy, each frame light and dark:
1. Empty (6.1). 2. Filled with a focused and a hovered field (6.2). 3. Errors sheet and realistic mismatch (SIRET error, then TVA error) with the held
note (6.3). 4. Saving, saved single, saved grouped (6.4). 5. Conflict (6.5). 6. Long content at 760 and 640 (6.6).
7. Maintenance (6.7). 8. Loading and read error (6.8). 9. Larger text 150 % / 200 %. 10. Onboarding: empty, filled,
errors (9). Plus `README.md` with element → token or class and the contrast table (§8).

## 11. Contract additions for `front` (all optional props, backward compatible)

| Component | Addition | Why |
|-----------|----------|-----|
| `Field` / `TextField` | `hideOptionalMarker` (or `required` semantics inverted per form) | D4 |
| `TextField` | `autoGrow` (textarea, 1–3 rows, no manual line break) | D12 |
| `TextField` | `formatDisplay(value)` applied on blur, parser on input (grouped identifiers) | D5 |
| `FirmProfileForm` | `variant: "settings" | "onboarding"` as spec decision 7; `onboarding` disables autosave and feedback | §9 |
| Group (#42) | optional `description` line | Identifiants |
| Settings save | identifiers skip the 600 ms debounce | D10, needs `lead` confirmation |

Catalog keys are in §4–§5; `validation.firm.*` keys are exactly those of `api-contract.md`.

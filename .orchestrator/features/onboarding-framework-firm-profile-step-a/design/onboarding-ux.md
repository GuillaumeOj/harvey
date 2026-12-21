# Onboarding UX: container, steps, prompt, reminder, À propos (#46)

Input to `ui` (frames, page `Onboarding` in Harvey.figcraft) and `front` (behaviour). Sources: `ux-brief.md`,
`spec.md` (decisions 1, 5, 8–11), `api-contract.md`, #43 `general-ux.md` (D13, §9, frames `general-10*`), #42
`settings-ux.md` (section names, À propos §5), #45 `dashboard-ux.md` (`banner` region §8, chips §7) and #40
`shell-ux.md` (focus, dialogs, shortcuts). Anything not restated here is that document's rule unchanged.
Vocabulary: **container** = the full-window onboarding frame; **step** = one registry step; **pied** = the fixed action
bar at the bottom. *Proposal for ui* = a size `ui` may adjust once drawn.

Typography of strings (as #43): U+00A0 before `:` `?` `!` `;` and inside « »; `’` U+2019; `…` U+2026; `›` U+203A in
paths. The tables show normal spaces. *Vouvoiement*, no exclamation mark.

## 1. Decisions asked by the brief

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| D1 | Progress style | **Numbered circles joined by hairlines**, one per available step (3 now, up to 6), above the step title, with the visible line « Étape 2 sur 3 » over them. §2.2 | Shape (check, number, dash) carries the state, not colour alone (NFR-07); it scales from 3 to 6 without a redesign. |
| D2 | Labels in the progress | **No visible labels**; the step's `h1` names the current step; every circle has a screen-reader label (« Profil du cabinet, terminée »). | Six labels do not fit a 480 px column at large text; the `h1` already says where you are. |
| D3 | `welcome` and `done` in the progress | **Both are shown** and counted (« Étape 1 sur 3 » on welcome). | The count must match the steps the user will actually pass; hiding two of three would show a 1-step flow. |
| D4 | State looks | **Completed**: check on a tinted circle. **Current**: filled brand circle with its number. **Skipped**: dashed outline with a dash. **Pending**: plain outline with its number, muted. | Four distinct shapes (not four colours). Skipped is visible so « Retour » makes sense and the done summary is no surprise. |
| D5 | Actions placement | **Fixed pied** at the bottom of the window: « Retour » left, « Passer cette étape » then « Continuer » right, aligned to the 480 px column (not the window edges). | They never move between steps; the form scrolls above at 200 % text without hiding the actions; the eye stays in one column. |
| D6 | « Passer cette étape » on `welcome` | **Shown** (ghost). Not on `done`. | The registry accepts `skip` on welcome (api-contract); consistent, and a user who just wants the app has one visible exit. |
| D7 | Done's single action | **« Commencer »** (primary, right). « Retour » stays on the left. No skip. | Proposal confirmed: it names what happens next (the app opens). |
| D8 | Column width and rhythm | **480 px max, centred**, in rem (`30rem`) so it grows with text, never wider than the window minus 2 × 24 px. 52 px drag header, 24 px to the progress, 32 px to the `h1`, 8 px `h1` → intro, 24 px between blocks, 24 px above the pied. | Same column as the #43 onboarding form (no relayout when the profile step mounts); the shell's 24 px rhythm. |
| D9 | Where the progress lives | **Scrolls with the body**, the pied is the only pinned part. | At 200 % text a pinned header plus a pinned stacked pied would eat the viewport. |
| D10 | `↩` | On the **welcome and done** steps, `↩` with focus on the page (not on a button or link) = « Continuer » / « Commencer ». On the **firm-profile step `↩` in a field is inert** (#43 §9: a stray `↩` must not skip the step). **`⌘↩` = Continuer from anywhere** (fields included). A focused button or link keeps its native `↩`. | The brief's rule (`↩` = Continuer, not in multi-line) collides with #43 §9; `⌘↩` is the macOS « submit » chord, safe in a text area, and keeps `↩` harmless in a form. |
| D11 | Key for « Retour » | **`⌘[`**. | The macOS back chord (Safari, Finder); no conflict inside WKWebView. Not bound on the first step. |
| D12 | `Échap` | **Does nothing** in the container. In the new-steps dialog (§7) it is « Plus tard ». | The container has nothing to close; skipping on a stray `Échap` would be a silent skip. |
| D13 | Focus on step change | Focus moves to the new step's **`h1`** (`tabindex="-1"`, no outline on programmatic focus). The `h1` has `aria-describedby` = the « Étape 2 sur 3 » text, so VoiceOver reads « Profil du cabinet, titre de niveau 1, étape 2 sur 3 ». No separate live region. | One announcement, not two; the same pattern as the shell's page titles (#40 §5.2). |
| D14 | Other app shortcuts | While onboarding shows: `⌘,` works (opens Réglages), `⌘Q` and `⌘W` as usual; `⌘1…⌘9`, `⌘K`, `⌘N`, `⌃⌘S` do nothing (swallowed). | There is no shell behind it to navigate. |
| D15 | Skip with typed values (profile) | **Discard silently, save nothing.** If the form is dirty, the button has a tooltip (hover and focus) and `aria-describedby`: « Les informations saisies ne seront pas enregistrées. » | The intro already says it can be completed later; a confirm dialog would add friction on an optional step; the hint prevents a surprise. |
| D16 | `inactive` warning repeated on done | **Yes**, one compact row at the top of the done summary, only when FileVault is `inactive` (read from the current state, not from the welcome screen). Not for `unknown`. | It is the one warning with a professional-secrecy stake, and done is where users read the recap; `unknown` is not a known problem. |
| D17 | Where the reminder lives | **The dashboard `banner` region**, a slim second banner (§9). | It has room for a sentence, one link per step and « Masquer »; a chip cannot be dismissed cleanly and a sidebar item would stay on every page and read as a to-do list. |
| D18 | New-steps prompt | **A modal dialog over the app**, listing the new steps, with « Configurer maintenant » and « Plus tard »; « Configurer maintenant » opens the container with only those steps. | The user is a returning user: the app should be visible behind, and the full-window container is reserved for a first run. |
| D19 | Error / conflict message slot | **One message slot directly above the pied**, inside the column, for a failed save or a conflict. | It stays in view at any scroll or text size and does not move the form (§3.4). |

## 2. Container

### 2.1 Layout

Full main window, no sidebar, no toolbar. Window background `--fond`. A 52 px drag header (empty; the traffic lights
sit in it, as the shell) is a drag region and holds nothing.

```
┌───────────────────────────────────────────────────────────────────────┐
│ ● ● ●                                                (52 px drag)     │
│                                                                       │
│            Étape 2 sur 3                                              │
│            ✓ ─── ② ─── ③                      (progress, §2.2)        │
│                                                                       │
│            Profil du cabinet                  (h1, Newsreader)        │
│            Ces informations figurent sur vos factures. …              │
│            (step body, scrolls)                                       │
│                                                                       │
│ ───────────────────────────────────────────────────────────────────── │ (hairline --bordure, pied)
│            [Retour]                 [Passer cette étape] [Continuer]  │
└───────────────────────────────────────────────────────────────────────┘
              ←── 480 px column, centred ──→
```

- **Body**: scrolls (the pied does not). Scroll position resets to the top on each step change.
- **Pied**: min 64 px high, padding 12 px, top hairline, background `--fond`. Buttons 36 px high (#41 button).
  « Retour » ghost, « Passer cette étape » ghost, « Continuer » / « Commencer » primary. 8 px between the two right
  buttons.
- **Window sizes**: the main window never goes below the shell minimum; the container does not depend on it: it is a
  single centred column, so it is checked at a **640 px content width** (the narrowest case, equal to a 960 px
  window at 150 % text without any sidebar width) and at 150 % / 200 % text.
- **Larger text**: sizes in rem; the column is `min(30rem, 100% − 3rem)`. The progress circles grow with text. When
  the three buttons no longer fit one row (below about 34 rem of column), the pied wraps in DOM order (Retour, Passer,
  Continuer), left-aligned and 8 px apart; « Continuer » is always last. Nothing is cut; the body scrolls.
- **Reduced motion**: the step change has no transition (a 150 ms fade of the body is otherwise allowed); the
  « Enregistrement… » spinner stops.

### 2.2 Progress

`<ol>` inside `role="group"` « Progression de la configuration ». Above it, the visible line « Étape 2 sur 3 »
(`text-xs`, `--texte-secondaire`, 8 px gap).

- Circle 24 px *(proposal)*, number `text-xs` medium. Connectors: 1 px `--separateur` between circles, flexible width
  (the row spans the column; 3 steps leave long connectors, 6 steps short ones).
- States (D4): **completed** `--primaire-teinte` fill, `check` 14 px `--primaire`; **current** `--primaire` fill,
  number in `--primaire-contraste`, plus a 2 px `--ring`-offset halo only while it has keyboard focus (it never has
  focus, so no halo normally); **skipped** 1.5 px dashed `--texte-secondaire` outline, `minus` 14 px; **pending** 1 px
  `--bordure` outline, number `--texte-secondaire`.
- Accessible: each `li` has a visually hidden text: « {label}, terminée » · « {label}, étape en cours » (with
  `aria-current="step"`) · « {label}, passée » · « {label}, à venir ». Circles are `aria-hidden`; the line « Étape 2
  sur 3 » is a plain text node referenced by the `h1`.
- The progress is **not interactive** (no click to jump): order is the registry's and « Retour » is the way back.
- On the new-steps container (§7) the progress shows only the steps being offered.

### 2.3 Step order, « Retour », « Passer cette étape »

- Steps follow the server's `steps` order; an available step with no registered component is skipped (spec 8).
- **Retour**: UI-only, shows the previous available step; hidden on the first; a step already completed or skipped
  shows its form again (profile: the server profile). `⌘[`. Like « Passer cette étape » (D15), leaving a dirty profile
  form through « Retour » drops the typed values: the button carries the same hint
  (`onboarding.action.back.dirty`, tooltip on hover and focus + `aria-describedby`) while the form is dirty. `⌘[` from
  a dirty form behaves the same (no confirm).
- **Which step shows**: the container keeps its own current-step index, initialised from the server's `current` when it
  mounts; later refetches (`entity_changed` after a save) update the step data but never move the index, otherwise
  « Retour » would be undone by the next refetch.
- **Passer cette étape**: sends `skip`, then moves on; on the last-before-done step it lands on done.
- **Continuer**: welcome → `complete`; profile → `firm_profile { patch, expected_updated_at }` (an empty patch is valid).
  While in flight the three buttons are `aria-disabled="true"` and ignore activation (never the `disabled` attribute: a disabled
  focused button loses focus, which would break « focus stays on the pressed button », §2.4); after 400 ms « Continuer » shows `loader` + « Enregistrement… »
  (spinner stops under reduced motion). The label returns on completion.

### 2.4 Loading and failures

| State | What shows |
|-------|------------|
| First read (`onboarding_state` loading) | **Lead decision (spec 8): only the neutral window background until the mode is known; the skeleton below is dropped, not drawn.** ~~Window background and drag header at once. After **300 ms** (no flash on a fast read): the progress skeleton (3 circles), a title bar (60 % × 28 px) and three text bars; the pied shows two disabled-looking skeleton buttons. `aria-busy="true"` on `main`. ~~ If the read fails: the app (spec), nothing drawn. |
| Failed save (not a validation error: `Storage`, `Internal`, `Maintenance`) | In the message slot (D19): `circle-alert` 16 `--destructive` + « Cette étape n’a pas pu être enregistrée. » + the catalog sentence of the error (`error.storage`, `error.internal`, `error.maintenance`) on a second line. `role="alert"`. Typed values are kept; buttons are enabled again; the next « Continuer » retries. Focus stays on the button that was pressed. |
| Conflict (`Conflict { conflict.stale }`) | Message slot, **attention** style (`--statut-attention-fond`, 1 px `--statut-attention`, `info` icon): « Le profil du cabinet a été modifié entre-temps. » + « Vos saisies sont conservées. Les champs que vous n’avez pas touchés ont été mis à jour : choisissez Continuer pour enregistrer. » `role="alert"`. The form refetches; untouched fields change silently, dirty ones keep the typed value (#43 §6.5). This replaces #43's per-field notice, which the onboarding variant does not draw (D19). No dedicated button: « Continuer » is the retry. |
| Validation error | Under the field (§4.3); the message slot stays empty. |

## 3. Welcome

### 3.1 Layout

```
                       [ brand icon 96 ]                  (decorative, centred)

                    Bienvenue dans Harvey                 (h1, centred)
        Vos données restent sur ce Mac.                   (promise, corps-fort)
  Harvey fonctionne sans compte et sans serveur : … lien à un dossier de sauvegarde.
  (text-sm secondary, max 3 lines, centred, 480 px)

  ┌ FileVault block (§3.2), 480 px, left-aligned text ───────────────┐
  └──────────────────────────────────────────────────────────────────┘
        Quelques réglages rapides vont suivre. Vous pouvez tous les passer.
                                                   (text-sm secondary, centred)
```

- **Brand icon**: `brand/icon/preview/harvey-icon-default-1024.png` (dark appearance
  `harvey-icon-dark-1024.png`) at 96 × 96 as in À propos, no extra shadow or border, `alt=""`.
- Heading and promise are centred (this is the only centred step: a greeting, not a form); the FileVault block is a
  left-aligned block of 480 px. 16 px icon → `h1`, 8 px `h1` → promise, 8 px promise → paragraph, 24 px → block,
  24 px → closing line.
- The promise is one `p` with a strong first sentence (`corps-fort`) then the rest in one text node.

### 3.2 FileVault: three variants

A block with `role="group"` and `aria-labelledby` its title. Not a live region and never a blocker: « Continuer »
and « Passer cette étape » behave identically in the three variants. Harvey never opens System Settings from here
(the path is text, not a link). The title carries a visually hidden prefix for the warning (« Avertissement : ») so
colour is not the only signal.

| Variant | Look | Icon (Lucide, 20 px, `aria-hidden`) | Title (`corps-fort`) | Body (`text-sm`) |
|---------|------|------|------|------|
| `active` | Quiet: no fill, no border; a row | `shield-check` `--statut-succes` | Le chiffrement du disque FileVault est activé. | Vos données sont protégées si votre Mac est perdu ou volé. |
| `inactive` | **Warning**: `--statut-attention-fond` fill, 1 px `--statut-attention` border, radius `moyen`, padding 16 | `triangle-alert` `--statut-attention` | FileVault n’est pas activé sur ce Mac. | Sans lui, les fichiers de Harvey peuvent être lus par quiconque accède à votre disque, ce qui est un risque pour le secret professionnel. Pour l’activer, ouvrez Réglages Système › Confidentialité et sécurité › FileVault. Vous pouvez continuer sans l’activer. |
| `unknown` | Neutral: `--surface` fill, 1 px `--bordure`, radius `moyen`, padding 16 | `shield-question` `--texte-secondaire` | Harvey n’a pas pu vérifier l’état de FileVault. | Pour protéger le secret professionnel, assurez-vous qu’il est activé : Réglages Système › Confidentialité et sécurité › FileVault. |

- The path « Réglages Système › Confidentialité et sécurité › FileVault » is set in `corps-fort` (one text node,
  never wrapped at a `›`: U+00A0 around the chevrons).
- Text colours stay `--texte-principal` / `--texte-secondaire`; the tint is the fill, not the text (AA in both themes).
- If the lucide name `shield-question` has been renamed in the pinned version, `ui` uses the current name.

### 3.3 States

Default (three variants), loading and failure (§2.4). Focus lands on the `h1`; the first tab stop is then the pied
(Passer cette étape, Continuer): the welcome body has no interactive element.

## 4. Firm-profile step

### 4.1 Layout

The container's progress, then the #43 onboarding variant unchanged: `h1` « Profil du cabinet », intro, three
groups (no cards, hairline under each title), 24 px between groups. Fields, labels, placeholders, help and widths are
#43 §3. The container changes only: (a) the `h1` and intro are the step's own header (the form does not draw them
twice), (b) the 32 px above the title is the container's (progress → title), (c) the pied replaces #43's
« container outline ».

### 4.2 Frames

Empty, filled (same firm as #43 §6.2) and with errors (a design sheet: SIREN invalid and TVA mismatch drawn together,
as #43 §10, though the app shows one at a time), each inside the container, light and dark. Plus the two message-slot
states of §2.4 (failed save, conflict) on the filled frame.

### 4.3 Behaviour

- **Validation** (#43 §9): « Continuer » sends the patch; the first failure shows under its field with the #43
  message (`validation.firm.*`), the `form.errors_summary` live region says « 1 champ à corriger », **focus moves to
  that field**, the step does not advance, `aria-invalid="true"` on it. Fixing a field clears its error; the next
  « Continuer » reveals the next one.
- **Skip** (D15): `skip`, nothing sent from the form; typed values dropped.
- **`↩`** in a field: inert (D10); `⌘↩` = Continuer; `Échap` inert.
- **Conflict**: §2.4; the form keeps the typed values.
- **Back to the step**: the form shows the stored profile (including what was saved on a previous « Continuer »).

## 5. Done

### 5.1 Layout and variants

`h1` + a lead paragraph, then (when something is skipped) the summary list, then the optional FileVault row. 24 px
between blocks. Heading is left-aligned (it is a summary, like the profile step).

```
Vous avez terminé                                    (h1)
Vous pouvez compléter chaque point à tout moment, dans Réglages.

⚠  Rappel : FileVault n’est pas activé sur ce Mac. …        (only if inactive, D16)

À compléter plus tard                                (h2, text-sm semibold, hairline under)
Profil du cabinet                      Réglages › Général      [Ouvrir]
Sauvegarde                             Réglages › Sauvegarde   [Ouvrir]
Numérotation des dossiers              Réglages › Numérotation [Ouvrir]
```

| Variant | Title | Lead | Summary |
|---------|-------|------|---------|
| **Nothing skipped** | Tout est en place | Votre cabinet est prêt. Vous pourrez modifier chacun de ces réglages à tout moment, dans Réglages. | none; a `circle-check` 40 px `--statut-succes` in a 72 px circle (`--statut-succes-fond`) above the `h1`, `aria-hidden` |
| **One skipped** | Presque terminé | Il reste une étape que vous avez passée. Vous pouvez la compléter maintenant ou plus tard, dans Réglages. | one row |
| **Several skipped** | Presque terminé | Il reste {count} étapes que vous avez passées. Vous pouvez les compléter maintenant ou plus tard, dans Réglages. (`one` / `other` plural) | one row per step, in step order (fixture: profile, backup, numbering skipped; calendar completed) |

- **Which steps are listed**: steps whose state is `skipped`, `needs_attention` is true and `settings_section` is
  not null. `welcome` (no section) and a skipped step that is already satisfied are never listed. If that list is
  empty, the « Nothing skipped » variant shows, even if the welcome was skipped.
- **Row**: `li` in a `ul` under an `h2`. Left: the step label (`corps-fort`) and under it the destination in
  `text-xs` secondary (« Réglages › Général »). Right: a **ghost button « Ouvrir »** with `arrow-up-right` 14, its
  accessible name « Ouvrir Réglages, section Général » (`onboarding.done.open_label`). It calls
  `settings_window_open(section)` (spec 11) and **does not leave the done step** (the settings window opens in front;
  the done step stays). 48 px min high, 12 px padding, hairline between rows.
- **Section labels** are the #42 labels: `general` Général, `backup` Sauvegarde, `calendar` Agenda & rappels,
  `numbering` Numérotation. **Step labels** are in §10 (`onboarding.step.<step>.label`).
- **« Commencer »** completes `done` and shows the app; focus goes to the dashboard `h1` (#40 §5.2).
- **FileVault row** (D16): `triangle-alert` `--statut-attention` + « Rappel : FileVault n’est pas activé sur ce Mac. »
  + one line « Pour protéger le secret professionnel, activez-le dans Réglages Système › Confidentialité et
  sécurité › FileVault. » On `--statut-attention-fond`, 1 px `--statut-attention`, radius `moyen`, padding 12 × 16.
  It sits **above** the summary (it is the stakes). No button.
- Tab order: the « Ouvrir » buttons in list order, then « Retour », « Commencer ».
- Failure of `done` (not a validation): the message slot (§2.4).

## 6. À propos: FileVault line

In #42 À propos §5, a **new group « Chiffrement du disque »** (group title, one card, one row) after
« Données stockées localement » and before the reserved schema-link slot. Row = `SettingRow` style, read-only:
label « FileVault » left, value right with an icon, and a `text-xs` secondary line under the row for the two
non-`active` cases (inside the card).

| Status | Icon | Value | Line under the row |
|--------|------|-------|--------------------|
| `active` | `shield-check` `--statut-succes` | Activé | Le chiffrement du disque FileVault est activé. |
| `inactive` | `triangle-alert` `--statut-attention` | Désactivé | FileVault n’est pas activé sur ce Mac. Pour protéger le secret professionnel, activez-le dans Réglages Système › Confidentialité et sécurité › FileVault. |
| `unknown` | `shield-question` `--texte-secondaire` | Non vérifié | Harvey n’a pas pu vérifier l’état de FileVault. Vérifiez qu’il est activé dans Réglages Système › Confidentialité et sécurité › FileVault. |

- The status is a word as well as an icon (not colour alone); the icon is `aria-hidden` and the value is read with
  its label (« FileVault, Désactivé »). The line under the row is `aria-describedby` of the row.
- `active` shows no line under the row except the one sentence above (so the three states have the same shape).
- Loading: the value cell is a skeleton bar, the group title and label render at once (#42 §6). Read failure: the
  whole À propos error of #42; `filevault` comes with `settings_about`, so there is no separate failure.
- Read each time the section opens (the backend caches 60 s).

## 7. « Nouvelles étapes de configuration » (one-time prompt)

Shown once when `mode = new_steps`: a later build added available steps and the user had already completed
onboarding. The gate shows the app first (never a blank flash), then the dialog.

### 7.1 Dialog

Modal Radix dialog, 480 px wide (rem), centred, over the app with a scrim; same shell as the #40 help dialog. No
close button (`x`): the two actions are the exits.

```
┌────────────────────────────────────────────────────┐
│ Nouvelles étapes de configuration                    │   (h2 via DialogTitle)
│ Cette version de Harvey ajoute une étape de          │
│ configuration. Vous pouvez la faire maintenant ou    │
│ plus tard, dans Réglages.                            │   (DialogDescription, text-sm secondary)
│ ┌──────────────────────────────────────────────────┐ │
│ │ 📅  Agenda                                        │ │   (card per new step: icon, label,
│ │     Connectez votre agenda pour voir vos          │ │    one-line summary)
│ │     rendez-vous dans Harvey.                      │ │
│ └──────────────────────────────────────────────────┘ │
│                         [Plus tard] [Configurer maintenant] │
└────────────────────────────────────────────────────┘
```

- One card per new available pending step (`state = pending`, not `done`), in order: the step's Lucide icon (the
  settings section icon: `calendar-clock`, `hard-drive`, `hash`), label (`corps-fort`), summary (`text-sm` secondary).
  Max 4 cards visible, then the list scrolls inside the dialog (it never grows the dialog beyond 80 % of the window).
- **Fixture step for the frames**: `calendar` as a placeholder (label « Agenda », summary « Connectez votre agenda
  pour voir vos rendez-vous dans Harvey. » = the `onboarding.step.calendar.summary` string a later issue will own).
  Also draw the two-step variant (calendar + numbering) to show the plural lead.
- **Actions**: « Plus tard » (secondary) and « Configurer maintenant » (primary, initial focus). `↩` = the focused
  button.
- **« Configurer maintenant »** closes the dialog and shows the **container** with only those steps (§7.2).
- **« Plus tard »** sends `skip` for each new step (state `skipped`, so `needs_attention` and the reminder, §9, and
  Settings apply) and closes the dialog; the app stays as it is. **`Échap` = « Plus tard »** and so does a click on
  the scrim (D12): otherwise the dialog would return at every launch, but the spec says once.
- Focus is trapped; after closing, focus returns to the dashboard `h1`.
- If the `skip` calls fail (`Storage`, `Internal`): the dialog stays, the message slot (`role="alert"`, same copy as
  §2.4) shows above the actions and « Plus tard » can be retried.

### 7.2 The container with only the new steps

Same container as §2: the progress shows **only the steps being offered** (no welcome, no done), « Étape 1 sur 1 »
for a single one. The step's primary action on the last step is **« Terminer »** (not « Continuer »), because there is
no done screen; after it the app shows. « Retour » exists only from the second step. « Passer cette étape » is
there on every step. After the last step the state is `mode: none`; skipped new steps appear in the reminder.
*Note for `front` / `lead`*: the server's `steps` still contains the completed steps; the UI filters to the steps that
were `pending` when the prompt opened.

## 8. Themes

Everything in §2–§9 is drawn in light and dark with tokens only (no hard-coded colour). The brand icon swaps to its
dark appearance file; status tints (`--statut-*-fond`) are the theme's own. The first-run container follows the OS
appearance (the preference is not stored yet), like the rest of the app.

## 9. Persistent reminder (after onboarding)

### 9.1 Where and what

**A slim banner in the dashboard `banner` region**, below the welcome banner when both show (the welcome banner
keeps its tint and is the more important one on a fresh base), as a section `onboarding_reminder` (order 5) fed by
`onboarding_state.reminder`. It shows only on the dashboard (the landing page); no other page carries it (D17).
`front` reads the reminder from `onboarding_state`, not from the dashboard payload (the dashboard's `Option<…>`
payload sections are not touched). **This needs a small change to the #45 framework** (dashboard-ux §11: the `banner`
region is « one slot » and a section's `select` reads the dashboard payload): the `banner` region must accept several
sections stacked (8 px apart, `order` sorts them) and a section may source its data from another query. Both are
listed for `lead` in §14 and are `front`'s to implement in the dashboard module.

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ☰ Terminer la configuration : [Renseigner le profil du cabinet ›]       [Masquer] │
└──────────────────────────────────────────────────────────────────────────────────┘
```

- **Surface**: `--surface`, 1 px `--bordure`, radius `moyen`, padding 8 × 16, about 40 px high. No tint (it is not an
  alert), `list-checks` 16 `--texte-secondaire` at the left (`aria-hidden`).
- **Text**: `h2` « Terminer la configuration » inline `corps-fort` 13, followed by « : » and one **link-button per
  entry** (`corps`, `--primaire`, `chevron-right` 12). Entries are separated by 12 px (wrap on a second line).
- **« Masquer »**: ghost button, `text-xs`, at the right end, accessible name « Masquer le rappel de configuration ».
  It calls `onboarding_dismiss_reminder`; the banner leaves; focus goes to the dashboard `h1`. It comes back only
  when a step is skipped later (spec 9), never by itself.
- Wrapping: when the entries do not fit, they wrap under the heading, left-aligned, and « Masquer » stays top right.
  At narrow widths (< 30 rem) « Masquer » drops under the entries, right-aligned.
- `role="group"` labelled by its `h2`. Not announced on appearing. Light and dark, same tokens.
- An entry vanishes when its step is satisfied (profile got a name); the banner vanishes with its last entry.

### 9.2 Entries

| Step | Entry text | Destination (via `settings_window_open(section)`) |
|------|-----------|--------------------------------------------------|
| `firm_profile` | Renseigner le profil du cabinet | Réglages › Général |
| `backup` | Choisir un dossier de sauvegarde | Réglages › Sauvegarde |
| `calendar` | Connecter votre agenda | Réglages › Agenda & rappels |
| `numbering` | Régler la numérotation des dossiers | Réglages › Numérotation |

In M1 only the first can appear. Each entry's accessible name adds the destination: « Renseigner le profil du
cabinet, ouvre Réglages, section Général ».

### 9.3 Frames

One entry (M1), three entries (6-step fixture), welcome + reminder stacked, and the narrow wrap; each light and dark.

## 10. Copy table (`ui/src/i18n/fr.json`)

Keys proposed by `ux`; `front` may adjust a name and updates this page. Plurals use the catalog's `.one` / `.other`.

### Container, progress, actions

| Key | French |
|-----|--------|
| `onboarding.title` | Configuration de Harvey *(accessible name of `main`; not drawn)* |
| `onboarding.progress.label` | Progression de la configuration |
| `onboarding.progress.step` | Étape {current} sur {total} |
| `onboarding.progress.completed` | {label}, terminée |
| `onboarding.progress.current` | {label}, étape en cours |
| `onboarding.progress.skipped` | {label}, passée |
| `onboarding.progress.upcoming` | {label}, à venir |
| `onboarding.action.back` | Retour |
| `onboarding.action.skip` | Passer cette étape |
| `onboarding.action.skip.dirty` | Les informations saisies ne seront pas enregistrées. |
| `onboarding.action.back.dirty` | Les informations saisies ne seront pas enregistrées. |
| `onboarding.action.continue` | Continuer |
| `onboarding.action.finish` | Terminer |
| `onboarding.action.start` | Commencer |
| `onboarding.action.saving` | Enregistrement… |
| `onboarding.actions.label` | Actions de l’étape |
| `onboarding.error.save` | Cette étape n’a pas pu être enregistrée. *(second line: `error.storage` / `error.internal` / `error.maintenance`)* |
| `onboarding.conflict.title` | Le profil du cabinet a été modifié entre-temps. |
| `onboarding.conflict.body` | Vos saisies sont conservées. Les champs que vous n’avez pas touchés ont été mis à jour : choisissez Continuer pour enregistrer. |
| `onboarding.loading` | Chargement de la configuration… *(visually hidden, `aria-busy` region)* |

### Step labels and summaries

| Key | French |
|-----|--------|
| `onboarding.step.welcome.label` | Bienvenue |
| `onboarding.step.firm_profile.label` | Profil du cabinet |
| `onboarding.step.backup.label` | Sauvegarde |
| `onboarding.step.calendar.label` | Agenda |
| `onboarding.step.numbering.label` | Numérotation des dossiers |
| `onboarding.step.done.label` | Terminé |
| `onboarding.step.backup.summary` | Choisissez un dossier où Harvey enregistre une copie chiffrée de vos données. |
| `onboarding.step.calendar.summary` | Connectez votre agenda pour voir vos rendez-vous dans Harvey. |
| `onboarding.step.numbering.summary` | Choisissez le format de numérotation de vos dossiers. |

(`firm_profile`'s heading and intro are `firm.onboarding.title` / `firm.onboarding.intro` from #43. Summaries are
used by the new-steps prompt; the owning issue edits its own string.)

### Welcome

| Key | French |
|-----|--------|
| `onboarding.welcome.title` | Bienvenue dans Harvey |
| `onboarding.welcome.promise` | Vos données restent sur ce Mac. |
| `onboarding.welcome.body` | Harvey fonctionne sans compte et sans serveur : vos clients, vos dossiers et votre temps sont enregistrés uniquement ici. Rien ne quitte votre Mac, sauf si vous choisissez vous-même un dossier de sauvegarde. |
| `onboarding.welcome.next` | Quelques réglages rapides vont suivre. Vous pouvez tous les passer. |
| `onboarding.filevault.active.title` | Le chiffrement du disque FileVault est activé. |
| `onboarding.filevault.active.body` | Vos données sont protégées si votre Mac est perdu ou volé. |
| `onboarding.filevault.inactive.prefix` | Avertissement : *(visually hidden)* |
| `onboarding.filevault.inactive.title` | FileVault n’est pas activé sur ce Mac. |
| `onboarding.filevault.inactive.body` | Sans lui, les fichiers de Harvey peuvent être lus par quiconque accède à votre disque, ce qui est un risque pour le secret professionnel. Pour l’activer, ouvrez {path}. Vous pouvez continuer sans l’activer. |
| `onboarding.filevault.unknown.title` | Harvey n’a pas pu vérifier l’état de FileVault. |
| `onboarding.filevault.unknown.body` | Pour protéger le secret professionnel, assurez-vous qu’il est activé : {path}. |
| `onboarding.filevault.path` | Réglages Système › Confidentialité et sécurité › FileVault *(the `{path}` value, `corps-fort`)* |

### Done

| Key | French |
|-----|--------|
| `onboarding.done.title.complete` | Tout est en place |
| `onboarding.done.lead.complete` | Votre cabinet est prêt. Vous pourrez modifier chacun de ces réglages à tout moment, dans Réglages. |
| `onboarding.done.title.pending` | Presque terminé |
| `onboarding.done.lead.pending.one` | Il reste une étape que vous avez passée. Vous pouvez la compléter maintenant ou plus tard, dans Réglages. |
| `onboarding.done.lead.pending.other` | Il reste {count} étapes que vous avez passées. Vous pouvez les compléter maintenant ou plus tard, dans Réglages. |
| `onboarding.done.list.title` | À compléter plus tard |
| `onboarding.done.destination` | Réglages › {section} |
| `onboarding.done.open` | Ouvrir |
| `onboarding.done.open_label` | Ouvrir Réglages, section {section} |
| `onboarding.done.filevault.title` | Rappel : FileVault n’est pas activé sur ce Mac. |
| `onboarding.done.filevault.body` | Pour protéger le secret professionnel, activez-le dans {path}. |

### New-steps prompt

| Key | French |
|-----|--------|
| `onboarding.new_steps.title` | Nouvelles étapes de configuration |
| `onboarding.new_steps.description.one` | Cette version de Harvey ajoute une étape de configuration. Vous pouvez la faire maintenant ou plus tard, dans Réglages. |
| `onboarding.new_steps.description.other` | Cette version de Harvey ajoute {count} étapes de configuration. Vous pouvez les faire maintenant ou plus tard, dans Réglages. |
| `onboarding.new_steps.now` | Configurer maintenant |
| `onboarding.new_steps.later` | Plus tard |
| `onboarding.new_steps.error` | Les étapes n’ont pas pu être mises de côté. *(second line: the `AppError` sentence)* |

### Reminder

| Key | French |
|-----|--------|
| `onboarding.reminder.title` | Terminer la configuration |
| `onboarding.reminder.dismiss` | Masquer |
| `onboarding.reminder.dismiss_label` | Masquer le rappel de configuration |
| `onboarding.reminder.step.firm_profile` | Renseigner le profil du cabinet |
| `onboarding.reminder.step.backup` | Choisir un dossier de sauvegarde |
| `onboarding.reminder.step.calendar` | Connecter votre agenda |
| `onboarding.reminder.step.numbering` | Régler la numérotation des dossiers |
| `onboarding.reminder.step_label` | {entry}, ouvre Réglages, section {section} |

### À propos

| Key | French |
|-----|--------|
| `settings.about.filevault.title` | Chiffrement du disque |
| `settings.about.filevault.label` | FileVault |
| `settings.about.filevault.active` | Activé |
| `settings.about.filevault.inactive` | Désactivé |
| `settings.about.filevault.unknown` | Non vérifié |
| `settings.about.filevault.active.hint` | Le chiffrement du disque FileVault est activé. |
| `settings.about.filevault.inactive.hint` | FileVault n’est pas activé sur ce Mac. Pour protéger le secret professionnel, activez-le dans {path}. |
| `settings.about.filevault.unknown.hint` | Harvey n’a pas pu vérifier l’état de FileVault. Vérifiez qu’il est activé dans {path}. |

The `settings.about.filevault.*` strings do not reuse the `onboarding.filevault.*` ones to keep the Settings window
free of the onboarding catalog (the settings window loads its own namespaces); the path value is shared as
`onboarding.filevault.path`, or duplicated as `settings.about.filevault.path` if the namespaces are split.

## 11. Keyboard summary

| Keys | Action |
|------|--------|
| `Tab` / `⇧Tab` | Body in DOM order (profile: the ten fields; done: the « Ouvrir » buttons; welcome: nothing), then the pied: « Retour », « Passer cette étape », « Continuer » / « Commencer ». Progress, FileVault block, message slot: no stop. |
| `⌘↩` | Continuer / Commencer / Terminer, from anywhere (D10). Ignored while a save is in flight. |
| `↩` | Welcome and done, with focus on the page: Continuer / Commencer. On a button or link: its own action. Profile step in a field: nothing. |
| `⌘[` | Retour (not on the first step). |
| `Échap` | Nothing in the container; « Plus tard » in the new-steps dialog. |
| `⌘,` | Opens Réglages (works throughout). |

Focus after an action: step change → new `h1`; failed validation → the field; failed save or conflict → focus stays
on the pressed button and the slot is announced (`role="alert"`); « Commencer » / « Terminer » / « Masquer » / « Plus
tard » → the dashboard `h1`; « Ouvrir » → the settings window comes to front, and when it closes focus returns to
that button.

## 12. Accessibility

- **Landmarks**: the container is one `<main>` (named `onboarding.title`). The progress is a `role="group"`; the
  pied is a `role="group"` « Actions de l’étape »; the FileVault block, done summary, and reminder are
  `role="group"` with their heading. There is no `nav`.
- **Headings**: one `h1` per step (the step title), `h2` for done's « À compléter plus tard » and the dashboard
  banner's « Terminer la configuration », and for the profile groups (#43).
- **Progress announced** by `aria-describedby` on the `h1` (D13) and per-circle labels (§2.2); VoiceOver reads the
  `ol` as « liste de 3 éléments ».
- **FileVault** is never conveyed by colour alone: icon shape differs (shield-check / triangle-alert /
  shield-question), the title is a sentence, the warning has the hidden prefix « Avertissement : », and in
  À propos the value is a word.
- **Contrast AA in both themes** (table by `ui`): text on `--fond` and `--surface`; `--texte-secondaire` small text;
  text on `--statut-attention-fond` (the inactive block, the conflict slot, the done row); `--destructive` message
  text; non-text: circle outlines and dashed skipped outline, hairlines `--bordure` where they are the only boundary
  (3:1), focus ring, status icons (3:1).
- **Larger text to 200 %**: sizes in rem, the pied wraps (§2.1), the progress grows, the dialog scrolls inside
  (80 % of the window); nothing is cut. **Reduced motion**: the step fade is removed, spinners are static.
- **Targets**: buttons 36 px (≥ 24 px AA), the « Ouvrir » and reminder buttons 28 px min.
- **Decorative**: brand icon, check illustration, row icons: `aria-hidden` / `alt=""`.

## 13. What `ui` draws (page `Onboarding` in Harvey.figcraft, English layer names, French copy, each light and dark)

1. **Container anatomy** (annotated): drag header, progress, `h1`, body, message slot, pied, the 480 px column.
2. **Progress strip**: 3 steps (welcome current · profile current · done current) and 6 steps (the fixture in
   completed / skipped / current / pending), and the narrow row at 200 %.
3. **Welcome × 3**: FileVault `active`, `inactive`, `unknown`.
4. **Firm profile × 3** inside the container: empty, filled, with errors (reuse the #43 `Settings · Général`
   onboarding frames inside the container), plus the **failed save** and **conflict** message-slot states on the
   filled frame, and the **« Enregistrement… »** button state.
5. **Done × 3**: nothing skipped, one skipped (profile), several skipped (6-step fixture: profile, backup, numbering);
   plus a done frame with the **FileVault inactive** row.
6. **New-steps prompt**: one step (calendar fixture), two steps; plus the container with a single new step
   (« Étape 1 sur 1 », « Terminer »).
7. **Reminder**: one entry, three entries, stacked under the welcome banner, narrow wrap, over a dashboard
   outline.
8. **À propos FileVault line** × 3 (active, inactive, unknown), as a group in the À propos frame.
9. **Loading** (container skeleton) and **larger text** 150 % / 200 % (welcome, profile, done) at 640 px content width.
10. Plus `README.md` with element → token or class and the contrast table (spec: `ui` deliverable).

Tokens named here: `--fond`, `--surface`, `--bordure`, `--separateur`, `--primaire`, `--primaire-teinte`,
`--primaire-contraste`, `--statut-succes`, `--statut-succes-fond`, `--statut-attention`, `--statut-attention-fond`,
`--destructive`, `--texte-principal`, `--texte-secondaire`, `--ring`. New tokens: none (`ui` confirms names against
`brand/tokens.json`; the circle size and the 52 px drag header are *proposals*).

## 14. Notes for `front` and `lead`

- **No change to the API**: everything uses `onboarding_state`, `onboarding_complete_step`,
  `onboarding_dismiss_reminder`, `settings_window_open(section)` as in `api-contract.md`.
- **Done list** is derived client-side: `state = skipped && needs_attention && settings_section != null` (the server
  already never sets `needs_attention` for `welcome` / `done`; the reminder entries of §9.2 exist only for steps with a
  section).
- **New-steps container** filters the server's `steps` to those `pending` at prompt time (§7.2); `done` is already
  completed in that mode.
- **Reminder host**: a new dashboard banner-region section `onboarding_reminder` fed from `onboarding_state`; the
  dashboard payload is unchanged. Framework impact (#45 §11): the `banner` region stacks several sections instead of
  one slot, and a section can take its data from a query other than the dashboard payload; `lead` to confirm before
  task 4.
- **#43 §9 and `↩`**: confirmed unchanged (inert in fields); `⌘↩` is the container's addition (D10).
- **Gate flicker**: the first-run gate must not render the shell before `onboarding_state` resolves (§2.4), or the dashboard flashes under the container.

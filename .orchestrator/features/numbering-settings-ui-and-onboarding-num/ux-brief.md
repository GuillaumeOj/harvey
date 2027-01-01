# UX brief: matter numbering (#72)

Lawyers already number their matters, often on paper, and want Harvey to carry on. Most will keep a ready-made format and
never come back. A few need their own pattern, and must manage it without learning a syntax. The next reference on
screen is what tells them that they got it right. French with *vouvoiement*, sober and warm, keyboard first (SPEC §9.3),
accessible (NFR-07).

Read first: [`spec.md`](spec.md), [`api-contract.md`](api-contract.md), and the validation keys in the
[spec of #69](../numbering-engine-pattern-grammar-validat/spec.md). Then these designs, under
`.orchestrator/features/*/design/`:

- `settings-ux.md` (#42): window 760 × 540, minimum 640 × 460, groups, rows, maintenance;
- `onboarding-ux.md` (#46) and `backup-ux.md` (#66): the container, and the last step added to it;
- `reference-lists-ux.md` (#44): practice areas and their codes;
- the #41 kit: buttons, dialogs, form fields, empty state.

## 1. Réglages › Numérotation, « Dossiers »

- **Format**: three presets and « Personnalisé », as selectable cards with an example in mono. Settle the French name of each
  preset, the line that explains it (« Repart à 1 chaque année »), and how four cards fit the minimum window.
- **Reset and scope**: visible with a preset, or only with « Personnalisé »? Settle it. Proposal: a preset says them in words
  and « Personnalisé » shows the controls.
- **Pattern editor**: mono field, one chip per token (`{YYYY}` `{YY}` `{MM}` `{SEQ:n}` `{AREA}` `{CLIENT}`) with a French
  name that says what it gives, and the width stepper (1 to 8). Settle the chip's label: the token, its meaning, or both.
  Long pattern (100 characters at most).
- **Disabled options**: what « Chaque année », « Chaque mois » and « Par domaine d'activité » say when the pattern lacks a
  token. An option that is selected and becomes impossible stays selected, with its error.
- **Preview**: « Prochaine référence ». Area picker when the format uses the practice area. States: first load, updating
  (it must not flicker), error, an area without a code (warning, with a way to Listes de choix), `{CLIENT}` with a sample code.
- **Errors**: one message per key of #69 (matter keys; the invoice ones are for #94). Several at once under one field.
- **Save**: where « Enregistrer » is, disabled, in progress, saved, failed. A way to cancel the changes.
- The notice « Modifier le schéma ne renumérote pas les dossiers existants. »

## 2. « Prochain numéro »

It moves the counter forward and can never go back. Settle: where it is, so that nobody takes it for part of the format;
the disabled state while changes are not saved; the resulting reference while typing; the errors (below the current number,
with that number; below 1; too large); the confirmation, with the resulting reference and, for a per-area scope, the name
of the area; what is said once applied.

## 3. « Factures »

An empty state, « Disponible avec la facturation ». Nothing to click.

## 4. Leaving with unsaved changes

A dialog with « Enregistrer », « Abandonner » and « Annuler », and its variant without « Enregistrer » when the form is
invalid. Settle the title, the text, the initial focus, and where the focus goes after each answer. Cases: another
section, a section asked for by the main window, the window being closed, a save that fails.

## 5. Onboarding step « Numérotation des dossiers »

Inside the #46 container: title, one or two sentences, the three presets, the one in force selected, and one line that says
where to write a custom format. Settle the variant where a custom format is already in force (nothing selected, the current
format shown), what the `area_year` preset says about practice-area codes, and a failed save. Draw the end step with this
step skipped and with everything done, and the « Nouvelles étapes » card.

## For every state

Focus, keyboard (one tab stop for the cards, arrows inside), what VoiceOver says (the chips by their meaning, never
« accolade Y Y Y Y »; the preview without chatter), light and dark, maintenance (everything disabled), minimum window, text
at 150 % and 200 %. No state may rely on colour alone.

## Words

Fixed by the issue: « Numérotation des dossiers », « Modèle », « Réinitialisation », « Jamais », « Chaque année », « Chaque
mois », « Portée », « Globale », « Par domaine d'activité », « Prochaine référence », « Prochain numéro », « Enregistrer ». The
settings section of the lists is called « Listes de choix » on screen. Check `ui/src/i18n/fr.json` for the keys that exist.

## Deliverables

- `ux`: `design/numbering-ux.md` in English, UI strings in French, with the i18n key of every string and the reason of each
  choice in one line. Then hand off to `ui`.
- `ui`: hi-fi frames of every state above, light and dark; PNG exports in `design/`; `design/README.md` with the file list,
  element → token or class, and a WCAG AA contrast table for both themes.

## Rules for `ui` (from the user's past reviews)

- Work in the shared `Harvey.figcraft` on Google Drive, never in a repo `.figcraft`. Follow
  [`docs/design-file.md`](../../../docs/design-file.md). The settings frames go on a new page `Settings · Numbering`, between
  `Settings · Choice lists` and `Settings · Backup`; the step goes on `Onboarding`. Add the page to the four places that
  document names, then run `bun scripts/check-design-file.ts <file>`: your pages must add no error.
- Frames in sections, light on the left and dark on the right, named `NN · State · size · light` / `dark`.
- Other teams edit the file: read it again right before saving, save at once, and touch nothing else than your sections
  and missing masters on `Components`.
- Page and layer names in English, UI copy in French. Masters as instances, Lucide icons, `Harvey · Couleurs` /
  `Harvey · Dimensions` variables, never raw values.
- Load Inter and JetBrains Mono before the first export and check that they are used. A paragraph is one wrapping text
  node. Icons keep a gap from their label. Rows have the same padding whatever the control.
- Export the final PNGs from the saved file, reopened, and look at those.
- In the README, name the brand type utilities (`corps`, `corps-fort`, `legende`, `titre-*`), never `text-sm` and the like.

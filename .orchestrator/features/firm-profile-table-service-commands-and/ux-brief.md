# UX brief: Settings › Général, firm profile (#43)

Général is the first section of the Réglages window (#42). It holds the firm's identity: what will appear on every
issued invoice (#94) and what the onboarding asks for (#46). It is sober and warm (§8.1), keyboard first (§9.3),
fully French with *vouvoiement* and short, plain labels (NFR-05), and accessible (NFR-07).

Read first: `spec.md` (decisions 7–10), `api-contract.md` (fields, limits, error keys), and the #42 design in
`.orchestrator/features/settings-window-sections-skeleton-own-ca/design/` (`settings-ux.md`, `README.md` and the
generic section / row-state frames). Reuse its section layout, row states, « Enregistré » feedback, inline error
style and maintenance banner. The form controls are the #41 kit (`TextField`, `Field`): see
`.orchestrator/features/shared-ui-components-data-table-quick-cr/design/`.

## What to design

### The section

- Fields: **name**, **address** (line 1, line 2, postal code, city; country shown as « France », not editable),
  **SIREN**, **SIRET**, **VAT number**, **bar** (barreau). Nothing about VAT regime, payment terms, late rate or
  mediator (that is Temps & facturation, #92).
- Group them (e.g. « Cabinet », « Adresse », « Identifiants »). Decide the groups, their titles and order.
- For each field: label, help text where it helps (e.g. where to find the SIREN, that the identity appears on
  invoices), placeholder or example format, input width. Field labels proposed: « Nom du cabinet », « Adresse »,
  « Complément d’adresse », « Code postal », « Ville », « Pays », « SIREN », « SIRET », « N° de TVA
  intracommunautaire », « Barreau ». Confirm or improve.
- Rows here are text fields, so the #42 row pattern (label left, control right) may not fit a two-line address or a
  long firm name. Decide: same row pattern, or a stacked form layout inside the groups. Say why.
- A short intro line under the section title (why this matters: invoices, onboarding)? Decide.
- Should SIREN / SIRET be shown grouped (« 732 829 320 », « 732 829 320 00074 ») once saved, while stored as digits?
  Recommendation: yes, display grouped, accept any spacing on input. Decide.
- The VAT number: should the UI offer to compute it from the SIREN (« Calculer depuis le SIREN »)? Optional;
  decide, but keep it out if it adds noise.

### States (frames for each, light and dark)

1. **Empty** (fresh install): every field empty, placeholders visible.
2. **Filled**: a realistic firm (use a fictitious name, e.g. « Cabinet Martin & Associés », a Paris address, a
   valid SIREN such as `732 829 320`, SIRET `732 829 320 00074`, VAT `FR44 732829320`, barreau « Paris »).
3. **Field validation errors**: SIREN invalid, SIRET invalid, SIRET ≠ SIREN, VAT invalid, VAT ≠ SIREN. Write the
   French message of each error key in `api-contract.md` (including `firm.too_long` and `firm.country_invalid`).
4. **Saving / saved**: a field while its save is in flight, then « Enregistré ». The identifiers save together
   (SIREN + SIRET + VAT): show what the user sees when the SIREN is changed and the stored SIRET no longer matches
   (the error lands on SIRET, the new SIREN stays in its field, unsaved). Is there an "unsaved" marker? Decide.
5. **Conflict**: the profile was changed meanwhile in another window (onboarding). Message « Cet élément a été
   modifié entre-temps. » near the field, the fresh values elsewhere. Decide where it shows.
6. **Long content**: a long firm name (≈ 120 chars) and a two-line address; nothing clips or overlaps.
7. **Maintenance**: inputs disabled under the #42 banner.
8. **Loading** and **read error**: reuse the #42 loading rows and error block.

### Reusable « Profil du cabinet » form variant (for onboarding, #46)

- The same form, mounted in a full main-window onboarding step instead of the settings window. Design the
  `onboarding` variant: width, title (« Profil du cabinet »), intro copy, and what differs from Général (e.g. no
  per-field « Enregistré », save on « Continuer »?). The onboarding container itself (progress, « Passer cette
  étape », « Retour », « Continuer ») is #46: draw only enough of it to place the form.
- Empty, filled and with validation errors.

### Keyboard and accessibility

- Tab order, `↩` saves a field, `Échap` reverts an unsaved field to its stored value? Decide.
- Each error is announced (`aria-describedby`, live region of #42) and the field is `aria-invalid`.
- Contrast AA for help text, placeholders and errors in both themes.

## Deliverable

`design/general-ux.md`: layout and grouping, every label, help text, placeholder and error message (French, final
copy), the state list with what changes, keyboard behaviour, and the decisions asked above with a one-line reason.
Then hand off to `ui`, who builds the frames in Harvey.figcraft on a page `Settings · Général`.

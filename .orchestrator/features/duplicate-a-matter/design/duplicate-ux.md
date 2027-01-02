# Duplicate a matter: UX (#75)

Input to `ui` (frames) and `front` (behaviour). Sources: `spec.md`, `api-contract.md`, `ux-brief.md`.

Only what differs from these is described:

- `matters-ux.md` of #73, §2 (« Nouveau dossier »), §3 (reference block), §4.2 (« … » menu), §15 (copy). Until #73 is merged:
  `git show orch/matters-ui-list-detail-page-creation-par/integration:.orchestrator/features/matters-ui-list-detail-page-creation-par/design/matters-ux.md`
- `kit-ux.md` of `shared-ui-components-data-table-quick-cr`: modal, toasts, form kit.

Typography and plurals as #73. *Vouvoiement*, no exclamation mark. Fictitious data.

## 1. Decisions (the nine points of the brief)

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| 1 | Menu item | « Dupliquer le dossier », second, after « Modifier la référence… », above the separator. Text only, no icon. Open, closed and archived matters. No shortcut. | It is where `registerMatterAction` puts it. No item of this menu has an icon (`matters-53` of #73): one alone would break the alignment of the labels. |
| 2 | Order, first focus, what is not copied | Intitulé, Client, Domaine, Référence, Parties. First focus: Intitulé, always. One line above the fields: « Le nouveau dossier s’ouvre aujourd’hui, sans le résumé, les notes ni les fichiers du dossier. » | The title is what changes most. One sentence also covers the opening date, and says nothing about the source. |
| 3 | « (copie) » | The whole prefilled title is selected (spec 13). A long title is cut, ends in « … (copie) » and a line says so. | Typing replaces, `→` goes to the end. A silent cut would go unnoticed: the field shows only part of the text. |
| 4 | « Copier les parties » | A ticked checkbox with the number. No party: no checkbox, « Aucune partie. » The fee agreement goes just below (#97). | The number says what is about to be copied. A checkbox with nothing to copy is a false choice. |
| 5 | Missing code | No button and no field in the block. The hint names the code, where to add it, or what else to choose (§3). « Dupliquer » stays enabled; pressed, it is refused and the hint turns to the error tone. | A disabled button would make `↩` do nothing, with no word why. #73 and the kit already refuse on submit. |
| 6 | Archived source, archived client, deactivated area | One neutral line each (`info` icon): an info banner above the fields for the source, a field note for the other two (§4). | The word is where the gap is. Nothing is wrong with the source. |
| 7 | Client changed | Yes, under the checkbox: « Vous changez de client : les parties restent les mêmes. » Only while ticked. | The new client may be one of those parties; the lawyer should check. |
| 8 | Refusals | On the field, in the reference block, or in the banner (§5). | As #73. |
| 9 | Toast and focus | « Dossier dupliqué », or with the reference when it differs from the preview. Focus on the `h1` of the new page, « Résumé » tab, scrolled to the top. | As #73. The same route must not keep the source's tab or scroll. |

## 2. Layout

`QuickCreateModal`, title « Dupliquer le dossier », `submitVerb` « Dupliquer » / « Duplication… » (footer hint included).

```
Dupliquer le dossier                                               ×
Le nouveau dossier s’ouvre aujourd’hui, sans le résumé, les notes
ni les fichiers du dossier.
ⓘ Ce dossier est archivé. Le nouveau ne le sera pas.          (archived source)
Intitulé
  [ Divorce Aubry (copie)                                       ]
Client
  👤 Hélène Aubry · Client                                 Changer
  Le client ne pourra pas être modifié ensuite.
Domaine (facultatif)
  [ Droit de la famille                                       ▾ ]
Référence
  2027-0013
  ⓘ Aperçu. La référence définitive est attribuée à la création.
[✓] Copier les parties (3)
    Avec les informations de procédure et les notes.
                                            [Annuler] [Dupliquer]
```

| Field | Prefill and rules |
|-------|-------------------|
| Intitulé | « {title} (copie) ». Required, 200, counter from 160. No special case for a title that already ends in « (copie) ». |
| Client | The source's client as the chosen row of #73 §2.2, empty if archived. Same search, « Changer » and « Nouveau client ». |
| Domaine | The source's area, empty if none or deactivated. `RefValuePicker`, clearable, full width (no Statut beside it). |
| Référence | §3 |
| Copier les parties | Ticked. Under its label, aligned with it: `matters.duplicate.parties_detail` (a copied party keeps its court, chamber, RG number, other references and notes), then the note of decision 7. |

**Long title.** If « {title} (copie) » is over 200, keep as much of the start as fits with « … (copie) » in 200, counted as the
field does (no split surrogate pair, no trailing space). The line « L’intitulé a été raccourci pour tenir en 200 caractères. » sits
under the field until the title is edited. The field is one line, as in #73.

**Parties.** The number comes from `matter_party_list` of the source. While it loads, or if it fails: « Copier les parties », no
number, ticked, usable. The note of decision 7 shows when the chosen client is not the source's, including after an archived one.

**#97, not built now.** « Copier la convention d’honoraires » is a second checkbox 8 px under the first and its note, unticked in
the frame. #97 settles its default, its help and what shows when there is no agreement.

## 3. Reference block

The block of #73 §3, reused with editing off: no « Modifier », « Saisir la référence », manual field or « taken » state.

| State | Value line | Hint under it |
|-------|-----------|---------------|
| No client | « — » | `matters.reference.waiting_client` |
| First calculation (> 400 ms) | spinner `matters.reference.loading` | none |
| Preview | `2027-0013` | `matters.reference.preview_hint` |
| Recalculating (> 400 ms) | previous value at 60 % + spinner | unchanged |
| Area needed, none chosen | « — » | `matters.reference.area_required` |
| Area without a code | « — » | `matters.duplicate.area_without_code` + link « Ouvrir les listes de choix » |
| Client without a short code | « — » | `matters.duplicate.client_without_code` + link « Ouvrir sa fiche » |
| Both codes missing | « — » | both lines, area first, each with its link |
| Preview failed | « — » | `matters.reference.failed` + button « Réessayer » |
| Refused | as the missing case | the same hint, destructive tone, alert icon, `role="alert"`; neutral again when area or client changes |

- « Ouvrir les listes de choix » opens Réglages and keeps the modal, as #73. The preview then refreshes by itself.
- « Ouvrir sa fiche » leaves the modal (« Abandonner la saisie ? » only if something was changed). The user adds the code, comes
  back to the matter and duplicates.

## 4. States

Default is §2, loading and preview states are §3, refusals §5, parties and long title §2.

| State | What differs |
|-------|--------------|
| Loading | The prefill is immediate (the page has the matter): only the preview and the party number are awaited. |
| Client changed | New preview, decision 7. The area stays. |
| No client chosen (« Changer ») | As #73 §2.2. |
| Archived source | Above the fields, `<FormBanner tone="info">` with `matters.duplicate.source_archived`. A closed source needs no word. |
| Archived client | Client empty. Under « Le client ne pourra pas… »: `matters.duplicate.client_archived` + link « Ouvrir sa fiche » (to restore). Goes once a client is chosen. |
| Deactivated area | Domaine empty. Under it: `matters.duplicate.area_inactive`. Goes once an area is chosen. |
| No area on the source | Domaine empty, no word. |
| No party | `matters.party.empty` in place of the checkbox and its notes. |
| Submitting | Kit §2.2, « Duplication… ». The checkbox is locked too, without losing focus. |
| Success | Modal closes, new page, toast (no action on it). |
| Cancelled | Focus back on « … » (pass it as `opener`: the menu item is gone). |
| 960 px, text 150 % | The body scrolls, header and footer stay, every line wraps. |

## 5. Refusals

| Refusal | Where | Text |
|---------|-------|------|
| Blank title (checked by the form) | Intitulé | `validation.matter.title_required` |
| `matter.too_long` (title) | Intitulé | `validation.matter.too_long`; the form's own check says `form.too_long` |
| No client (checked by the form) | Client | `form.required` |
| `matter.client_archived` | Client | `validation.matter.client_archived` |
| `not_found` client | Client | `error.not_found` |
| `ref.inactive`, `ref.wrong_list` | Domaine | `validation.ref.inactive`, `.wrong_list` |
| `not_found` ref_value | Domaine | `error.not_found` |
| `numbering.area_code_missing`, `.client_short_code_missing` | Reference block, error tone | the hint of §3, **never** `validation.numbering.*` |
| `not_found` matter (source deleted) | banner | `matters.gone.text` |
| storage, internal, permission, maintenance | banner | `formatAppError` |

Focus: the field in error; for numbering, Domaine if the area is the cause, else the block's « Ouvrir sa fiche »; for the banner,
« Dupliquer ».

For `front`: this is #73's handling of `numbering.*` (§2.3, §3.2), not a second one. Keep it with the shared reference block
(error tone, focus, preview asked again so the block has the cause) and call it from both modals: `validation.numbering.*` tell
the user to type the reference, and `client.short_code` is not a form field, so `mapAppErrorToForm` must not get these two.

## 6. Focus and VoiceOver

Tab order: Intitulé → Client (or « Changer ») → [« Nouveau client »] → [« Ouvrir sa fiche » of the archived client] → Domaine →
[block links or « Réessayer »] → [Copier les parties] → « Annuler » → « Dupliquer » → ×.

- The dialog is described (`describedBy`, several ids) by the intro and by every line of decision 6, so they are heard on opening
  even if the user presses `↩` at once: « Dupliquer le dossier, fenêtre de dialogue, Le nouveau dossier s’ouvre aujourd’hui… »
- Intitulé: « Intitulé, obligatoire, champ de saisie », its value selected; described by the cut line when shown.
- Each field is described by its lines. The block is announced as #73 §3.4 (« Référence prévue : 2027-0013. »).
- Checkbox: « Copier les parties (3), case à cocher, cochée »; described by its detail line and by the note of decision 7. The
  note is also announced politely when it appears.
- New page: `h1` « titre niveau 1, Divorce Aubry (copie) »; the toast is read politely.

## 7. Copy

### 7.1 New keys

| Key | French |
|-----|--------|
| `matters.action.duplicate` | Dupliquer le dossier (menu item and dialog title) |
| `matters.duplicate.submit` | Dupliquer |
| `matters.duplicate.submitting` | Duplication… |
| `matters.duplicate.intro` | Le nouveau dossier s’ouvre aujourd’hui, sans le résumé, les notes ni les fichiers du dossier. |
| `matters.duplicate.source_archived` | Ce dossier est archivé. Le nouveau ne le sera pas. |
| `matters.duplicate.copy_title` | {title} (copie) |
| `matters.duplicate.title_cut` | L’intitulé a été raccourci pour tenir en 200 caractères. |
| `matters.duplicate.client_archived` | La fiche de {name} est archivée. Choisissez un autre client, ou restaurez-la puis dupliquez à nouveau. |
| `matters.duplicate.area_inactive` | Le domaine « {area} » est désactivé : il n’est pas repris. |
| `matters.duplicate.area_without_code` | Le domaine « {area} » n’a pas de code. Ajoutez-en un dans les listes de choix, ou choisissez un autre domaine. |
| `matters.duplicate.client_without_code` | {name} n’a pas de code court. Ajoutez-en un sur sa fiche avant de dupliquer. |
| `matters.duplicate.copy_parties.one` | Copier la partie ({count}) |
| `matters.duplicate.copy_parties.other` | Copier les parties ({count}) |
| `matters.duplicate.copy_parties_unknown` | Copier les parties |
| `matters.duplicate.parties_detail` | Avec les informations de procédure et les notes. |
| `matters.duplicate.other_client` | Vous changez de client : les parties restent les mêmes. |
| `matters.duplicated` | Dossier dupliqué |
| `matters.duplicated.other_reference` | Dossier dupliqué avec la référence {reference}. |
| `matters.duplicate.copy_fee_agreement` | Copier la convention d’honoraires (**reserved for #97, not added now**) |

The other-reference toast follows #73 §2.3: only when a preview was shown and the returned reference is different.

### 7.2 Keys of #73 relied on

Added by #73, same text. `front` takes them from the merged catalog.

| Key | French |
|-----|--------|
| `matters.column.title` | Intitulé |
| `matters.column.reference` | Référence |
| `matters.new.client_placeholder` | Nom d’un client ou d’un prospect |
| `matters.new.client_fixed` | Le client ne pourra pas être modifié ensuite. |
| `matters.new.no_client` | Aucun client ni prospect ne correspond. |
| `matters.reference.waiting_client` | Choisissez un client : la référence sera calculée. |
| `matters.reference.loading` | Calcul de la référence… |
| `matters.reference.preview_hint` | Aperçu. La référence définitive est attribuée à la création. |
| `matters.reference.preview_announce` | Référence prévue : {reference}. |
| `matters.reference.area_required` | Choisissez un domaine : la référence en dépend. |
| `matters.reference.open_lists` | Ouvrir les listes de choix |
| `matters.reference.open_client` | Ouvrir sa fiche |
| `matters.reference.failed` | La référence n’a pas pu être calculée. |
| `matters.gone.text` | Ce dossier a été supprimé ou n’existe pas. |
| `matters.party.empty` | Aucune partie. |
| `validation.matter.client_archived` | La fiche de ce client est archivée. Restaurez-la pour ouvrir un dossier. |
| `validation.matter.title_required` | Saisissez l’intitulé du dossier. |
| `validation.matter.too_long` | Ce texte est trop long. |

Not used: `matters.reference.area_without_code`, `.client_without_code`, `.enter`, `.edit_label`, `.manual_hint`, `.automatic`
(they offer to type the reference).

Already in the catalog: « Client » `clients.stage.client`, « Domaine » `clients.column.area`, « Changer »
`clients.create.change`, « Réessayer » `table.error.retry` (keep the block's own key if #73 gave it one), and `nav.clients`,
`nav.prospects`, `quick_create.*`, `combobox.*`, `form.*`, `error.*`, `validation.ref.*`. The « Nouveau client » button is the
one of #73's client field, unchanged.

## 8. Kit and shared changes for `front`

1. The reference block of #73 takes one prop, `editable={false}`; it then picks the `matters.duplicate.*` missing-code texts itself.
2. The client field of #73 forwards `notes` to `Field`; the archived-client line goes through it. The deactivated-area and
   cut-title lines use `help` or `notes` too. One field note (`info` icon, text, optional link) serves all three.
3. A `CheckboxField` in the form kit, unless #73 brings one: the wrapper of `ToggleField` around `components/ui/checkbox`, as
   already done locally in `PointForm.tsx` (`PrimaryControl`) and `AffiliationDialog.tsx` (`PrimaryField`, with its
   `role="status"` note). It reads `isSubmitting` itself and sets `aria-disabled`, since `QuickCreateModal` locks only inputs
   and textareas.

## 9. Frames for `ui`

Page **Matters** of Harvey.figcraft, in a section « Duplicate », light and dark, 1200 × 800 unless said. Sample: « Divorce Aubry »,
Hélène Aubry, « Droit de la famille », source `2027-0012`, new `2027-0013`, 3 parties.

| Name | Content |
|------|---------|
| `duplicate-01-menu` | Matter page, « … » open |
| `duplicate-10-filled` | Modal as §2, title selected |
| `duplicate-11-client-changed` | Client « Société Belvédère », new preview, note of decision 7 |
| `duplicate-12-loading` | Opening: reference calculating, checkbox without number |
| `duplicate-14-server-error` | Banner |
| `duplicate-20-reference-states` | One sheet: preview, calculating, area to choose, area without a code, client without a short code, refused |
| `duplicate-30-archived-source` | Banner above the fields |
| `duplicate-31-archived-client` | Empty client field with its line |
| `duplicate-32-inactive-area` | Empty area with its line, block « area needed », no party |
| `duplicate-40-fee-agreement` | Second checkbox, captioned « Later work (#97) » outside the window |
| `duplicate-50-long-title` | 200 characters, counter and cut line |
| `duplicate-51-text-150` | Modal at 150 %, 960 px wide, body scrolling |
| `duplicate-60-toast` | New matter's page, focus ring on `h1`, toast « Dossier dupliqué » |
| `duplicate-61-toast-reference` | The toast alone, with another reference, beside `60` |

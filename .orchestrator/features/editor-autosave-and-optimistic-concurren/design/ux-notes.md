# UX notes — autosave status and conflict notices (#52)

Answers every question of `ux-brief.md`; nothing here contradicts `spec.md` §3.8 or `api-contract.md`. All strings are
French and go into `locale/fr.ts`. Sits on the #50 editor (`blocknote-editor-component-blocks-slash/design/ux-notes.md`):
same inline notice area as the paste notice, same hidden polite live region (`announcer.ts`), same read-only mode.
No low-fi frame was drawn: the layout is simple enough to be fully specified here; ui draws the hi-fi directly.

## 1. Save status: states

One text slot, always the same height (reserved, so nothing shifts). Icon (lucide, 14) **and** text, never colour alone.
Text style `etiquette` (12/16), colour `--texte-secondaire` for the quiet states, `--texte-principal` for the two that
ask for attention (the icon carries the status colour; status colours are not used as text, contrast is not guaranteed).

| State | Text | Icon (colour) | Visible when | Leaves when |
| --- | --- | --- | --- | --- |
| idle | — (slot empty) | — | opened, no edit yet; after `saved` has faded; after a reload (nothing sent) | — |
| saving | « Enregistrement… » | `loader-circle`, 1 s spin (static under reduced motion) | a save has been **in flight for ≥ 300 ms** | the save resolves |
| saved | « Enregistré » | `check` (`--texte-secondaire`) | after a save that showed `saving`, and after a quick save (see below) | fades after **3 s** |
| offline | « Hors ligne — nouvel essai… » | `cloud-off` (`--statut-attention`) | storage busy / unreachable, retrying | the retry succeeds (→ `saved`) or the user edits (retry at once, text unchanged) |
| conflict_resolved | « Conflit résolu » | `git-merge` (`--statut-info`) | a rebased save landed | fades after **5 s** (→ idle) |
| failed | « Non enregistré » | `triangle-alert` (`--statut-erreur`) | validation / permission / internal refusal | the next save succeeds |

- **Anti-flicker.** The 800 ms debounce wait shows nothing new (the slot keeps its previous state, normally idle or
  `saved`). `saving` is only shown once the save has been in flight 300 ms, and once shown it stays **≥ 600 ms** even if
  the save ends sooner. A save that ends before 300 ms goes straight to `saved`, so a fast save reads as « Enregistré »
  appearing, never as a flash of « Enregistrement… ». Coalesced follow-up saves keep the state `saving` (no
  saving → saved → saving blink): `saved` is shown only when nothing is dirty and nothing in flight.
- **Does `saved` fade?** Yes: 3 s, then a 150 ms fade to empty (instant under `prefers-reduced-motion`). A permanent
  « Enregistré » is noise on a form; the states that matter (`offline`, `failed`) never fade. A new edit does not bring
  it back until the next save resolves.
- `offline` and `failed` persist across edits; `failed` is not retried automatically, so its text stays until a save
  succeeds. After a `deleted` notice the status slot is empty (editor read-only, nothing will be saved).
- Not interactive: the status is plain text (no button, no tooltip, not in the tab order).

## 2. Placement

- **Compact** (time-entry description): in a one-line row directly **under the frame, right-aligned**; the row is
  always reserved (`--espace-4` high + `--espace-2` gap above) so it never moves the form. The #50 paste notice stays
  left-aligned in the same row; if both are present and the width is short, the status keeps priority and the paste
  notice wraps below. The form's own error message (`aria-describedby`) always sits left-aligned in this same row,
  status or not (the status, when there is one, on the right): moving it between rows as the status comes and fades
  would shift the form.
- **Document** (notes): in a reserved row **above the first block, right-aligned to the column edge** (not in the
  gutter), `--espace-2` above the title. It scrolls with the page (it is about the whole document, not the caret).
  The side menu and the caret never collide with it.
- **Notices** (section 3): compact: **below the status row**, full width of the field. Document: **sticky at the top of
  the scroll area, full width of the column**, so it is visible however far the user has scrolled. They push content
  down; they are rare and tied to something that happened, so a shift is acceptable (the status row is the part
  that must never shift). Focus is never moved to a notice.

## 3. The three notices

Shape (one component, three tones): `--statut-<ton>-fond` background, 1 px `--statut-<ton>` border, `--rayon-moyen`,
padding `--espace-2` / `--espace-3`, icon 16 in `--statut-<ton>` at the start, text `corps` in both variants (UI font:
notices are chrome, not content) in `--texte-principal`, actions and close at the end. One notice at a time,
priority **deleted > reloaded > rebased**; a lower one arriving while a higher one is shown is dropped (rebased is
informational only). A second `reloaded` replaces the first and « Copier ma version » then copies the newest local
version. Same family as the #50 paste notice but with a box, because it has actions.

| Notice | Tone / icon | Text | Actions | Lifetime |
| --- | --- | --- | --- | --- |
| rebased | info, `info` | « Du contenu a été ajouté ailleurs (par exemple par Claude) et a été intégré. » | `×` | auto-dismiss after **10 s** (timer paused while hovered or focused), or `×` |
| reloaded | attention, `triangle-alert` | « Ce contenu a été modifié ailleurs. La dernière version a été chargée. » | « Copier ma version », `×` | until dismissed |
| deleted | erreur, `circle-x` | « Ce contenu a été supprimé ailleurs. » | « Copier ma version », `×` | until dismissed |

- **« Copier ma version »**: small secondary button (`--rayon-petit`, border `--surface-bordure-controle`, text
  `--texte-principal`), text only, no icon. It copies the user's own version (Markdown) and does not dismiss the notice.
- **After a copy:** the button text becomes « Copié » with a `check` icon, non-interactive look, for **3 s**, then returns
  to « Copier ma version » (copying again stays possible). The notice stays; the user decides when to close it.
- **Copy failure:** the button returns to « Copier ma version » at once and a second line appears in the notice, under
  the text, with `circle-x` in `--statut-erreur` and the text « Impossible de copier. Réessayez. ». It stays until the
  next click on the button (cleared on a click, replaced by « Copié » on success). The local version stays in memory,
  so retrying is always possible.
- **Dismissal.** `×` (`aria-label` « Fermer la notice », 24 px target) is the only way to close `reloaded` / `deleted`;
  it also frees the local version (it is no longer copyable), which is why those two never auto-dismiss and why the
  button precedes the `×` in tab order. Escape does **not** dismiss (it belongs to the editor menus). Editing does not
  dismiss them either (unlike the paste notice): the user may keep working before copying. Rebased also goes away
  when a `reloaded` / `deleted` arrives.
- **Deleted: read-only editor.** Reuses the #50 read-only mode unchanged: no frame or fill, no menus, toolbar, side
  menu or placeholder, text selectable, links open, `aria-readonly`, still focusable by Tab. In the compact variant
  the field therefore looks like plain text under the label, which is why the notice sits right under it. Nothing
  says « lecture seule » in the UI beyond the notice (« supprimé ailleurs ») and the absence of a caret/frame; the
  announcement says it (section 4).
- The status slot is empty while a `deleted` notice is shown. After a `reloaded` the status is idle (the loaded version is
  stored, nothing pending).

## 4. VoiceOver

Use the hidden live regions of `announcer.ts`: the polite one, plus a second **assertive** one that this feature adds (today's
`createAnnouncer` is polite-only and owned by each editor; it gains a `politeness` option and the notices get it through
the editor's announcer, so no new global region appears). The visible status and notice elements are **not**
live regions themselves (avoids double reading). No document content is ever announced.

| Event | Announced | Politeness |
| --- | --- | --- |
| `saving`, `saved` | nothing | — |
| enter `offline` (once per outage, not per retry) | « Hors ligne. Nouvel essai en cours. » | polite |
| leave `offline` or `failed` for `saved` | « Enregistré. » (only after an outage; not after ordinary saves) | polite |
| enter `failed` | « Non enregistré. » | polite |
| `conflict_resolved` | nothing (the rebased notice says it) | — |
| rebased notice | « Du contenu a été ajouté ailleurs et a été intégré. » | polite |
| reloaded notice | « Ce contenu a été modifié ailleurs. La dernière version a été chargée. Copier ma version est disponible. » | polite |
| deleted notice | « Ce contenu a été supprimé ailleurs. L'éditeur est en lecture seule. Copier ma version est disponible. » | **assertive** (the only one: typing just stopped working) |
| copy success | « Version copiée dans le presse-papiers. » | polite |
| copy failure | « Impossible de copier la version. » | polite |
| notice dismissed | nothing; focus returns to the editor | — |

Static semantics: the notice is a `div` with `role="group"` and `aria-label` « Notification » (not `role="alert"`, so it
never interrupts by itself); buttons are native `<button>`, labelled by their visible text (the `×` by its
`aria-label`). The visible status text is plain text with an `aria-hidden` icon. `Tab` order: editor, then the notice
buttons (« Copier ma version », `×`). Focus is never taken from the editor on its own.

## 5. Colour roles (existing tokens only, no new token)

| Role | Token |
| --- | --- |
| Status text (saving, saved, conflict) / (offline, failed) | `--texte-secondaire` / `--texte-principal` |
| Status icons | saved/saving `--texte-secondaire`; offline `--statut-attention`; conflict `--statut-info`; failed `--statut-erreur` |
| Notice rebased | `--statut-info-fond`, border/icon `--statut-info` |
| Notice reloaded | `--statut-attention-fond`, border/icon `--statut-attention` |
| Notice deleted | `--statut-erreur-fond`, border/icon `--statut-erreur` |
| Notice text | `--texte-principal` |
| Copy button | border `--surface-bordure-controle`, text `--texte-principal`, hover `--marque-accent-teinte`, focus 2 px `--ring` |
| Copy failure line icon | `--statut-erreur` |
| `×` | icon `--texte-secondaire`, hover `--marque-accent-teinte` |

Light and dark use the same bindings (only the mode changes), like the #50 frames. Spacing from `--espace-*` only.

## 6. Frames for ui

Page « Autosave (#52) · hi-fi » in Harvey.figcraft, light + dark, one PNG per frame under `design/`:

1. **status-compact-{light,dark}**: the compact field (filled) with its status row, one field per state: idle, saving,
   saved, offline, conflict_resolved, failed; plus the row with the paste notice on the left and the status on the right,
   and the form-error + status case.
2. **status-document-{light,dark}**: the document column top with the status row, same six states (cropped to the first
   blocks).
3. **notice-rebased-{light,dark}**: compact and document (document shows the sticky notice at the top of the column).
4. **notice-reloaded-{light,dark}**: compact and document, three steps each: before copy, after copy (« Copié »), copy
   failure (second line, button back to « Copier ma version »).
5. **notice-deleted-{light,dark}**: compact and document, editor in read-only mode (#50 look), notice with « Copier ma
   version » (before copy; the copied / failure steps are as for reloaded, one example is enough).

Plus `design/ui-notes.md` (tokens used, spacing, any new token — none expected).

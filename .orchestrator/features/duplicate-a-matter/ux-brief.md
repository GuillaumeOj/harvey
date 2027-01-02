# UX brief: duplicate a matter (#75)

A second procedure between the same parties, or an appeal: the lawyer wants the same set-up without typing it again. Few fields,
right from the start, `↩` and it is done. French with *vouvoiement*, sober and warm, keyboard first, accessible (NFR-07).

Read first: `spec.md` (settled; tell `lead` if a decision does not work) and `api-contract.md`. Then the design of #73, which this
modal must match:

- `matters-ux.md`: §2 (« Nouveau dossier »), §3 (reference block), §4.2 (« … » menu), §15 (copy). It is not on our branch yet. Read
  it with `git show orch/matters-ui-list-detail-page-creation-par/integration:.orchestrator/features/matters-ui-list-detail-page-creation-par/design/matters-ux.md`.
- `kit-ux.md` of `shared-ui-components-data-table-quick-cr`: modal, toasts, form kit.

**Same patterns here. Describe only what differs**, and reuse the catalog keys of #73 wherever the text is the same.

## Deliverable of `ux`: `design/duplicate-ux.md`

Layout, states, behaviour, focus order, VoiceOver, and every new French string as a catalog key and its text. Keep it short. Then hand
off to `ui`.

Settle:

1. The place of « Dupliquer le dossier » in the « … » menu, and its icon.
2. The modal: order of the fields, first focus, and the line that says what is **not** copied (summary, notes, files…), short
   enough to be read.
3. « (copie) » in the title: selected text or caret, and how a 200-character title looks once cut.
4. « Copier les parties »: with the number of parties or not; what it says when the matter has none. The place kept for « Copier la
   convention d'honoraires ».
5. The reference block **without** « Modifier »: what each missing code says and where it leads, since nothing can be typed here. Check
   the wording of #73, whose hints offer to type the reference.
6. Three starts that need a word: archived source (the copy is not), archived client (field empty), deactivated practice area (field
   empty).
7. Changing the client: does the modal say that the parties stay the same?
8. Refusals, field by field, and the banner.
9. The toast, in both cases, and where the focus lands on the new page.

## Deliverable of `ui`

Frames in the shared **Harvey.figcraft** on Google Drive, on the page **Matters** that #73 creates, in a section of their own. Rules in
`docs/design-file.md`. Use the masters of #73 as instances; add none that exists. Read the file again just before saving: #73 edits it
too. Run `bun scripts/check-design-file.ts` on it after saving.

Light and dark:

- the « … » menu open on the matter page;
- the modal: filled, client changed, loading, and a server error;
- one sheet with the reference states (preview, calculating, area to choose, area without a code, client without a short code);
- archived source, archived client, deactivated practice area;
- the modal with « Copier la convention d'honoraires », captioned as later work (#97);
- 200-character title, and text at 150 %;
- the new matter's page with the toast.

Export the PNGs to `design/` and write `design/README.md`: file list, element → token or class, and a WCAG AA contrast table for
anything that #73 has not measured. Names in English, UI copy in French, fictitious data.

## Points to watch

- « dossier » is masculine; « partie », « convention », « référence » are feminine.
- Nothing may suggest that the source changes.
- No state relies on colour alone.

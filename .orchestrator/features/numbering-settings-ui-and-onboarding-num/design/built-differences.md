# Built screens against the frames (#72)

What `front` built differently from the PNGs of this folder, for the design review. Everything else was compared with
the frames in headless Chromium, and follows them. WebKit on a Mac was not used.

## Réglages › Numérotation: format, preview, save (task 862)

This list was made again during task 864, from the built screens: the one of the first report was lost. Compared in
light only: 04 to 06, 13, and the area without a code, the failed call, the failed and saved footers of 07 and 08.

| Frame | Built | Why |
| --- | --- | --- |
| 04, 05, 07, 08, 10 | The small icons (`0.875rem`) have a thinner stroke | `strokeWidth={1.5}` scales with the icon, as everywhere in the app |
| 06, 15b, 15d | A long pattern is clipped at the edge of the field, without « … » | It is a text field: the user scrolls in it with the caret |
| 14a | The bars of the skeleton have round ends | They are the bars of `SkeletonRow`, as the README asks |

## « Prochain numéro » and the unsaved-changes question (task 864)

Compared in light and dark: 10, 11, 12a, 12b, 14a. 15b and the minimum width were checked too.

| Frame | Built | Why |
| --- | --- | --- |
| 11, 12a, 12b | Less space between the text and the buttons: 16, about 40 in the frames | The spacing of the kit's `ConfirmDialog`, shared by every confirmation |
| 10, « Just applied » | The field has the focus ring | The focus goes to the field after « Appliquer » (`numbering-ux.md` §5) |
| 10, not drawn | The preview of a typed number failed: the error line, and « Réessayer » at its right | §5 asks for « Réessayer ». When the preview above is the one that failed, only that one has the button |
| 11, not drawn | With `{CLIENT}`, « Aperçu avec le code client d’exemple DUPONT. » under the reference | §5 |
| 11, not drawn | « Appliquer » is disabled if maintenance begins under the dialog | §8. `ConfirmDialog` has a new `confirmDisabled` |
| 12a, not drawn | If maintenance begins under the dialog, it becomes 12b | « Enregistrer » would be refused |

## Onboarding step « Numérotation des dossiers » (task 866)

Compared in light and dark: 16a, 16c, 16d, 17b, 18a, 18b, 19a, 19b, and the minimum window with a custom format. The
focus ring of a row was looked at too. 19a was built over an empty dashboard.

| Frame | Built | Why |
| --- | --- | --- |
| 17a, 17b | The padding of the rows and the gaps do not grow with the text | The spacing of the app is in px: only the type scales |
| 16d | The sentence of the message slot depends on the error | The container's `errorSlot`, shared by every step |

## Follow-ups

From the design review ([`review.md`](review.md)), left for after this feature (task 873):

- m4: a disabled « Appliquer » still takes the hover fill and the accent text (`SECONDARY_BUTTON`, shared by the kit).
- m6: with no single number, the spinbutton of « Chiffres du numéro » is read as 0. Check with VoiceOver, then give it
  `aria-valuetext`.
- m7: at 640 × 460 and 200 %, the leave dialog shows its title and buttons, and the sentence is reached by scrolling
  (`ConfirmDialog`).

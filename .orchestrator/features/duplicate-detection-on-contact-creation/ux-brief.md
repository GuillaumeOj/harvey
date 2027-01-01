# UX brief: duplicate warning (#60)

For `front`, who draws the frames and then builds them. The user validates the frames before any UI code.

## The moment

The lawyer is on the phone and types a new contact. If the person is already in Harvey, they should see it before pressing
`↩`, and it should cost nothing if they do not care. It informs; it is not an error, so it uses the attention tint, not the
error one.

## Frames

In the shared `Harvey.figcraft`, by the rules of `docs/design-file.md` (its #58 version lists the People and Companies
pages). Light and dark for each, with the `Harvey · Couleurs` and `Harvey · Dimensions` variables and the existing masters.

| Page | Frames |
| --- | --- |
| Components | master `Form / Duplicate warning`, with its variants |
| People | « Nouvelle personne »: checking; one candidate; three candidates, one archived |
| Companies | « Nouvelle société »: one candidate by SIREN with another name; several candidates |
| UI kit | the panel alone: with « Utiliser ce contact »; five candidates; a long name; two criteria; text at 150 % |

« No duplicate » is the modal as it is today: no frame. The client and prospect modals belong to #59: only the panel's
variant is drawn here. Start from the #58 frames of the two modals.

Export the PNGs and a `README.md` (element → token or class) to this feature's `design/`. Read the file again just before
saving, save at once, then run `bun scripts/check-design-file.ts`.

## Panel

- **Place**: under the last field, inside the scrolling body, above the footer. It pushes nothing the user is typing in.
- **In view**: when the panel first appears and part of it is below the visible area, the body scrolls just enough to show it,
  or its title and first row when it is too tall. The field being typed in stays visible and focus does not move. A later
  change of the candidates does not scroll. No animation with « Réduire les animations ».
- **Title**: « Un contact semblable existe déjà » / « {count} contacts semblables existent déjà ».
- **Row**: icon of the kind, name, criteria (« Même courriel », « Même téléphone », « Même SIREN »), « Archivée » badge as in #58,
  then the actions. A long name wraps; the actions stay reachable.
- **Actions**: « Ouvrir la fiche »; « Utiliser ce contact » when the caller offers it, and then it is the first of the two.
- **« Créer quand même »** is the modal's submit button, whose label changes while the panel shows candidates.
- **Checking**: « Recherche de doublons… » in the empty space under the last field, so nothing moves, and only if the
  answer takes more than about 200 ms.

## Accessibility

- A polite live region announces the title when candidates appear or their number changes. Checking is not announced.
- Focus never moves by itself. The panel's buttons come after the last field in the tab order, before « Annuler ».
- Each button's accessible name includes the contact's name. A criterion is text, never colour alone.
- `↩` in a field still creates; `↩` on a panel button runs that button.
- Contrast WCAG 2.2 AA in both themes; French copy with *vouvoiement*, in the catalog.

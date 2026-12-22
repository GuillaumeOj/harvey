# Design brief: external link and refusal toast (#48)

For `ui`. This is small: one component and one message. There is no new screen.

## Frames (light and dark)

1. **`ExternalLink`** inside a line of body text and alone in a detail field (for instance « Site web » of a company):
   default, hover, focus-visible, pressed. An `https` link opens the browser: decide whether it carries a small trailing
   Lucide `external-link` icon. `mailto` and `tel` links read as an address and a number: no icon by default.
   A long URL on one line truncates.
2. **Error toast** when a link is refused, and when macOS could not open it. Use the existing toast component as it is.

## Copy (French, vouvoiement; adjust if needed)

- Refused (`link.scheme_not_allowed`): « Ce lien ne peut pas être ouvert. » / « Harvey ouvre les liens https, les adresses
  e-mail, les numéros de téléphone et les liens vers vos fiches. »
- Malformed (`link.invalid`): « Ce lien n’est pas valide. »
- Not opened (`internal`): « Ce lien n’a pas pu être ouvert. »
- Screen-reader suffix of an `https` link: « (ouvre le navigateur) »

The URL never appears in a toast.

## Constraints

- Draw in the shared `Harvey.figcraft` on Google Drive, never in a `.figcraft` file in the repo. New masters go on the
  **Components** page, frames on a page named `Links`. Page and layer names are in English. Re-read the file right before
  you save: other teams edit it too.
- Tokens only (`Harvey · Couleurs`, `Harvey · Dimensions`), the brand's type utilities, Lucide icons as instances. Match the
  link style the editor (#50) already uses.
- Never rely on colour alone: the link is underlined or has another visible sign. WCAG AA contrast table, light and dark.
- Export PNGs to `design/` with a short `design/README.md`: element → token or class, and the final copy.

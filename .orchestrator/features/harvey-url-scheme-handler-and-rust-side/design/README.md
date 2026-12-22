# ExternalLink and link error toast (#48)

Brief: [`../ux-brief.md`](../ux-brief.md). Design file: the shared **Harvey.figcraft** on Google Drive, page **Links**.
Masters `Link / External` and `Toast / Error` are on the **Components** page, section **Links (#48)**. The toast is the
existing #41 toast, copied without a change. Icons are Lucide 1.82.0 instances. PNGs are 2×, each in light and dark.

| File stem | Shows |
| --- | --- |
| `link-01-external-link-states` | Default, hover, focus-visible, pressed × `https` in body text, `https` alone, `mailto`, `tel` |
| `link-02-external-link-in-context` | Detail fields with a truncated URL; a link that wraps inside a paragraph |
| `link-03-error-toast` | Refused, malformed, not opened |

## Decisions

- **`https` links carry a trailing `external-link` icon**, in body text and alone: it is the visible form of the
  screen-reader suffix. `mailto`, `tel` and `harvey` links have no icon.
- **Always underlined**, as in the editor (`theme.css`, `.harvey-editor a`), so colour is never the only sign. Links inside
  the editor keep their own style and get no icon.
- **Hover thickens the underline** and keeps the colour. **Pressed** also changes the colour.
- There is no visited or disabled state.

## Element → token or class

| Element | Token | Class |
| --- | --- | --- |
| Link text | inherits the type style around it (`corps` in the frames); `--marque-primaire` | `text-marque-primaire underline` |
| Hover | underline 2 px | `hover:decoration-2` |
| Pressed | `--marque-primaire-teinte-texte`, underline 2 px | `active:text-marque-primaire-teinte-texte active:decoration-2` |
| Focus-visible | 2 px `--ring`, offset 2, `--rayon-petit` | `rounded-(--rayon-petit)` + `FOCUS_RING` |
| Icon (`https`) | 14 px at 100 %, colour of the text, `aria-hidden` | `size-[0.875rem] shrink-0` |
| Gap text to icon | `--espace-1` | `gap-1` when truncated, `ms-1` in body text |
| Toast | unchanged | `toast.error("title\ndetail")` |

## Layout

- **In body text**: the link is `inline` and wraps with the sentence. The icon is `inline`, aligned to the middle of the text,
  and must not start a line on its own: put the last few characters of the text (not the whole last word) and the icon in one
  `whitespace-nowrap` span. When the text is a bare URL, the last word is the whole URL: it must still be able to wrap, so the
  link also has `wrap-anywhere`. The underline runs under the text, not under the icon.
- **Alone, on one line** (detail field): `inline-flex max-w-full items-center gap-1`, the text in a `min-w-0 truncate` span.
  The end of the text is cut, never the icon. Put `underline` on that span: an underline set on the flex parent is not
  reliable there. Use `group` on the link for the hover and pressed thickness.
- A truncated link has the full URL as its `title`. The accessible name is always the full text.
- In the frames the « … » is not underlined and a wrapped line's trailing space is. Both come from the drawing tool: leave
  them to the browser.
- The focus ring sits 4 px out, so in a sentence it comes very close to the neighbouring words. This is the app's ring,
  kept as it is.

## Copy (final)

| Case | First line | Second line |
| --- | --- | --- |
| `link.scheme_not_allowed` | Ce lien ne peut pas être ouvert. | Harvey ouvre les liens https, les adresses e-mail, les numéros de téléphone et les liens vers vos fiches. |
| `link.invalid` | Ce lien n’est pas valide. | – |
| `internal` | Ce lien n’a pas pu être ouvert. | – |

Screen-reader suffix of an `https` link, in an `sr-only` span after the text: « (ouvre le navigateur) », with a space before
it. The apostrophes are typographic (’). The URL never appears in a toast.

## Contrast (WCAG 2.2 AA)

| Pair | Foreground / background | Need | Light | Dark | |
| --- | --- | --- | --- | --- | --- |
| Link, underline, icon on a card | `--marque-primaire` / `--surface-surface` | 4.5 | 10.20 | 7.40 | pass |
| Same, on the page | `--marque-primaire` / `--surface-fond` | 4.5 | 9.13 | 8.06 | pass |
| Pressed, on a card | `--marque-primaire-teinte-texte` / `--surface-surface` | 4.5 | 13.09 | 10.62 | pass |
| Pressed, on the page | `--marque-primaire-teinte-texte` / `--surface-fond` | 4.5 | 11.72 | 11.56 | pass |
| Focus ring on a card | `--ring` / `--surface-surface` | 3 | 5.89 | 7.71 | pass |
| Focus ring on the page | `--ring` / `--surface-fond` | 3 | 5.27 | 8.39 | pass |
| Body text, toast first line | `--texte-principal` / `--surface-surface` | 4.5 | 16.68 | 13.56 | pass |
| Toast second line, close icon, field label | `--texte-secondaire` / `--surface-surface` | 4.5 | 6.64 | 6.50 | pass |
| Toast error icon | `--statut-erreur` / `--surface-surface` | 3 | 6.25 | 7.35 | pass |

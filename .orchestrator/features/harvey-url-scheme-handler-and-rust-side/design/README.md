# ExternalLink and link error toast (#48)

Brief: [`../ux-brief.md`](../ux-brief.md). Design file: the shared **Harvey.figcraft** on Google Drive, page **Links**.
Masters `Link / External` and `Toast / Error` are on the **Components** page, section **Links (#48)**. The toast is the
existing #41 toast, copied without a change. Icons are Lucide 1.82.0 instances. PNGs are 2×, each in light and dark.
Two drawing-tool artefacts to ignore: the « … » is not underlined, and a wrapped line's trailing space is.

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
- **Hover** changes the thickness of the underline, not the colour. **Pressed** changes both.
- There is no visited or disabled state.

## Element → token or class

One structure for both layouts: the link holds the label span, then the icon (`https` only), then the `sr-only` suffix.

| Element | Token | Class |
| --- | --- | --- |
| Link | inherits the type style around it (`corps` in the frames); `--marque-primaire` | `group text-marque-primaire` |
| Link, pressed | `--marque-primaire-teinte-texte` | `active:text-marque-primaire-teinte-texte` |
| Link, focus-visible | 2 px `--ring`, offset 2, `--rayon-petit` | `rounded-(--rayon-petit)` + `FOCUS_RING` |
| Label span | underline, 2 px on hover and pressed | `underline group-hover:decoration-2 group-active:decoration-2` |
| Icon (`https`) | 14 px at 100 %, colour of the text, `--espace-1` before it, `aria-hidden` | `ms-1 size-[0.875rem] shrink-0` |
| Toast | unchanged | `toast.error(…)`, with `\ndetail` only for `link.scheme_not_allowed` |

`size-[0.875rem] shrink-0` is already written in several files: an exported `ICON_14` next to `ICON` in
`lib/controlClasses.ts` would be the place for it.

## Layout

- **In body text**: the link is `inline` with `wrap-anywhere`, so it wraps with the sentence and a bare URL can break. The icon
  is `inline`, aligned to the middle of the text, and must not start a line on its own. Suggested: leave the label whole and
  follow it with a `whitespace-nowrap` span that holds a word joiner (U+2060) and the icon. Not tested: check it in the app
  with a long bare URL, where `wrap-anywhere` may still break before the icon.
- **Alone, on one line** (detail field): add `inline-flex max-w-full items-center` to the link and `min-w-0 truncate` to the
  label span. The end of the text is cut, never the icon. The link has the full URL as its `title`.
- The accessible name is the full, uncut text, plus the suffix below for `https`.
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

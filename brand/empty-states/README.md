# Empty-state illustrations

Nine line illustrations for `EmptyState` (#41, spec decision 13). The source is the « Components » section of the
« UI kit (#41) » page in `Harvey.figcraft`, where each one is a component named `Illustration / <name>`. The SVGs here
are what the app uses.

| File | Shown on |
| --- | --- |
| `clients.svg` | Clients (a person and a building) |
| `prospects.svg` | Prospects (a person with a « + » badge) |
| `personnes.svg` | Personnes (a contact card) |
| `societes.svg` | Sociétés (two buildings) |
| `dossiers.svg` | Dossiers (a folder) |
| `temps.svg` | Temps (a stopwatch) |
| `facturation.svg` | Facturation (an invoice with a torn edge) |
| `agenda.svg` | Agenda (a calendar, one day ticked) |
| `recherche.svg` | Search with no result (a magnifier with a cross); also the page-level « Aucun résultat » with filters |

## Format

- `viewBox="0 0 128 128"`, drawn at 128 × 128 (`--kit-illustration`, 8 rem).
- `stroke-width="2"`, round caps and joins, strokes only (`fill="none"`), black strokes, transparent background.
  The ratio is 2 / 128, the same as #40's Lucide placeholder icons (1.5 px at 96 px), so both read with the same weight.
- Only `<path>` elements: no ids, classes, `<style>`, text, fonts or raster images.
- Each file is decorative: the root carries `aria-hidden="true"`.

## Use: a CSS mask

The black strokes are only the mask's shape. The colour comes from a token, so the drawing follows light and dark mode.
The files stay same-origin, which fits the CSP, and no SVG loader is needed.

```css
.empty-illustration {
  width: var(--kit-illustration);
  height: var(--kit-illustration);
  background-color: var(--texte-secondaire); /* text-muted-foreground */
  mask: var(--illustration) center / contain no-repeat;
}
```

```tsx
import clients from "../../../brand/empty-states/clients.svg?url"; // vite: ../brand is in server.fs.allow

<div aria-hidden="true" className="empty-illustration" style={{ "--illustration": `url(${clients})` }} />
```

Because the mask scales with the box, the stroke scales too: at 200 % text size the 16 rem box draws 4 px lines. That
is intended, so the drawing keeps its proportions with the text.

## Changing one

1. Edit the component in figcraft. Keep the box at 128, the stroke at 2 and everything inside 12–116.
2. Replace the matching `<path d>` values here. Keep the root attributes as they are, and do not add ids or styles.
3. Check it as a mask in both themes (`kit-60-empty-states-{light,dark}.png` shows all nine).

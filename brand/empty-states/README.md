# Empty-state illustrations

These are the nine line illustrations for `EmptyState` (#41, spec decision 13). This README is the one place that
gives their format. In `Harvey.figcraft` they are the components `Illustration / <name>` in the « Tables, badges and illustrations » section
of the shared « Components » page, with the same path data as the files here.

| File | Shown on |
| --- | --- |
| `clients.svg` | Clients (a person and a building) |
| `prospects.svg` | Prospects (a person with a « + » badge) |
| `personnes.svg` | Personnes (a contact card) |
| `societes.svg` | Sociétés (two buildings) |
| `dossiers.svg` | Dossiers (a folder) |
| `temps.svg` | Temps (a stopwatch) |
| `facturation.svg` | Facturation (an invoice with a torn edge) |
| `agenda.svg` | Agenda (a calendar with one day ticked) |
| `recherche.svg` | A search with no result (a magnifier with a cross); also the page-level « Aucun résultat » with filters |

## Format

- **Size:** `viewBox="0 0 128 128"` and no `width` or `height`, so the box sets the size. Content stays inside 12–116.
- **Stroke:** `stroke-width="2"`, round caps and joins, `fill="none"`, black, on a transparent background.
- **Line weight:** 2 / 128 is the weight of #40's Lucide placeholder icons (1.5 at 96 px).
- **Markup:** one `<path>` per file. No ids, classes, `<style>`, text, fonts or raster images.

## Use

The mask lives inside `EmptyState`. Callers only pass `illustration="<file name without .svg>"`. The component draws a
decorative box and shows the file through it as a mask:

```tsx
<span aria-hidden="true"
  className="size-(--kit-illustration) bg-muted-foreground mask-(--illustration) mask-center mask-contain mask-no-repeat"
  style={{ "--illustration": `url("${src}")` } as CSSProperties} />
```

- **Colour:** the colour comes from `bg-muted-foreground`, so the drawing follows light and dark mode. The black
  strokes only shape the mask.
- **Loading:** the files are same-origin, which fits the CSP. Imported with `?url` (Vite already allows `../brand`),
  each one stays under the 4 KB inline limit, so a production build turns it into a data URI with no extra request.
- **Scaling:** the box is 8 rem, so at 200 % text size the stroke doubles too and the drawing keeps its proportions
  with the text.

## Changing one

1. Edit the component in figcraft, keeping the rules under Format.
2. Paste its path data into the file's single `<path d>`.
3. Check it in both themes: `kit-60-empty-states-{light,dark}.png` in the #41 design folder shows all nine.

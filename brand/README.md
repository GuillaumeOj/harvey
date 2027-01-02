# Harvey brand

Direction: **Bordeaux & Pierre** — oxblood primary, muted sage accent, limestone neutrals; Inter (UI), Newsreader (long notes), JetBrains Mono (references, amounts).

The full style guide (voice, colour, type, icons, components, tokens) lives on the **Brand guide** page of the project's figcraft file, where colours are variables (`Harvey · Couleurs`, modes Clair / Sombre) and sizes are `Harvey · Dimensions`. Logo and app icon are not defined yet (dedicated work, spec §8.2).

How the figcraft file is organised, and where new screens and components go: [docs/design-file.md](../docs/design-file.md).

## Files

| File | What |
| --- | --- |
| `tokens.json` | Single source of truth for code: colours (light/dark), list palette, fonts, text styles, radii, spacing, shadow, motion, shadcn/ui mapping. |
| `build-tokens.ts` | Validates `tokens.json` and generates the files below. |
| `generated/tokens.css` | CSS variables + shadcn/ui aliases. Light on `:root`; dark via `prefers-color-scheme` or `[data-theme="dark"]`. Also carries the text styles as `--texte-<style>-*` variables. |
| `generated/HarveyTokens.swift` | SwiftUI constants for the widget; colours resolve to light/dark from the current appearance. |
| `glyphs/matter.svg` | Custom icon for a matter (SPEC §8.1): Lucide's `folder` with a pair of scales, drawn on the Lucide grid (24, stroke 2, round caps). `folder-open` stays for folders on disk. |
| `empty-states/*.svg` | Empty-state illustrations; see `empty-states/README.md`. |

## Changing a token

1. Change the variable in figcraft (so the guide stays accurate).
2. Change the same value in `tokens.json`.
3. Run `bun brand/build-tokens.ts` and commit the generated files.

`bun brand/build-tokens.ts --check` exits non-zero when `generated/` is out of date (for CI).

Every text/background pair in `tokens.json` passes WCAG 2.1 AA (≥ 4.5:1) in both themes; keep it that way when changing values.

Borders and fills that carry meaning have their own tokens:

- `surface/bordure` is decorative (cards, popovers, menus, tables): 1.5:1 / 1.3:1, which WCAG 1.4.11 allows there.
- `surface/bordure-controle` marks a control (text fields, checkboxes, swatches). It is ≥ 3:1 on `surface`, `fond` and `barre-laterale` in both themes. shadcn's `--input` points at it, so `border-input` is the control border. shadcn also fills with `--input` (`dark:bg-input/30`): the Harvey wrappers fill with `surface/bordure` instead (`dark:bg-surface-bordure/30`).
- `marque/primaire-teinte` fills hover and active rows (shadcn `--accent`, `--sidebar-accent`). Every text token passes 4.5:1 on it, `texte/secondaire` included. It is too faint for a text selection (1.40:1 / 1.13:1 on `surface`).
- `marque/selection` is the text selection fill: ≥ 1.5:1 on `surface`. Text on it is `primaire-teinte-texte` or `principal`, and links stay `primaire`. `texte/secondaire` falls below 4.5:1 on it, so selected text takes `primaire-teinte-texte`. No single colour can be both ≥ 1.5:1 on the surface and keep `texte/secondaire` at 4.5:1, which is why the selection and the row tint are two tokens.

Fonts are SIL OFL 1.1 and must be bundled with the app (Inter, Newsreader, JetBrains Mono).

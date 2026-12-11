# ADR-006 evidence: theming review of the BlockNote shadcn variant

Review by `ui` of the spike screen (#29), made **from the code only** (`ui/spike/spike.css`, `ui/spike/app/*`,
`ui/spike/editor/blocks/callout.tsx`, `ui/spike/editor/inline/*`, `ui/spike/editor/menus.tsx`) against
`ui/src/styles/globals.css`, `brand/tokens.json` and the token rules in `ui/README.md`. Nothing was rendered: the
reviewer's sandbox has no window. Contrast ratios are computed from the token hex values (WCAG 2.x), light and dark.

Tags: « spike » is a point about the spike screen (fix only if it hides the fit of the editor); « #50 » is input for
the production editor.

## Verdict

The mapping is token-only and mostly right: colours, radii, status colours and chips all come from Harvey tokens, and
every checked pair passes contrast in both themes. Three things stop it from reading as Harvey yet: menus and toolbars
probably inherit the reading serif, the selection colour is not set, and shadcn's type scale is shimmed globally.

## Token mapping (editor body, menus, radii, focus, selection, light and dark)

- « spike » `--bn-font-family` is set to `--texte-note-corps-police` (Newsreader) on `.bn-root`. Everything inside
  `.bn-root` that does not set its own family inherits it: slash and mention menus, formatting toolbar, side menu,
  tooltips. The brief asks for menus and toolbars in the UI styles (Inter). Set `--bn-font-family` to `--font-ui` and
  keep the serif on `.bn-editor` only, which `@apply note-corps` already does. To check in a window: whether the
  shadcn popovers are rendered inside `.bn-root` (then they are serif today) or portalled to `body` (then they take
  `corps`).
- « #50 » Selection colour is not mapped. `tokens.json` describes `marque.primaire` as « selection », yet nothing sets
  `::selection` or ProseMirror's selected-node style, so a text selection takes the macOS accent colour of the user's
  machine. Set `::selection` on the editor from `--marque-primaire-teinte` / `--marque-primaire-teinte-texte`.
- « #50 » `--bn-colors-selected-*` is `primary` / `primary-foreground`: a selected menu entry becomes a solid bordeaux
  bar. The token note for `primaire-teinte` is « Selected sidebar item, hover », so selected and hovered entries
  should both use `accent`. Decide with UX; the solid form is the stronger of the two for a long slash menu.
- « #50 » `--bn-colors-shadow` is `--surface-bordure`, a solid border colour used where BlockNote expects a shadow
  colour. Menus and toolbars should use the brand floating shadow (`--ombre-flottant`) through BlockNote's shadow
  variables (names to confirm in `@blocknote/core` theme CSS).
- « #50 » Radii: `--bn-border-radius-*` correctly point at `--rayon-petit|moyen|grand` (6, 10, 16). The shadcn
  components themselves use `rounded-sm|md|lg|xl`, which `globals.css` derives from `--radius` as 6, 8, 10 and 14:
  only 6 and 10 are brand radii, so a button (`md`) in a menu is 8 px inside a 10 px menu. Map the four shadcn steps
  to the three brand radii in `globals.css`, or avoid `rounded-md` and `rounded-xl` in the components #50 vendors.
- « #50 » Focus ring: `--ring` is `marque.accent` (sage), 5.9:1 on the light surface and 7.7:1 on the dark one, so
  the colour is right. But `.bn-editor:focus-visible` matches on every click into a contenteditable, so the whole
  document gets a ring offset by `--espace-1` whenever it is clicked. Decide with UX: caret only on the editor, ring
  on toolbars, menu entries, chips and buttons. The width is the keyword `medium`, not a token: ask for a ring-width
  token if the brand wants a fixed value.
- « spike » The date chip (`<button>`) has no `:focus-visible` rule: it falls back to `* { outline-ring/50 }` from
  `globals.css`, a half-transparent ring, while the callout icon uses the full `--ring`. #50 should use one rule for all interactive elements inside the note.
- « #50 » Light and dark: the `:root .bn-root[data-color-scheme]` selector wins over BlockNote's own dark rule, so the
  `--bn-*` values follow the tokens whichever way the theme is chosen, and `theme={theme}` is resolved from the same
  preference as `data-theme`, so BlockNote's non-variable dark styles agree. Keep both in sync in production (a
  forced theme differing from the OS is the case to test).
- « #50 » Code blocks use Shiki's `github-light` / `github-dark` themes: hex colours that are not Harvey's. Use a
  Shiki `css-variables` theme fed from the tokens (`--statut-*`, `--liste-*`) when #50 lazy-loads
  `@blocknote/code-block`. Inline `code` and code blocks use the `mono` style, which is right.

## Editor body and headings

- « #50 » The body is `note-corps` (Newsreader 18/27, weight 400). `spike.css` follows it with `max-width: none`,
  dropping the style's 680 reading measure. Fine for a test bench; production should keep the measure and centre the
  column.
- « #50 » Heading scale is inverted at level 3: H1 `titre-page` (Inter 28), H2 `note-titre` (Newsreader 26), H3
  `titre-carte` (Inter 15). H3 is smaller than the 18 px body and in a different family, and H1 and H2 are almost
  the same size in two families. The brand has no section styles for the inside of a note. Ask for note heading
  tokens (for example H1 = `note-titre`, a serif H2 and H3 between 18 and 26) rather than borrowing UI styles. The
  schema offers only levels 1 to 3, so nothing falls back to BlockNote's own sizes.
- « #50 » Bold in the note: Newsreader is loaded at 400 and 500 only (`@fontsource/newsreader`), so `<strong>` in the
  body is 500 against 400, or a synthesised bold. The `--font-weight-bold` shim only touches Tailwind classes, not
  marks. Needs a brand decision: load Newsreader 600 and add a token, or accept 500 as the bold of the note.
- « spike » `DiagnosticPanel.tsx` uses `legende` (uppercase, 0.06 em, weight 600) for table labels and for whole
  sentences (« Collez quelque chose dans l'éditeur (⌘V). »): they read as shouting. Use `corps` with
  `text-muted-foreground` for sentences. Cosmetic: does not hide the editor.

## shadcn type scale (`@theme` in `spike.css`)

Acceptable for the spike, not for #50. #50 should override the BlockNote components with the app's own vendored
`src/components/ui/*` (BlockNote's `shadCNComponents` prop), which `ui/README.md` already requires to be free of default
Tailwind type classes.

- « spike » The shim is accurate for what the spike needs: `text-xs` is the `legende` size, `text-sm` the `corps` size
  (13/18) and the three font weights are the one `corps-fort` weight. It only restores size, line height and weight;
  case and letter spacing of `legende` are not carried, which is the safer reading.
- « #50 » The mapping is by size, not by intent: `text-lg` becomes 15 px (`titre-carte`) while `text-base` becomes
  18 px (`note-corps`), so `text-lg` is smaller than `text-base`, and any `text-base` in a menu renders at the note
  size in the UI font. Any responsive pair such as `text-sm md:text-base` would be wrong.
- « #50 » `@theme` is global, not scoped to the editor. Copied into `globals.css` it would revive `text-sm`,
  `font-bold` and the others for the whole app, which removes the guard that the README describes (only the brand
  text styles exist). Keep the shim out of `globals.css`; override the components instead.
- « #50 » The `@source` line that scans `@blocknote/shadcn/dist` for class names is needed as long as the shadcn variant
  is used; with component overrides it stays only for the classes of the components not overridden.

## Literals in `ui/spike`

- « spike » No hex colour, no `px` or `rem` size and no font weight in `ui/spike` (CSS, TSX, HTML; tests, fixtures and
  `perf/` excluded). Borders and outlines use the `thin` and `medium` keywords.
- « spike » One exception class: lucide icons in `menus.tsx` pass `size={18}` (four places), which is 18 px. Use a
  class on the brand step (`className="size-4"` is `--espace-4`) so the icon follows the spacing token.
- « spike » Tailwind spacing steps outside the brand six are used in `DiagnosticPanel.tsx` (`w-96`, `h-24`, `h-40`,
  `h-96`): they are multiples of 0.25 rem, which `globals.css` allows. No finding.
- « #50 » Not in `ui/spike` but in the path of the editor: `globals.css` derives `--radius-sm|md|xl` with `calc(... 4px)`
  and `2px` literals (see radii above).

## Callouts, mention and date chips

- « spike » Callout variants are on the right tokens: info `statut-info`, warning `statut-attention`, success
  `statut-succes`, error `statut-erreur`, each with its `-fond`. Contrast: text on the fond 12.0 to 14.2:1; the
  coloured bar and icon on the fond 4.7 to 5.6:1 (light) and 6.7 to 7.4:1 (dark), above the 3:1 needed for graphics.
  The variant is not conveyed by colour only (four different icons, and `aria-label` names it), as the `erreur` token
  note requires.
- « #50 » The 4 px bar uses `--espace-1`, a spacing token as a stroke width. Harmless; if the brand wants a border-width
  token, the callout is the first user.
- « spike » Mention chips: person on `marque-primaire-teinte` / `-texte` (9.4:1 in both themes), company on
  `liste-indigo`, matter on `liste-sauge` (4.9 to 7.2:1). Date chip on `marque-accent-teinte` with `texte-principal`
  (13.7:1 light, 11.3:1 dark). All tokens, no literal.
- « #50 » The person chip uses the same tint as `accent` (hover and selected entries), so a mention and a highlighted
  menu entry look alike. The company and matter colours are an invention of the spike: `liste-*` are the colours users
  pick for reference-list values (FR-11), so they can collide with a list value shown next to the chip. #51 should
  decide the colour of each entity, or use one neutral chip style (`separateur`) with an icon.
- « #50 » The chips are `corps-fort` (Inter 500) inside Newsreader text with `font-size: inherit`. Keep the sans chip
  (it reads as an object, not text), but check the baseline against the serif in a window.
- « #50 » The date editor is a native `<input type="date">`: its font and calendar popover follow the macOS appearance,
  not `data-theme`, so a forced light theme on a dark OS opens a dark calendar. Use the shadcn calendar in #51.

## Editor colour palette

- « spike » The editor colours map to eight of the ten `liste-*` pairs (olive and pin unused), all with fg on bg of
  4.8:1 or more in both themes and 5.3:1 or more as text on the surface.
- « #50 » BlockNote has a pink; there is no pink token, so `pink` reuses `prune` and the colour menu shows two identical
  swatches. Remove pink from the editor's allowed colours rather than duplicating one. Also decide with UX whether
  note colours should reuse the list palette at all: it is the palette users already pick for list values.

- « spike » `@source "../node_modules/@blocknote/shadcn/dist"` assumes the package is in `ui/node_modules`. In this
  Bun workspace it may be hoisted to the root `node_modules`; then Tailwind generates none of the shadcn classes and
  the menus look unstyled. Check after `bun install` before judging any look of the menus.

## Not verifiable without a window

To check once someone runs `bun run --cwd ui dev` (`/spike/editor.html`): where the menus and toolbars are mounted and
their effective font, the visual weight of the focus ring on the editor, the macOS selection colour, drop-cursor and
selected-block colours (BlockNote hard-codes some of them), and the 680 measure once restored.

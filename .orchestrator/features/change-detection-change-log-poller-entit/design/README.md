# Startup screens: frames and tokens (#36)

Frames for the two screens in `startup-states.md`. Behaviour, timings, copy and accessibility are in that file;
this one says how the screens look and which existing token or class each element uses. No new token is needed.

## Files

| File | What |
|------|------|
| `startup-loading-light.png`, `startup-loading-dark.png` | Loading, after 300 ms (960 × 640 window, @2x) |
| `startup-error-schema-mismatch-light.png`, `startup-error-schema-mismatch-dark.png` | Blocking error, `schema_mismatch`, focus on « Quitter » (960 × 640, @2x) |
| `startup-error-variants-light.png` | The other kinds (`migration_failed`, `maintenance`, `storage`, `internal` and the fallback): same layout, only the title and body change. The grey « KIND : … » label at the top left of each card is an annotation, not part of the screen |
| `startup-states.figcraft` | Source file (figcraft). Fonts: Inter 400/500/600 |

The frames are 960 px wide; the layout is centred and has no fixed width outside the 480 px column, so it is the
same at any width of 800 px or more. Dark uses the same classes: only the token values change.

## Both screens

| Element | Class / token |
|---------|---------------|
| Window | `min-h-screen w-full bg-background` (`--surface-fond`: #F5F2EC / #1A1614). Same colour as the first paint, so the 0–300 ms state and the switch to a screen show no flash |
| Layout | `flex flex-col items-center justify-center`; no app chrome, no sidebar |

## Loading

| Element | Class / token | Notes |
|---------|---------------|-------|
| Container | `role="status" aria-live="polite"`, `flex flex-col items-center gap-3` | `gap-3` = `--espace-3` (12 px) between indicator and line |
| Appearance | `transition-opacity` from `opacity-0` to `opacity-100` | Duration and curve come from `--duree` (150 ms) / `--courbe` (ease-out) through Tailwind's default transition. Reduced motion: `--duree` is 0 ms and the global rule removes it |
| Indicator | inline SVG, `size-5` (20 px), `aria-hidden="true"`, `animate-spin` | One turn per second, linear. With reduced motion the global rule stops it: a still ring with its arc |
| Indicator track | `<circle cx="10" cy="10" r="9" fill="none" stroke-width="2" class="stroke-border">` | `--border` → `--surface-bordure` (#D8D1C4 / #362F2B) |
| Indicator arc | `<path d="M10 1 A9 9 0 0 1 19 10" fill="none" stroke-width="2" stroke-linecap="round" class="stroke-primary">` | `--primary` → `--marque-primaire` (Bordeaux: #7A1F2B / #E39AA3). A quarter turn |
| « Ouverture de Harvey… » | `corps text-muted-foreground` | 13/18 Inter 400; `--muted-foreground` → `--texte-secondaire` (#645B53 / #ABA197). Single `…` character |

## Blocking error

| Element | Class / token | Notes |
|---------|---------------|-------|
| Column | `role="alert"`, `flex w-full max-w-120 flex-col items-center gap-8 text-center` | `max-w-120` = 480 px (Tailwind's 0.25 rem step; it is a layout width, not a brand token). `gap-8` = `--espace-8` (32 px) between the text block and the button |
| Text block | `flex flex-col gap-3` | `gap-3` = `--espace-3` (12 px) between title and body |
| Title | `<h1 class="titre-page text-foreground">` | 28/34 Inter 600, −0.01em; `--foreground` → `--texte-principal` (#221D1A / #EEE8E1) |
| Body | `<p class="corps text-muted-foreground">` | 13/18 Inter 400; `--texte-secondaire` (#645B53 / #ABA197). Wraps inside 480 px, centred |
| « Quitter » | `<Button>` from `@/components/ui/button`, `variant="default" size="default"` | `bg-primary text-primary-foreground` (#7A1F2B on #FFFFFF / #E39AA3 on #2A0C11), `corps-fort` (13/18, 500), `h-9` (36 px), `px-4` (16 px), `rounded-md` (8 px) |
| Focus ring | add `focus-visible:ring-ring` to the button's `className` | The default variant draws `ring-ring/50` (3 px): at 50 % the sage ring is about 2:1 on the light background, below the 3:1 the spec asks. Full `--ring` (`--marque-accent`: #4F6B55 / #9DB8A2) is about 5:1 in light and 8:1 in dark. Keep the 3 px width and no offset, as in the frames |
| Icon | none | No warning sign and no Harvey mark: the app icon's colours are gradients outside the tokens, and the screen reads calmer with text only |

The frames show the button focused, as it is on mount (focus moves there and stays). Check that WebKit shows
`:focus-visible` for that programmatic focus before any key press. If it does not, the ring must still show, so add
`focus:ring-[3px] focus:ring-ring` and keep `focus-visible:ring-ring` on this one button (`className` is
`focus-visible:ring-ring focus:ring-[3px] focus:ring-ring`). The width has to come too: the variant sets
`ring-[3px]` under `focus-visible:` only, so `focus:ring-ring` alone draws no ring. The `focus-visible:` colour stays
because Tailwind emits `focus-visible:` after `focus:`, so its `ring-ring/50` would otherwise win.

The other kinds change only the strings of the title and the body (copy table in `startup-states.md`). The kind is
never displayed.

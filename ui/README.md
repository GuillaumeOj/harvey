# Harvey UI

React 19 + TypeScript (strict) + Vite + Tailwind CSS 4 + shadcn/ui, loaded by the Tauri WKWebView
(dev server `http://localhost:1420`, build output `ui/dist`).

## Commands

bun is the only package manager and runner. Install once, from the repository root:

```sh
bun install --frozen-lockfile
```

Then, from the repository root:

| Command | What it does |
| --- | --- |
| `bun run --cwd ui dev` | Vite dev server on port 1420 (fails if the port is taken) |
| `bun run --cwd ui build` | `tsc --noEmit` then `vite build` into `ui/dist` (target Safari 17) |
| `bun run --cwd ui typecheck` | TypeScript, strict |
| `bun run --cwd ui check` / `check:fix` | Biome format + lint + organised imports (root `biome.json`) |
| `bun run --cwd ui ci` | Biome in CI mode (read-only) |
| `bun run --cwd ui test` / `test:watch` | Vitest (jsdom + Testing Library) |
| `bun run --cwd ui test:coverage` | Vitest with v8 coverage, 90 % thresholds |

## Console messages that fail a test

A test during which one of these messages comes up fails, and the failure says which: `src/test/consoleGuard.ts`, loaded
by `src/test/setup.ts`. Everything is still printed. A test that replaces `console.error` with its own mock is not covered
for the first two while the mock is in place.

| Message | Cause | Fix |
| --- | --- | --- |
| React's `act` problems (« An update to X inside a test was not wrapped in act(...) » and the like); the failure names the component | See the next table | |
| TanStack Query's « Query data cannot be undefined »; the failure names the query key | The page calls a command for which the test's `mockIPC` has no answer, or reads a setting that the answer lacks. The query fails, and the page under test is in an error state | Answer like the backend (`null` for nothing, never `undefined`), with `defaultAnswer` and `DEFAULT_SETTINGS` of `src/test/defaults.ts`. No catch-all answer for unknown commands: it would hide the next missing one |
| jsdom's « Not implemented: … » | The code under test uses a browser API that jsdom lacks | If nothing the test checks depends on it, stub it in `src/test/setup.ts` (assign: jsdom defines most of them, so `??=` keeps its own); otherwise stub it in the test |

The causes of the `act` problems:

| Cause | Fix |
| --- | --- |
| The teardown resets a store while the page is mounted | Unmount first (`cleanup()`), then reset stores and mocks |
| The test changes state itself (`element.focus()`, `toast.success()`) | `act(() => element.focus())`, or `user-event` |
| An answer or a timer updates the page after the last awaited step | Await what the user sees (`findBy…`, `waitFor`) |

For the third, use `await act(async () => {})` only when nothing visible marks the end, and never a fixed sleep.

Under an AI agent, Vitest picks a reporter that hides the console output of passing tests. To see it:
`bun run --cwd ui test <file> --reporter=default --silent=false`.

## Tokens

`src/styles/globals.css` imports `brand/generated/tokens.css` directly (never copy it). The tokens are generated from
`brand/tokens.json` by `bun brand/build-tokens.ts`: change the token there, regenerate, and the UI follows with no change
under `ui/`. Adding or renaming a token also needs its mapping in `globals.css`;
`src/styles/theme.test.ts` fails until it is there. `globals.css` only maps the variables to Tailwind:

- colours: shadcn names (`bg-primary`, `text-muted-foreground`, `border-border` …) and Harvey names (`bg-marque-primaire`,
  `text-statut-erreur`, `bg-liste-sauge-fond` …). Tailwind's default palette and type scales (`text-sm`, `font-bold`, `leading-*`, `tracking-*` …) are removed: only
  brand colours and the text styles below exist.
- radii `rounded-petit|moyen|grand`, spacing steps 1/2/3/4/6/8 (`p-4` = `--espace-4`), fonts `font-ui|lecture|mono`.
  The spacing steps drive every utility on those steps, sizes included (`h-8`, `size-4` …): changing a spacing token
  also resizes those elements.
- text styles as utilities: `titre-page`, `titre-section`, `titre-carte`, `corps`, `corps-fort`, `libelle`
  (14 px medium: labels), `etiquette` (12 px medium: badges, pills), `legende`, `note-titre`, `note-titre-2`,
  `note-titre-3`, `note-corps`, `mono`, `mono-petit`.
- dark mode: OS appearance, or `data-theme="dark"` / `"light"` on `<html>`; the `dark:` variant uses the same selectors.
- `prefers-reduced-motion: reduce` turns transitions and animations off.

Never write a hex colour, px size or font weight for a brand value in `ui/src`: add or change a token instead.

## Fonts

Inter (400/500/600), Newsreader (400/500/600 + italic) and JetBrains Mono (400/500), SIL OFL 1.1, come from the static
`@fontsource/*` packages (imported in `src/styles/fonts.css`). Vite bundles the `woff2` files into `dist/`; nothing is
loaded from the network. Do not switch to the `@fontsource-variable/*` packages: they register different family names
("Inter Variable" …) and the tokens would silently fall back to system fonts.

## shadcn/ui components

Components are vendored under `src/components/ui/` (`components.json`: style `new-york`, aliases `@/components`,
`@/lib/utils`). To add one:

```sh
cd ui && bunx --bun shadcn@<exact version> add <component>
```

Then check what the CLI changed before committing:

- every new dependency in `ui/package.json` must be an exact version (remove any `^` or `~`), then run `bun install` to
  update `bun.lock`;
- delete any `package-lock.json`, `yarn.lock` or `pnpm-lock.yaml` it created;
- revert any edit to `src/styles/globals.css` (the theme comes from the tokens);
- replace default Tailwind type classes (`text-sm`, `font-medium` …, which no longer generate CSS) with the brand
  text styles;
- `cn()` (`src/lib/utils.ts`) reads the brand radii, shadow, fonts and text styles from `brand/tokens.json`.

## IPC

`src/bindings.ts` is generated by `cargo test -p harvey-app export_bindings`; never edit it by hand. Components go
through `src/lib/ipc.ts`: `unwrap(commands.appInfo())` returns the value or throws an `IpcError` (its `message` is the
French copy from `src/lib/errors.ts`; anything that is not a known `AppError`, such as an ACL denial, becomes
`internal`). `forWindow("appInfo")` picks the `<window>__<command>` wrapper outside `main` (the WS3 convention).

## Editor playground (dev only)

`bun run --cwd ui dev`, then open <http://localhost:1420/playground/editor.html>. It mounts `RichTextEditor` outside the
app: the `compact` variant (placeholder, error `ariaInvalid`, disabled, read-only) and the `document` variant (a sample
note with every block and inline style), with a Système / Clair / Sombre switch that sets `data-theme` on `<html>`, like
the app. `ui/playground/` is served by `vite dev` only: it is not an input of `vite build`, `src/` never imports it, and the
build fails if a module of it reaches the bundle (`scripts/forbid-spike-modules.ts`; `check:no-spike` also rejects its assets).

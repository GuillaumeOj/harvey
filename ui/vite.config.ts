import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { forbidSpikeModules } from "./scripts/forbid-spike-modules";

// Date formatting tests assume the cabinet's zone (DST included); fixed before vitest forks its workers.
process.env.TZ = "Europe/Paris";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Exact BlockNote versions pinned in package.json, shown in the spike's self-test report (#29). */
function blocknoteVersions(): Record<string, string> {
  const pkg = JSON.parse(readFileSync(here("./package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  // #50 moves the packages from devDependencies to dependencies: read both, so the report never goes empty.
  return Object.fromEntries(
    Object.entries({ ...pkg.devDependencies, ...pkg.dependencies }).filter(([name]) => name.startsWith("@blocknote/")),
  );
}

/**
 * Dev-only folders a build must not bundle, by mode. `spike` builds the spike on purpose; `e2e` (#53) builds the
 * e2e host pages of `ui/e2e-pages/` and still forbids the spike and the playground; every other mode (the release
 * build) forbids all three.
 */
export function forbiddenDirs(mode: string): string[] {
  if (mode === "spike") return [];
  const devOnly = [here("./spike"), here("./playground")];
  return mode === "e2e" ? devOnly : [...devOnly, here("./e2e-pages")];
}

/** Build inputs by mode: the two windows, plus the spike screen (`spike`) or the e2e host pages (`e2e`). */
export function buildInputs(mode: string): Record<string, string> {
  const windows = { main: here("./index.html"), settings: here("./settings.html") };
  if (mode === "spike") return { main: windows.main, spike: here("./spike/editor.html") };
  if (mode === "e2e") return { ...windows, "long-note": here("./e2e-pages/long-note.html") };
  return windows;
}

// Loaded by the Tauri WKWebView (macOS 14+): devUrl http://localhost:1420, frontendDist ui/dist (#19).
// `--mode spike` (spike #29) also builds the dev-only BlockNote screen `spike/editor.html` into `dist-spike/`;
// `--mode e2e` (#53) builds the e2e app's frontend into `dist-e2e/` (the e2e Tauri overlay points there), with the
// e2e host page `e2e-pages/long-note.html`; the default build inputs are `index.html` and `settings.html`.
export default defineConfig(({ mode }) => ({
  // The production bundle must not contain a module of `ui/spike/`, of the dev-only `ui/playground/` (served by
  // `vite dev` at /playground/editor.html, never an input of the build) or of the e2e pages `ui/e2e-pages/`.
  plugins: [react(), tailwindcss(), ...(mode === "spike" ? [] : [forbidSpikeModules(forbiddenDirs(mode))])],
  resolve: {
    alias: { "@": here("./src") },
  },
  define: {
    __BLOCKNOTE_VERSIONS__: JSON.stringify(blocknoteVersions()),
  },
  clearScreen: false,
  envPrefix: "HARVEY_",
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      // Tokens are imported from brand/ (single source, spec §8.1); fonts come from the workspace node_modules.
      allow: [".", "../brand", "../node_modules"],
    },
  },
  build: {
    target: "safari17",
    // Two windows, two entries (spec decision 7); the spike and e2e builds add their own pages.
    rolldownOptions: { input: buildInputs(mode) },
    ...(mode === "spike" && { outDir: "dist-spike" }),
    ...(mode === "e2e" && { outDir: "dist-e2e" }),
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    // Suites that mount BlockNote in jsdom take several seconds each, and more when `lefthook run check` runs them next
    // to clippy and cargo test: the 5 s default made that run fail on timeouts, not on bugs.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      // `spike/` (the BlockNote spike, #29) is outside the coverage scope on purpose: it is a dev-only test bench
      // that is never shipped. Its paste filter and serialiser still have Vitest tests (`spike/**/*.test.ts`).
      // `scripts/` and `tests/` (fixture generators, committed fixtures) are dev tooling, never shipped: not counted.
      // `e2e-pages/` (the e2e host pages and their latency instrument, #53) is test tooling too: outside `src/**`.
      include: ["src/**"],
      exclude: [
        "src/bindings.ts",
        "src/components/ui/**",
        "src/main.tsx",
        "src/test/**",
        "src/**/*.css",
        "src/**/*.md",
      ],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 },
    },
  },
}));

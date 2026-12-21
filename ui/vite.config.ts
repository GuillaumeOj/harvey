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

// Loaded by the Tauri WKWebView (macOS 14+): devUrl http://localhost:1420, frontendDist ui/dist (#19).
// `--mode spike` (spike #29) also builds the dev-only BlockNote screen `spike/editor.html` into `dist-spike/`;
// the default build inputs are `index.html` and `settings.html`.
export default defineConfig(({ mode }) => ({
  // The production bundle must not contain a module of `ui/spike/` or of the dev-only `ui/playground/` (served by `vite dev` at /playground/editor.html, never an input of the build) (the `spike` mode builds it on purpose).
  plugins: [
    react(),
    tailwindcss(),
    ...(mode === "spike" ? [] : [forbidSpikeModules([here("./spike"), here("./playground")])]),
  ],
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
    // Two windows, two entries (spec decision 7). The spike build below keeps its own input set.
    rolldownOptions: { input: { main: here("./index.html"), settings: here("./settings.html") } },
    ...(mode === "spike" && {
      outDir: "dist-spike",
      rolldownOptions: {
        input: { main: here("./index.html"), spike: here("./spike/editor.html") },
      },
    }),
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

/**
 * Build guard for the BlockNote spike (#29): a production bundle must not contain any module of `ui/spike/` or `ui/playground/`
 * (nor, outside the `e2e` mode, of the e2e host pages `ui/e2e-pages/`, #53). A Vite
 * plugin that reads the build's module graph (every chunk's `moduleIds`) and fails the build on a spike module, so the
 * check does not depend on strings in the output (product copy can say anything). The `spike` mode builds the spike
 * on purpose and does not use it.
 */
import type { Plugin } from "vite";

/** The module ids that live under one of the dev-only folders (`ui/spike/`, `ui/playground/`, `ui/e2e-pages/`). */
export function findSpikeModules(moduleIds: readonly string[], devDirs: string | readonly string[]): string[] {
  // Rollup / Vite module ids use forward slashes on every platform; the dirs come from `fileURLToPath` (backslashes on Windows).
  const prefixes = [devDirs].flat().map((dir) => {
    const d = dir.replaceAll("\\", "/");
    return d.endsWith("/") ? d : `${d}/`;
  });
  return moduleIds.filter((id) => {
    const path = id.split("?")[0]?.replaceAll("\\", "/") ?? "";
    return prefixes.some((prefix) => path.startsWith(prefix));
  });
}

export function forbidSpikeModules(spikeDir: string | readonly string[]): Plugin {
  return {
    name: "harvey:forbid-spike-modules",
    apply: "build",
    generateBundle(_options, bundle) {
      const leaks = Object.values(bundle).flatMap((item) =>
        item.type === "chunk" ? findSpikeModules(item.moduleIds, spikeDir).map((id) => `${item.fileName}: ${id}`) : [],
      );
      if (leaks.length > 0)
        this.error(
          `the production build bundles dev-only modules (ui/spike/, ui/playground/ and ui/e2e-pages/ are dev-only):\n  ${leaks.join("\n  ")}`,
        );
    },
  };
}

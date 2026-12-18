/**
 * Build guard for the BlockNote spike (#29): a production bundle must not contain any module of `ui/spike/`. A Vite
 * plugin that reads the build's module graph (every chunk's `moduleIds`) and fails the build on a spike module, so the
 * check does not depend on strings in the output (product copy can say anything). The `spike` mode builds the spike
 * on purpose and does not use it.
 */
import type { Plugin } from "vite";

/** The module ids that live under `spikeDir`. */
export function findSpikeModules(moduleIds: readonly string[], spikeDir: string): string[] {
  // Rollup / Vite module ids use forward slashes on every platform; `spikeDir` comes from `fileURLToPath` (backslashes on Windows).
  const dir = spikeDir.replaceAll("\\", "/");
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  return moduleIds.filter((id) => id.split("?")[0]?.replaceAll("\\", "/").startsWith(prefix));
}

export function forbidSpikeModules(spikeDir: string): Plugin {
  return {
    name: "harvey:forbid-spike-modules",
    apply: "build",
    generateBundle(_options, bundle) {
      const leaks = Object.values(bundle).flatMap((item) =>
        item.type === "chunk" ? findSpikeModules(item.moduleIds, spikeDir).map((id) => `${item.fileName}: ${id}`) : [],
      );
      if (leaks.length > 0)
        this.error(`the production build bundles spike modules (ui/spike/ is dev-only):\n  ${leaks.join("\n  ")}`);
    },
  };
}

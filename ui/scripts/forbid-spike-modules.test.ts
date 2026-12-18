import { describe, expect, it } from "vitest";
import { findSpikeModules, forbidSpikeModules } from "./forbid-spike-modules";

const SPIKE = "/repo/ui/spike";

describe("findSpikeModules", () => {
  it("finds modules under the spike folder, query strings included, and nothing else", () => {
    expect(
      findSpikeModules(
        [
          "/repo/ui/src/main.tsx",
          "/repo/ui/spike/editor/schema.ts",
          "/repo/ui/spike/main.tsx?v=1",
          "/repo/ui/spike-notes/readme.ts",
          "/repo/node_modules/@blocknote/core/dist/index.js",
        ],
        SPIKE,
      ),
    ).toEqual(["/repo/ui/spike/editor/schema.ts", "/repo/ui/spike/main.tsx?v=1"]);
  });
});

describe("findSpikeModules, several dev-only folders", () => {
  it("also finds the modules of ui/playground/", () => {
    expect(
      findSpikeModules(
        ["/repo/ui/src/main.tsx", "/repo/ui/playground/PlaygroundApp.tsx", "/repo/ui/playground-notes/a.ts"],
        [SPIKE, "/repo/ui/playground"],
      ),
    ).toEqual(["/repo/ui/playground/PlaygroundApp.tsx"]);
  });
});

describe("forbidSpikeModules plugin", () => {
  const run = (moduleIds: string[]) => {
    const plugin = forbidSpikeModules(SPIKE);
    const errors: string[] = [];
    const hook = plugin.generateBundle as unknown as (
      this: { error: (message: string) => never },
      options: unknown,
      bundle: Record<string, unknown>,
    ) => void;
    const context = {
      error: (message: string): never => {
        errors.push(message);
        throw new Error(message);
      },
    };
    const bundle = {
      "assets/index.js": { type: "chunk", fileName: "assets/index.js", moduleIds },
      "assets/app.css": { type: "asset", fileName: "assets/app.css" },
    };
    try {
      hook.call(context, {}, bundle);
    } catch {
      /* the error is recorded */
    }
    return errors;
  };

  it("passes a clean bundle and fails one that contains a spike module, naming it", () => {
    expect(run(["/repo/ui/src/main.tsx"])).toEqual([]);
    const [message] = run(["/repo/ui/src/main.tsx", "/repo/ui/spike/editor/schema.ts"]);
    expect(message).toContain("assets/index.js: /repo/ui/spike/editor/schema.ts");
  });

  it("only applies to builds", () => {
    expect(forbidSpikeModules(SPIKE).apply).toBe("build");
  });
});

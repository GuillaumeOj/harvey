// @vitest-environment node
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findSpikeModules } from "../scripts/forbid-spike-modules";
import { buildInputs, forbiddenDirs } from "../vite.config";

const ui = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PAGE = ui("e2e-pages/long-note.tsx");
const LATENCY = ui("e2e-pages/latency/stats.ts");
const SPIKE = ui("spike/main.tsx");
const PLAYGROUND = ui("playground/PlaygroundApp.tsx");
const APP = ui("src/main.tsx");
const modules = [APP, PAGE, LATENCY, SPIKE, PLAYGROUND];

describe("build modes (#53)", () => {
  it("the default (release) build forbids the e2e pages, the spike and the playground", () => {
    for (const mode of ["production", "development"]) {
      expect(findSpikeModules(modules, forbiddenDirs(mode))).toEqual([PAGE, LATENCY, SPIKE, PLAYGROUND]);
      expect(Object.keys(buildInputs(mode))).toEqual(["main", "settings"]);
    }
  });

  it("the e2e build bundles its pages but still forbids the spike and the playground", () => {
    expect(findSpikeModules(modules, forbiddenDirs("e2e"))).toEqual([SPIKE, PLAYGROUND]);
    expect(buildInputs("e2e")).toEqual({
      main: ui("index.html"),
      settings: ui("settings.html"),
      "long-note": ui("e2e-pages/long-note.html"),
    });
  });

  it("the spike build is the only one without the guard", () => {
    expect(forbiddenDirs("spike")).toEqual([]);
    expect(Object.keys(buildInputs("spike"))).toEqual(["main", "spike"]);
  });
});

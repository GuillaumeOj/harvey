// WebdriverIO config for the Harvey test app (embedded WebDriver, no driver service).
// One app process per spec file: started in beforeSession, stopped in afterSession (support/app.ts).

import { join } from "node:path";
import { browser } from "@wdio/globals";
import type { Options } from "@wdio/types";
import { markRun, slug, startApp, stopApp } from "./support/app.ts";
import { waitAcrossPageLoad } from "./support/document.ts";
import { reportNewFiles, snapshot } from "./support/hermeticity.ts";

let artifactsDir = "";
let failed = true;
let screenshots = 0;
let libraryBefore = new Map<string, number>();

export const config: Options.Testrunner & { capabilities: WebdriverIO.Capabilities[] } = {
  runner: "local",
  specs: ["./specs/**/*.e2e.ts"],
  maxInstances: 1,
  // One more try in CI only; the artifacts of the first attempt are kept, so a flaky spec stays visible.
  specFileRetries: process.env.CI ? 1 : 0,
  logLevel: "warn",
  outputDir: "./artifacts/wdio-logs",

  // The app's WebDriver server (tauri-plugin-wdio-webdriver) answers on loopback, base path "/".
  // The port is chosen per spec in beforeSession.
  hostname: "127.0.0.1",
  port: 4445,
  path: "/",
  capabilities: [{ "wdio:tauriServiceOptions": { windowLabel: "main" } } as WebdriverIO.Capabilities],

  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { ui: "bdd", timeout: 60_000 },
  waitforTimeout: 5_000,

  onPrepare() {
    markRun();
    libraryBefore = snapshot();
  },

  onComplete() {
    reportNewFiles(libraryBefore);
  },

  async beforeSession(sessionConfig, _capabilities, specs) {
    screenshots = 0;
    failed = true; // until the spec finishes with no failing test (keeps the data dirs when the session never opens)
    try {
      const app = await startApp(specs[0] ?? "spec");
      artifactsDir = app.artifactsDir;
      sessionConfig.port = app.port;
    } catch (error) {
      // WebdriverIO only logs a failing hook and still creates the session, on port 4445 by default:
      // print the cause (with the app stderr tail) and point the session at a closed port.
      console.error(`\n[e2e] ${(error as Error).message}\n`);
      sessionConfig.port = 1;
      throw error;
    }
  },

  // `startApp` returns once the webview window exists, which can be before the app document has loaded: a spec
  // that edits the DOM at once (the driver spec's probe input) would see its change wiped by that load. Wait until
  // the page is loaded and React has mounted into #root (StartupGate draws a node at once, in every state).
  async before() {
    await waitAcrossPageLoad(
      () =>
        browser.execute(
          () => document.readyState === "complete" && (document.getElementById("root")?.childElementCount ?? 0) > 0,
        ),
      "the app document did not load and mount #root within 30 s",
    );
  },

  async afterTest(test, _context, { passed }) {
    if (passed) return;
    failed = true;
    // Titles can repeat across suites (or within one): prefix the suite and a counter so no file is overwritten.
    const name = `${String(++screenshots).padStart(2, "0")}-${slug(`${test.parent} ${test.title}`)}.png`;
    await browser.saveScreenshot(join(artifactsDir, name)).catch(() => undefined);
  },

  after(failures) {
    failed = failures > 0;
  },

  async afterSession() {
    await stopApp(failed);
  },
};

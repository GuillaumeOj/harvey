// Driver-capability regression spec: keeps the W3C matrix of docs/adr/evidence/005-e2e reproducible.
// A plugin upgrade that breaks one of these commands fails here.

import { statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { $, browser, expect } from "@wdio/globals";
import { waitAcrossPageLoad } from "../support/document.ts";
import { byLabel } from "../support/selectors.ts";

const ARTIFACTS = join(dirname(fileURLToPath(import.meta.url)), "..", "artifacts", "driver");
const ACCENTED = "« Éléonore Dupré-Çà, cœur »";

declare global {
  interface Window {
    __harveyOldDocument?: boolean;
  }
}

describe("driver capabilities", () => {
  before(async () => {
    await browser.execute(() => {
      const input = document.createElement("input");
      input.setAttribute("aria-label", "e2e-probe");
      document.body.appendChild(input);
    });
  });

  it("types accented text and reads it back exactly", async () => {
    const probe = $(byLabel("e2e-probe"));
    await probe.setValue(ACCENTED);
    expect(await probe.getValue()).toBe(ACCENTED);
  });

  it("clears the field", async () => {
    const probe = $(byLabel("e2e-probe"));
    await probe.clearValue();
    expect(await probe.getValue()).toBe("");
  });

  it("runs sync and async scripts", async () => {
    expect(await browser.execute(() => 1 + 1)).toBe(2);
    // WebdriverIO 10 has no executeAsync: it wraps an async function in a callback-style script and sends it through
    // the W3C "execute async" endpoint (executeAsyncScript).
    expect(
      await browser.execute(async () => {
        await new Promise((done) => setTimeout(done, 10));
        return "ok";
      }),
    ).toBe("ok");
  });

  it("runs a callback-style async script (raw execute async)", async () => {
    const script = "const done = arguments[arguments.length - 1]; setTimeout(() => done('ok'), 10);";
    expect(await browser.executeAsyncScript(script, [])).toBe("ok");
  });

  it("clicks a button", async () => {
    await browser.execute(() => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", "e2e-click");
      // addEventListener, not an inline handler: the CSP forbids inline scripts.
      button.addEventListener("click", () => button.setAttribute("data-clicked", "1"));
      document.body.appendChild(button);
    });
    const button = $(byLabel("e2e-click"));
    await button.click();
    expect(await button.getAttribute("data-clicked")).toBe("1");
  });

  it("takes an element screenshot", async () => {
    await mkdir(ARTIFACTS, { recursive: true });
    const file = join(ARTIFACTS, "element.png");
    await $(byLabel("e2e-probe")).saveScreenshot(file);
    expect(statSync(file).size).toBeGreaterThan(0);
  });

  it("takes a page screenshot", async () => {
    expect((await browser.takeScreenshot()).length).toBeGreaterThan(0);
  });

  it("lists at least one window handle", async () => {
    const handles = await browser.getWindowHandles();
    expect(handles.length).toBeGreaterThanOrEqual(1);
  });

  // Keep last: the reload wipes the probe elements.
  it("waits across a page load that loses a script's result", async () => {
    await browser.execute(() => {
      window.__harveyOldDocument = true;
    });
    // On the old document the condition reloads the page and never answers, so its result is always lost. The
    // function must not be `async`: WebdriverIO would send it to « execute async », which the plugin runs another way.
    await waitAcrossPageLoad(
      () =>
        browser.execute(() => {
          if (window.__harveyOldDocument) {
            window.location.reload();
            return new Promise<boolean>(() => {});
          }
          return document.readyState === "complete" && (document.getElementById("root")?.childElementCount ?? 0) > 0;
        }),
      "the reloaded app document did not mount #root within 30 s",
    );
  });
});

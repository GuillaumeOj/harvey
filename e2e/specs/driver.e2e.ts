// Driver-capability regression spec: keeps the W3C matrix of docs/adr/evidence/005-e2e reproducible.
// A plugin upgrade that breaks one of these commands fails here.

import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { byLabel } from "../support/selectors.ts";

const ACCENTED = "« Éléonore Dupré-Çà, cœur »";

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
    // W3C "execute async": the script reports through its last argument. A sync script returning a Promise would not be awaited.
    expect(
      await browser.executeAsync<string, []>((done) => {
        setTimeout(() => done("ok"), 10);
      }),
    ).toBe("ok");
  });

  it("takes an element screenshot", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "harvey-e2e-shot-")), "element.png");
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
});

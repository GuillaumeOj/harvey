// Links (#48): the webview never leaves the app, a `harvey://` link shows its page, and the allowlist holds through
// the real IPC. The e2e build's external opener is a fake, so nothing opens outside the app.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/links.e2e.ts

import { $, browser, expect } from "@wdio/globals";
import { skipOnboarding } from "../support/onboarding.ts";
import { byRole } from "../support/selectors.ts";

const MATTER_ID = "01928f3a-7c1e-7b2a-9c4d-5e6f7a8b9c0d";
const EXTERNAL = "https://exemple.test/";

/** `link_open` as the UI calls it; returns `null`, or the `AppError` it rejected with. */
async function linkOpen(url: string): Promise<unknown> {
  return browser.execute(async (target) => {
    const tauri = (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    try {
      await tauri.invoke("link_open", { url: target });
      return null;
    } catch (error) {
      return error;
    }
  }, url);
}

/** Marks the document: a navigation away (or a reload) would lose the mark. */
async function markDocument(): Promise<void> {
  await browser.execute(() => {
    document.documentElement.dataset.e2eMark = "1";
  });
}

async function expectSameDocument(): Promise<void> {
  // A refused navigation gives no signal: leave it the time to happen.
  await browser.pause(1_000);
  expect(await browser.execute(() => document.documentElement.dataset.e2eMark)).toBe("1");
  expect(await browser.execute(() => window.location.protocol)).toBe("tauri:");
}

describe("links", () => {
  before(async () => {
    await skipOnboarding();
    await expect($(byRole("heading", "Tableau de bord"))).toBeDisplayed();
  });

  it("window.open to an external site opens nothing", async () => {
    await markDocument();
    const windows = (await browser.getWindowHandles()).length;
    await browser.execute((url) => {
      window.open(url, "_blank");
    }, EXTERNAL);
    await expectSameDocument();
    expect((await browser.getWindowHandles()).length).toBe(windows);
  });

  it("location.href to an external site leaves the app in place", async () => {
    await markDocument();
    await browser.execute((url) => {
      window.location.href = url;
    }, EXTERNAL);
    await expectSameDocument();
    await expect($(byRole("heading", "Tableau de bord"))).toBeDisplayed();
  });

  it("a harvey:// link shows its page", async () => {
    expect(await linkOpen(`harvey://matter/${MATTER_ID}`)).toBeNull();
    await browser.waitUntil(
      async () => (await browser.execute(() => window.location.hash)) === `#/dossiers/${MATTER_ID}`,
      { timeoutMsg: "the link did not navigate to the matter" },
    );
    await expect($(byRole("heading", "Dossiers"))).toBeDisplayed();
  });

  it("refuses http:// and keeps the page", async () => {
    expect(await linkOpen("http://exemple.test/")).toEqual({
      kind: "validation",
      field: "url",
      key: "link.scheme_not_allowed",
    });
    expect(await browser.execute(() => window.location.hash)).toBe(`#/dossiers/${MATTER_ID}`);
  });
});

import { $, browser, expect } from "@wdio/globals";
import { byRole, byTestId } from "../support/selectors.ts";

describe("smoke", () => {
  it("opens the main window titled Harvey", async () => {
    await expect(browser).toHaveTitle("Harvey");
  });

  it("shows the heading", async () => {
    const heading = $(byRole("heading", "Harvey"));
    await expect(heading).toBeDisplayed();
    expect(await heading.getTagName()).toBe("h1");
  });

  it("shows the placeholder paragraph", async () => {
    await expect($("p=Votre cabinet, vos dossiers, votre temps — au même endroit.")).toBeDisplayed();
  });

  it("shows the app version and channel", async () => {
    const info = $(byTestId("app-info"));
    await expect(info).toBeDisplayed();
    await expect(info).toHaveText(expect.stringMatching(/^Version \d+\.\d+\.\d+(-[0-9A-Za-z.-]+)? · dev$/));
  });

  it("shows the Commencer button", async () => {
    await expect($(byRole("button", "Commencer"))).toBeDisplayed();
  });
});

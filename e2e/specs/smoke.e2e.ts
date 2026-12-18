import { $, browser, expect } from "@wdio/globals";
import { byRole } from "../support/selectors.ts";

describe("smoke", () => {
  it("opens the main window on the dashboard, titled for it", async () => {
    await expect(browser).toHaveTitle("Tableau de bord · Harvey");
  });

  it("shows the main navigation with Tableau de bord", async () => {
    const nav = $(byRole("navigation", "Navigation principale"));
    await expect(nav).toBeDisplayed();
    expect(await nav.getTagName()).toBe("nav");
    await expect($(byRole("link", "Tableau de bord"))).toBeDisplayed();
  });

  it("shows the dashboard placeholder", async () => {
    const heading = $(byRole("heading", "Tableau de bord"));
    await expect(heading).toBeDisplayed();
    expect(await heading.getTagName()).toBe("h1");
    await expect($("p=Bientôt disponible")).toBeDisplayed();
  });
});

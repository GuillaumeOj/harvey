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

  it("shows the dashboard with the welcome banner on a fresh database", async () => {
    const heading = $(byRole("heading", "Tableau de bord"));
    await expect(heading).toBeDisplayed();
    expect(await heading.getTagName()).toBe("h1");
    // The welcome banner (#45): its title is the h2 under the page's h1, served by `dashboard_get`.
    const welcome = $(byRole("heading", "Bienvenue dans Harvey."));
    await expect(welcome).toBeDisplayed();
    expect(await welcome.getTagName()).toBe("h2");
    await expect($(byRole("link", "Voir les clients"))).toBeDisplayed();
  });
});

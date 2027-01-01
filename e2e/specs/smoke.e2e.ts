import { $, browser, expect } from "@wdio/globals";
import { onStep, skipOnboarding } from "../support/onboarding.ts";
import { byRole } from "../support/selectors.ts";

describe("smoke", () => {
  it("opens the onboarding on a fresh install, full window, titled for it", async () => {
    await expect(browser).toHaveTitle("Configuration de Harvey · Harvey");
    await expect($(byRole("main", "Configuration de Harvey"))).toBeDisplayed();
    await onStep("Bienvenue dans Harvey");
    // The e2e build fakes FileVault as active (HARVEY_FAKE_FILEVAULT unset).
    await expect($("//*[normalize-space(.)='Le chiffrement du disque FileVault est activé.']")).toBeDisplayed();
    // No shell behind it.
    await expect($(byRole("navigation", "Navigation principale"))).not.toBeExisting();
  });

  it("skips through it to the dashboard, titled for it", async () => {
    await skipOnboarding();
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

  it("shows the setup reminder for the skipped firm profile and numbering under the welcome banner", async () => {
    const reminder = $(byRole("heading", "Terminer la configuration"));
    await expect(reminder).toBeDisplayed();
    expect(await reminder.getTagName()).toBe("h2");
    await expect(
      $(byRole("button", "Renseigner le profil du cabinet, ouvre Réglages, section Général")),
    ).toBeDisplayed();
    await expect(
      $(byRole("button", "Régler la numérotation des dossiers, ouvre Réglages, section Numérotation")),
    ).toBeDisplayed();
  });
});

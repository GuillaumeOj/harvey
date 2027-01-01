// The first run with the backup step skipped (#68): the main window says that nothing is backed up, and keeps saying it.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/onboarding/onboarding-m1-skip.e2e.ts

import { browser, expect } from "@wdio/globals";
import { goToPersons } from "../../helpers/pages/contacts.ts";
import { noFolderBannerShown, reloadPage } from "../../helpers/pages/main-window.ts";
import { skipOnboarding } from "../../support/onboarding.ts";

describe("onboarding M1, backup skipped", () => {
  it("shows the banner « Vos données ne sont pas sauvegardées. »", async () => {
    await skipOnboarding();
    await expect(browser).toHaveTitle("Tableau de bord · Harvey");
    await noFolderBannerShown();
  });

  it("keeps it on another page", async () => {
    await goToPersons();
    await noFolderBannerShown();
  });

  it("keeps it after a reload of the page", async () => {
    await reloadPage();
    await expect(browser).toHaveTitle("Personnes · Harvey");
    await noFolderBannerShown();
  });
});

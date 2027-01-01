// The first run of M1 (#68): firm profile, backup folder, recovery key, numbering; then what Réglages and the main window show.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/onboarding/onboarding-m1.e2e.ts

import { basename } from "node:path";
import { browser, expect } from "@wdio/globals";
import { backupFiles } from "../../helpers/backup-files.ts";
import { dashboardBackupDone, hasBackupBanner } from "../../helpers/pages/main-window.ts";
import {
  chooseBackupFolder,
  continueStep,
  type FirmProfile,
  fillFirmProfile,
  finishOnboarding,
  keepKey,
  onAllDoneStep,
  onNumberingStep,
  passWelcome,
  recoveryKeyOnPage,
} from "../../helpers/pages/onboarding.ts";
import { backupSummaryShown } from "../../helpers/pages/settings-backup.ts";
import { shownFirmProfile } from "../../helpers/pages/settings-general.ts";
import { backToMainWindow, goToSection, openSettingsWindow } from "../../helpers/pages/settings-window.ts";
import { currentApp } from "../../support/app.ts";

const PROFILE: FirmProfile = {
  name: "Cabinet Éléonore Test",
  addressLine1: "12 rue des Essais",
  postalCode: "75003",
  city: "Paris",
  siren: "123456782",
  bar: "Paris",
};

describe("onboarding M1", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  const folderName = () => basename(currentApp().backupDir);

  it("saves the firm profile", async () => {
    await passWelcome();
    await fillFirmProfile(PROFILE);
    await continueStep();
  });

  it("backs up to the chosen folder and shows the recovery key", async () => {
    await chooseBackupFolder(folderName());
    await continueStep();
    await keepKey();
    expect(await recoveryKeyOnPage()).toBe(true);
  });

  it("takes the key off the page once it is confirmed, and starts the app", async () => {
    await continueStep();
    await onNumberingStep();
    expect(await recoveryKeyOnPage()).toBe(false);
    await continueStep();
    await onAllDoneStep();
    expect(await recoveryKeyOnPage()).toBe(false);
    await finishOnboarding();
    await expect(browser).toHaveTitle("Tableau de bord · Harvey");
  });

  it("has written a backup file in the folder", async () => {
    expect((await backupFiles(currentApp().backupDir)).length).toBeGreaterThan(0);
  });

  it("shows the profile in Réglages › Général", async () => {
    await openSettingsWindow();
    await goToSection("settings.section.general");
    expect(await shownFirmProfile()).toEqual(PROFILE);
  });

  it("shows the folder, the encryption and the confirmed key in Réglages › Sauvegarde", async () => {
    await goToSection("settings.section.backup");
    await backupSummaryShown(folderName());
  });

  it("shows no backup banner in the main window", async () => {
    await backToMainWindow();
    await dashboardBackupDone();
    expect(await hasBackupBanner()).toBe(false);
  });
});

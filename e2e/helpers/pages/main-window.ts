// What the main window shows around its pages: the backup alert and the dashboard's backup chip.

import { $, browser } from "@wdio/globals";
import { appMounted } from "../../support/mounted.ts";
import { byRole, byRoleStartingWith, byText, within } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { gone, SLOW_MS, shown } from "./ui.ts";

const BANNER = byRole("region", label("backup.banner.label"));

export async function noFolderBannerShown(): Promise<void> {
  await shown(within(BANNER, byText(label("backup.banner.no_folder.title"))), SLOW_MS);
  await shown(within(BANNER, byText(label("backup.banner.no_folder.body"))));
}

export const hasBackupBanner = () => $(BANNER).isExisting();

/**
 * The dashboard says that an encrypted backup was made today, with nothing to fix. The chip can come from the dashboard
 * alone: a spec that then expects no banner relies on the backup status being cached, as it is after the onboarding.
 */
export async function dashboardBackupDone(): Promise<void> {
  const today = label("dashboard.backup.when.today", { time: "" });
  await shown(byRoleStartingWith("button", `${label("dashboard.backup.title_encrypted")} · ${today}`), SLOW_MS);
}

/**
 * The restore has ended in this window too: the app has started afresh, on the dashboard. Another page must have been on
 * screen before the restore, or its dashboard would pass for the new one.
 */
export async function restartedAfterRestore(): Promise<void> {
  const title = label("page.title_suffix", { page: label("nav.dashboard") });
  await browser.waitUntil(async () => (await browser.getTitle()) === title, {
    timeout: SLOW_MS,
    timeoutMsg: "the main window did not start afresh after the restore",
  });
  await gone(byRole("heading", label("backup.restoring.title")));
}

/** Reloads the window's page and waits until the app has mounted again. */
export async function reloadPage(): Promise<void> {
  // The mark goes with the old document, which would otherwise pass for the new one.
  await browser.execute(() => {
    document.documentElement.dataset.e2eMark = "1";
  });
  await browser.refresh();
  await browser.waitUntil(
    async () => {
      try {
        const old = await browser.execute(() => document.documentElement.dataset.e2eMark !== undefined);
        return !old && (await browser.execute(appMounted));
      } catch {
        // A script sent while the page unloads fails.
        return false;
      }
    },
    { timeout: SLOW_MS, timeoutMsg: "the page did not reload" },
  );
}

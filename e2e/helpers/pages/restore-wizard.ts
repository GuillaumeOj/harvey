// The restore wizard, opened from Réglages › Sauvegarde.

import { $, browser } from "@wdio/globals";
import { byRole, byRoleAndValue, byRoleStartingWith, within } from "../../support/selectors.ts";
import { label, labelPrefix } from "./labels.ts";
import { gone, press, SLOW_MS, shown } from "./ui.ts";

const heading = (name: string) => byRole("heading", name);
const next = () => press(byRole("button", label("settings.backup.restore.continue")));
const BACKUPS = byRole("radiogroup", label("settings.backup.restore.choose.list_label"));

/** Opens the wizard on its list of backups. */
export async function openRestoreWizard(): Promise<void> {
  // The status card's button comes first; the rows of the list name theirs by their date.
  await press(byRole("button", label("settings.backup.restore.open")));
  await shown(heading(label("settings.backup.restore.choose.title")));
}

/** `fileName`: in the backup folder. The list shows the minute only, which several backups can share. */
export async function chooseBackup(fileName: string): Promise<void> {
  const radio = within(BACKUPS, byRoleAndValue("radio", fileName));
  await shown(radio, SLOW_MS);
  await press(radio);
  await browser.waitUntil(async () => (await $(radio).getAttribute("aria-checked")) === "true", {
    timeoutMsg: `the backup ${fileName} did not get chosen`,
  });
}

/** The wizard ignores a click that comes less than 500 ms after the confirmation: clicks until it is taken. */
async function confirmRestore(): Promise<void> {
  const title = heading(label("settings.backup.restore.confirm.title"));
  await shown(title);
  await browser.waitUntil(
    async () => {
      const button = $(byRole("button", label("settings.backup.restore.confirm.action")));
      // It may go between the two calls.
      if (await button.isExisting()) await button.click().catch(() => undefined);
      return !(await $(title).isExisting());
    },
    { timeoutMsg: "the confirmation of the restore stayed open" },
  );
}

/** From the chosen backup to the done screen, then closes the wizard. */
export async function restoreChosenBackup(): Promise<void> {
  await next();
  await shown(byRoleStartingWith("heading", labelPrefix("settings.backup.restore.preview.title")), SLOW_MS);
  await next();
  await confirmRestore();
  const done = heading(label("settings.backup.restore.done.title"));
  await shown(done, SLOW_MS);
  await press(byRole("button", label("a11y.close")));
  await gone(done);
}

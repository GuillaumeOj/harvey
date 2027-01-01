// Réglages › Sauvegarde. The settings window is the current one (`settings-window.ts`).

import { $$, browser } from "@wdio/globals";
import { byRole, byRoleStartingWith, byText, byTextStartingWith } from "../../support/selectors.ts";
import { label, labelPrefix } from "./labels.ts";
import { gone, keepRecoveryKey, press, SLOW_MS, shown } from "./ui.ts";

/** One « Restaurer… » per backup of the list, which shows the 5 newest. */
const ROW_BUTTONS = byRoleStartingWith("button", labelPrefix("settings.backup.restore.open_label"));

/** `folderName`: the base name of the folder the panel answers. */
export async function chooseBackupFolder(folderName: string): Promise<void> {
  await press(byRole("button", label("backup.folder.other.button")));
  await shown(byText(folderName));
}

export async function confirmRecoveryKey(): Promise<void> {
  await press(byRole("button", label("backup.key.show")));
  await shown(byRole("heading", label("backup.key.title")));
  await keepRecoveryKey();
  await press(byRole("button", label("backup.key.confirm")));
  await shown(byTextStartingWith(labelPrefix("settings.backup.key.confirmed.title")), SLOW_MS);
}

export async function backupCount(): Promise<number> {
  return (await $$(ROW_BUTTONS).getElements()).length;
}

/** Waits until the list holds `count` backups and none is running. */
export async function waitForBackups(count: number): Promise<void> {
  await browser.waitUntil(async () => (await backupCount()) >= count, {
    timeout: SLOW_MS,
    timeoutMsg: `the list did not reach ${count} backup(s)`,
  });
  await gone(byText(label("backup.running")), SLOW_MS);
}

/** « Sauvegarder maintenant », until the new backup is first in the list. Fewer than 5 backups before. */
export async function backUpNow(): Promise<void> {
  const before = await backupCount();
  if (before >= 5) throw new Error("the list is full: a new backup would not be seen");
  await press(byRole("button", label("backup.now")));
  await waitForBackups(before + 1);
}

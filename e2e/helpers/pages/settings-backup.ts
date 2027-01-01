// Réglages › Sauvegarde. The settings window is the current one (`settings-window.ts`).

import { $, $$, browser } from "@wdio/globals";
import {
  byRole,
  byRoleLabelledBy,
  byRoleStartingWith,
  byText,
  byTextStartingWith,
  within,
} from "../../support/selectors.ts";
import { label, labelPrefix } from "./labels.ts";
import { keepRecoveryKey, pickOtherFolder, press, SLOW_MS, shown } from "./ui.ts";

/** One « Restaurer… » per backup of the list, which shows the 5 newest. */
const ROW_BUTTONS = byRoleStartingWith("button", labelPrefix("settings.backup.restore.open_label"));
/** « Clé de secours ». « État » has an « Afficher la clé… » too, while the key is not confirmed. */
const KEY_GROUP = byRoleLabelledBy("group", label("settings.backup.key.title"));
const NOW_BUTTON = byRole("button", label("backup.now"));
/** « Clé conservée le … ». */
const KEY_CONFIRMED = byTextStartingWith(labelPrefix("settings.backup.key.confirmed.title"));

export { pickOtherFolder as chooseBackupFolder };

export async function confirmRecoveryKey(): Promise<void> {
  await press(within(KEY_GROUP, byRole("button", label("backup.key.show"))));
  await shown(byRole("heading", label("backup.key.title")));
  await keepRecoveryKey();
  await press(byRole("button", label("backup.key.confirm")));
  await shown(KEY_CONFIRMED, SLOW_MS);
}

/** The folder, the encryption and the kept key, as the section states them. */
export async function backupSummaryShown(folderName: string): Promise<void> {
  await shown(byText(folderName), SLOW_MS);
  await shown(byText(label("backup.encrypted")));
  await shown(KEY_CONFIRMED);
}

export async function backupCount(): Promise<number> {
  return (await $$(ROW_BUTTONS).getElements()).length;
}

/** The list has been read: until then it holds no row, like an empty one. */
async function listRead(): Promise<void> {
  await browser.waitUntil(
    async () => (await backupCount()) > 0 || (await $(byText(label("settings.backup.list.empty"))).isExisting()),
    { timeout: SLOW_MS, timeoutMsg: "the list of backups was not read" },
  );
}

/** No backup runs: « Sauvegarder maintenant » takes a click. The progress line comes only after a delay. */
async function idle(): Promise<void> {
  await browser.waitUntil(
    async () => {
      const button = $(NOW_BUTTON);
      return (await button.isExisting()) && (await button.getAttribute("aria-disabled")) !== "true";
    },
    { timeout: SLOW_MS, timeoutMsg: "a backup was still running" },
  );
}

/** Waits until the list holds `count` backups and none is running. */
export async function waitForBackups(count: number): Promise<void> {
  await browser.waitUntil(async () => (await backupCount()) >= count, {
    timeout: SLOW_MS,
    timeoutMsg: `the list did not reach ${count} backup(s)`,
  });
  await idle();
}

/** « Sauvegarder maintenant », until the new backup is first in the list. Fewer than 5 backups before. */
export async function backUpNow(): Promise<void> {
  // Counted once no backup runs, or one that ends meanwhile would pass for the new one.
  await listRead();
  await idle();
  const before = await backupCount();
  if (before >= 5) throw new Error("the list is full: a new backup would not be seen");
  await press(NOW_BUTTON);
  await waitForBackups(before + 1);
}

// The restore wizard, opened from Réglages › Sauvegarde.

import { $$ } from "@wdio/globals";
import { byEveryRole, byRole, byRoleStartingWith, within } from "../../support/selectors.ts";
import { label, labelPrefix } from "./labels.ts";
import { gone, press, SLOW_MS, shown } from "./ui.ts";

const heading = (name: string) => byRole("heading", name);
const next = () => press(byRole("button", label("settings.backup.restore.continue")));
/** The wizard's own radios: Réglages › Sauvegarde has others behind the dialog, the export format. */
const BACKUPS = within(byRole("radiogroup", label("settings.backup.restore.choose.list_label")), byEveryRole("radio"));

/** Opens the wizard on its list of backups. */
export async function openRestoreWizard(): Promise<void> {
  // The status card's button comes first; the rows of the list name theirs by their date.
  await press(byRole("button", label("settings.backup.restore.open")));
  await shown(heading(label("settings.backup.restore.choose.title")));
}

/** `position`: in the wizard's list, newest first. */
export async function chooseBackup(position: number): Promise<void> {
  await shown(BACKUPS, SLOW_MS);
  const radio = (await $$(BACKUPS).getElements())[position];
  if (!radio) throw new Error(`no backup at position ${position}`);
  await radio.click();
}

/** From the chosen backup to the done screen, then closes the wizard. */
export async function restoreChosenBackup(): Promise<void> {
  await next();
  await shown(byRoleStartingWith("heading", labelPrefix("settings.backup.restore.preview.title")), SLOW_MS);
  await next();
  await shown(heading(label("settings.backup.restore.confirm.title")));
  await press(byRole("button", label("settings.backup.restore.confirm.action")));
  const done = heading(label("settings.backup.restore.done.title"));
  await shown(done, SLOW_MS);
  await press(byRole("button", label("a11y.close")));
  await gone(done);
}

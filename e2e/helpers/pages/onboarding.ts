// The first run, step by step. `support/onboarding.ts` keeps `onStep` and `skipOnboarding`.

import { browser } from "@wdio/globals";
import { onStep } from "../../support/onboarding.ts";
import { byRole, byText } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { fill, keepRecoveryKey, pickOtherFolder, press, RECOVERY_KEY_PREFIX, SLOW_MS, shown } from "./ui.ts";

export const continueStep = () => press(byRole("button", label("onboarding.action.continue")));
export const finishOnboarding = () => press(byRole("button", label("onboarding.action.start")));

export async function passWelcome(): Promise<void> {
  await onStep(label("onboarding.welcome.title"));
  await continueStep();
}

/** The numbering step, with the preset of a new install kept; `continueStep` saves it. */
export const onNumberingStep = () => onStep(label("onboarding.step.numbering.label"));

/** The last screen when no step was skipped. */
export const onAllDoneStep = () => onStep(label("onboarding.done.title.complete"));

/** Whether a recovery key is anywhere in the document. A boolean only, so that a failure never prints the key. */
export function recoveryKeyOnPage(): Promise<boolean> {
  return browser.execute((prefix) => {
    const fields = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
    return [document.documentElement.textContent ?? "", ...fields.map((field) => field.value)].some((text) =>
      text.includes(prefix),
    );
  }, RECOVERY_KEY_PREFIX);
}

export interface FirmProfile {
  readonly name: string;
  readonly addressLine1: string;
  readonly postalCode: string;
  readonly city: string;
  readonly siren: string;
  readonly bar: string;
}

/** Fills the « Profil du cabinet » step; `continueStep` saves it. */
export async function fillFirmProfile(profile: FirmProfile): Promise<void> {
  await onStep(label("firm.onboarding.title"));
  await fill(label("firm.field.name"), profile.name);
  await fill(label("firm.field.address_line1"), profile.addressLine1);
  await fill(label("firm.field.postal_code"), profile.postalCode);
  await fill(label("firm.field.city"), profile.city);
  await fill(label("firm.field.siren"), profile.siren);
  await fill(label("firm.field.bar"), profile.bar);
}

/** Picks the folder of the backup step and waits for the first backup. `folderName`: the base name of the folder. */
export async function chooseBackupFolder(folderName: string): Promise<void> {
  await onStep(label("onboarding.backup.folder.title"));
  await pickOtherFolder(folderName);
  await shown(byText(label("onboarding.backup.first.done")), SLOW_MS);
}

/** The second screen of the backup step: the box ticked; `continueStep` confirms the key. */
export async function keepKey(): Promise<void> {
  await onStep(label("backup.key.title"));
  await keepRecoveryKey();
}

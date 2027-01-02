// What every page object does: wait for what the screen shows, then act. Never a pause.

import { $, browser } from "@wdio/globals";
import { byField, byRole, byText } from "../../support/selectors.ts";
import { label } from "./labels.ts";

/** For what waits on the disk (a backup, a restore, a new window), or draws a long text. */
export const SLOW_MS = 30_000;

export async function shown(selector: string, timeout?: number): Promise<void> {
  await $(selector).waitForDisplayed(timeout === undefined ? {} : { timeout });
}

export async function gone(selector: string): Promise<void> {
  await $(selector).waitForExist({ reverse: true });
}

/** Clicks once the control is there and takes clicks: the UI's busy buttons stay enabled, with `aria-disabled`. */
export async function press(selector: string): Promise<void> {
  const element = $(selector);
  await element.waitForDisplayed();
  await browser.waitUntil(
    async () => (await element.isEnabled()) && (await element.getAttribute("aria-disabled")) !== "true",
    { timeoutMsg: `${selector} stayed disabled` },
  );
  await element.click();
}

/** Waits until a box or a radio is checked: by `aria-checked`, or as a native input, which has no such attribute. */
export async function checked(selector: string): Promise<void> {
  await shown(selector);
  await browser.waitUntil(
    async () => {
      const state = await $(selector).getAttribute("aria-checked");
      return state === null ? $(selector).isSelected() : state === "true";
    },
    { timeoutMsg: `${selector} did not get checked` },
  );
}

/** Clicks a box or a radio once, and waits until it is checked. */
export async function check(selector: string): Promise<void> {
  await press(selector);
  await checked(selector);
}

/**
 * Sends a key to a control. The plugin's click is `element.click()`, with no `pointerdown`: a menu that opens on it
 * (Radix `DropdownMenu`) opens from the keyboard instead.
 */
export async function pressKey(selector: string, key: string): Promise<void> {
  await shown(selector);
  await $(selector).addValue(key);
}

/** The modal on screen: a confirmation is an `alertdialog`. */
export const MODAL = '//*[@role="dialog"]';

/** The control of a label. Under a modal, only the modal's: the page behind may have a field of the same name. */
export const currentField = (field: string) => `${byField(field)}[ancestor::*[@role="dialog"] or not(${MODAL})]`;

/** `fill` for a control that no `<label>` names, e.g. one with an `aria-label`. */
export async function fillControl(selector: string, value: string): Promise<void> {
  await shown(selector);
  await $(selector).waitForEnabled();
  await $(selector).setValue(value);
}

export const fill = (field: string, value: string) => fillControl(currentField(field), value);

export async function fieldValue(field: string): Promise<string> {
  const control = currentField(field);
  await shown(control);
  return $(control).getValue();
}

/** What every recovery key starts with. */
export const RECOVERY_KEY_PREFIX = "AGE-SECRET-KEY-";

/** The recovery key on screen, then its box ticked. */
export async function keepRecoveryKey(): Promise<void> {
  const block = $(byRole("group", label("backup.key.block_label")));
  await browser.waitUntil(async () => (await block.getText()).includes(RECOVERY_KEY_PREFIX), {
    timeout: SLOW_MS,
    timeoutMsg: "the recovery key did not show",
  });
  await check(byField(label("backup.key.checkbox")));
}

/** « Choisir un dossier… », until the folder shows. `folderName`: the base name of the folder the panel answers. */
export async function pickOtherFolder(folderName: string): Promise<void> {
  await press(byRole("button", label("backup.folder.other.button")));
  await shown(byText(folderName), SLOW_MS);
}

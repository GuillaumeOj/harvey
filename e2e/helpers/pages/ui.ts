// What every page object does: wait for what the screen shows, then act. Never a pause.

import { $, browser } from "@wdio/globals";
import { byEveryRole, byField, byRole } from "../../support/selectors.ts";
import { label } from "./labels.ts";

/** For what waits on the disk: a backup, a restore, a new window. */
export const SLOW_MS = 30_000;

export async function shown(selector: string, timeout?: number): Promise<void> {
  await $(selector).waitForDisplayed(timeout === undefined ? {} : { timeout });
}

export async function gone(selector: string, timeout?: number): Promise<void> {
  await $(selector).waitForExist({ reverse: true, ...(timeout !== undefined && { timeout }) });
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

/**
 * Sends a key to a control. The plugin's click is `element.click()`, with no `pointerdown`: a menu that opens on it
 * (Radix `DropdownMenu`) opens from the keyboard instead.
 */
export async function pressKey(selector: string, key: string): Promise<void> {
  await shown(selector);
  await $(selector).addValue(key);
}

export async function fill(field: string, value: string): Promise<void> {
  await shown(byField(field));
  await $(byField(field)).setValue(value);
}

export async function fieldValue(field: string): Promise<string> {
  await shown(byField(field));
  return $(byField(field)).getValue();
}

/** The recovery key on screen, then its box ticked. */
export async function keepRecoveryKey(): Promise<void> {
  const block = $(byRole("group", label("backup.key.block_label")));
  await browser.waitUntil(async () => (await block.getText()).includes("AGE-SECRET-KEY-"), {
    timeout: SLOW_MS,
    timeoutMsg: "the recovery key did not show",
  });
  const box = byField(label("backup.key.checkbox"));
  await press(box);
  await shown(`${byEveryRole("checkbox")}[@aria-checked="true"]`);
}

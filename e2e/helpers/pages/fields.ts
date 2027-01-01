// The fields that need more than `fill`: the lists and the search fields, in the modal on screen or else on the page.

import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { byRoleShowing, within } from "../../support/selectors.ts";
import { currentField, fill, gone, press, pressKey } from "./ui.ts";

const LISTBOX = '//*[@role="listbox"]';

const pick = async (option: string) => {
  await press(within(LISTBOX, byRoleShowing("option", option)));
  await gone(LISTBOX);
};

/** Chooses in a list (Radix `Select`), and waits until the field shows the choice: not for one that opens a dialog. */
export async function chooseOption(field: string, option: string): Promise<void> {
  const list = currentField(field);
  // Disabled as long as its options are not read.
  await $(list).waitForEnabled();
  await pressKey(list, Key.ArrowDown);
  await pick(option);
  await browser.waitUntil(async () => (await $(list).getText()).trim() === option, {
    timeoutMsg: `« ${field} » does not show « ${option} »`,
  });
}

/** Types in a search field (`Combobox`) and takes the option that shows exactly `option`. */
export async function searchAndChoose(field: string, text: string, option: string): Promise<void> {
  await fill(field, text);
  await pick(option);
}

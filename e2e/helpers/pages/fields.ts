// The fields of a form, in the modal on screen or else on the page: a field of the page can have the same label as one of
// the modal over it (« Nom », « N° de TVA »).

import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { byField, byRoleContaining, within } from "../../support/selectors.ts";
import { gone, press, pressKey, shown } from "./ui.ts";

const LISTBOX = '//*[@role="listbox"]';

/** The control of a label, looked for in the modal only while there is one. */
export const currentField = (field: string) =>
  `${byField(field)}[ancestor::*[@role="dialog"] or not(//*[@role="dialog"])]`;

export async function fillField(field: string, value: string): Promise<void> {
  await shown(currentField(field));
  await $(currentField(field)).setValue(value);
}

const pick = async (option: string) => {
  await press(within(LISTBOX, byRoleContaining("option", option)));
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
  await fillField(field, text);
  await pick(option);
}

// Réglages › Listes de choix. The settings window is the current one (`settings-window.ts`), wide enough for the table to
// have all its columns: in a narrow one, the delete button goes in a menu.

import { $ } from "@wdio/globals";
import { Key } from "webdriverio";
import { byRole, having, within } from "../../support/selectors.ts";
import { chooseOption } from "./fields.ts";
import { type LabelKey, label } from "./labels.ts";
import { fillControl, gone, press, pressKey, shown } from "./ui.ts";

export type List = "matter_status" | "practice_area";

const GRID = '//*[@role="grid"]';
/** The add row, under the table. Its button has the same name, and is there when the row is not. */
const ADD_ROW = byRole("group", label("ref.add.button"));
const DIALOG = '//*[@role="alertdialog" or @role="dialog"]';

/** The value's name is a button, which renames it. */
const nameButton = (value: string) => byRole("button", value);
/** By that button: the column « Équivaut à », or the header, can show the same word. */
const row = (value: string) => having(within(GRID, '//*[@role="row"]'), nameButton(value));

export async function chooseList(list: List): Promise<void> {
  const name = label(`ref.list.${list}`);
  await chooseOption(label("ref.chooser.label"), name);
  await shown(`${byRole("grid", label("ref.grid.label", { list: name }))}[not(@aria-busy="true")]`);
}

/** With the colour and, for a status, the meaning that the row proposes. Ends with the add row closed. */
export async function addValue(value: { readonly label: string; readonly code?: string }): Promise<void> {
  await press(byRole("button", label("ref.add.button")));
  await fillControl(within(ADD_ROW, byRole("textbox", label("ref.add.label"))), value.label);
  if (value.code !== undefined) {
    await fillControl(within(ADD_ROW, byRole("textbox", label("ref.add.code"))), value.code);
  }
  await press(within(ADD_ROW, byRole("button", label("ref.add.submit"))));
  await valueShown(value.label, value.code);
  // It stays open, emptied, for the next value.
  await press(within(ADD_ROW, byRole("button", label("ref.add.cancel"))));
  await gone(ADD_ROW);
}

export async function renameValue(from: string, to: string): Promise<void> {
  const field = within(GRID, byRole("textbox", label("ref.label.edit")));
  await press(within(row(from), nameButton(from)));
  await fillControl(field, to);
  await pressKey(field, Key.Enter);
  // The field gives way to the name once it is saved.
  await valueShown(to);
}

/** `code`: of a practice area. */
export async function valueShown(value: string, code?: string): Promise<void> {
  await shown(row(value));
  if (code !== undefined) await shown(within(row(value), byRole("button", `${label("ref.code.edit")} ${code}`)));
}

/** The delete button is disabled and says why; a click on it opens no dialog, and the value is still there. */
export async function deletionRefused(value: string, reason: LabelKey): Promise<void> {
  const button = within(row(value), byRole("button", label("ref.delete.button", { label: value })));
  await shown(`${button}[@aria-disabled="true"]`);
  const description = await $(button).getAttribute("aria-describedby");
  const said = (await $(`//*[@id="${description}"]`).getText()).trim();
  if (said !== label(reason)) throw new Error(`the delete button of « ${value} » says « ${said} »`);
  // Not `press`, which waits for a button that takes clicks. A dialog would be there as soon as the click returns.
  await $(button).click();
  if (await $(DIALOG).isExisting()) throw new Error(`a click on the delete button of « ${value} » opened a dialog`);
  await valueShown(value);
}

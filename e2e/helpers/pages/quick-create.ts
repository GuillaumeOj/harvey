// The modals with a form: creations, « Ajouter un rattachement », « Profil de facturation », « Marquer comme perdu ».

import { $, browser } from "@wdio/globals";
import { byRole, byRoleLabelledBy, within } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { currentField, gone, MODAL, press, shown } from "./ui.ts";

const titled = (title: string) => byRoleLabelledBy("dialog", title);

/** A button of the modal on screen: the page behind may have one of the same name. */
export const modalButton = (name: string) => within(MODAL, byRole("button", name));

export const modalShown = (title: string) => shown(titled(title));
export const modalClosed = (title: string) => gone(titled(title));

/** Clicks only: the modal stays open when the form is refused. */
export const submitModal = (button: string) => press(modalButton(button));

/** « Annuler », then « Abandonner » if the modal asks about what was typed. */
export async function cancelModal(title: string): Promise<void> {
  const question = byRoleLabelledBy("alertdialog", label("quick_create.discard.title"));
  await press(within(titled(title), byRole("button", label("quick_create.cancel"))));
  await browser.waitUntil(async () => (await $(question).isExisting()) || !(await $(titled(title)).isExisting()), {
    timeoutMsg: `« ${title} » neither closed nor asked about what was typed`,
  });
  if (await $(question).isExisting()) {
    await press(within(question, byRole("button", label("quick_create.discard.confirm"))));
  }
  await modalClosed(title);
}

/** The message under a field of the modal on screen, or of the page when there is none. */
export async function fieldError(field: string): Promise<string> {
  const control = currentField(field);
  await shown(control);
  // In two steps: one xpath for both is looked up again for each element of the page.
  const message = `//*[@id="${await $(control).getAttribute("id")}-error"]`;
  await shown(message);
  // « Erreur : » is there for a screen reader.
  return (await $(message).getText()).replace(label("form.error_prefix"), "").trim();
}

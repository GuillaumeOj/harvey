// The client or prospect record: « Fiche client » on a contact's page, and the page of the record itself.

import { $, browser } from "@wdio/globals";
import { byRole, byRoleLabelledBy, byText, byTextStartingWith, within } from "../../support/selectors.ts";
import type { Person } from "./contacts.ts";
import { chooseOption } from "./fields.ts";
import { label } from "./labels.ts";
import { modalButton, modalClosed, modalShown, submitModal } from "./quick-create.ts";
import { recordPageShown } from "./record-page.ts";
import { goTo } from "./sidebar.ts";
import { fieldValue, fill, press, shown } from "./ui.ts";

export type Stage = "client" | "prospect";

/** From the modal filled in to the page of the new record. */
async function create(title: string): Promise<string> {
  await submitModal(label("quick_create.submit"));
  await modalClosed(title);
  return recordPageShown("clients");
}

/** From the page of a company that has its SIREN. Ends on the client's page; returns the client's id. */
export async function makeClient({ vatNumber }: { readonly vatNumber: string }): Promise<string> {
  const title = label("empty.clients.action");
  await press(byRole("button", label("clients.record.make_client")));
  await modalShown(title);
  await fill(label("contacts.field.vat_number"), vatNumber);
  return create(title);
}

/** « Nouveau prospect », with a person created in the same modal. Ends on the prospect's page; returns its id. */
export async function createProspectWithNewPerson(person: Person): Promise<string> {
  const title = label("empty.prospects.action");
  await goTo("nav.prospects");
  await press(byRole("button", title));
  await modalShown(title);
  await press(modalButton(label("empty.personnes.action")));
  await fill(label("contacts.field.name"), person.lastName);
  await fill(label("contacts.field.first_name"), person.firstName);
  return create(title);
}

/** « Fiche client » on the page of a person or a company. */
export async function clientRecordShown(stage: Stage, status: string): Promise<void> {
  const card = byRoleLabelledBy("group", label("clients.record.title"));
  await shown(within(card, byText(label(`clients.stage.${stage}`))));
  await shown(within(card, byText(status)));
}

/** The header of the record's page, which shows what is saved; « Statut » under it shows a choice before it is. */
export async function recordStatusShown(stage: Stage, status: string): Promise<void> {
  // « Client · Société »
  await shown(within("//header", byTextStartingWith(`${label(`clients.stage.${stage}`)} · `)));
  await shown(within("//header", byText(status)));
}

/** « Statut » on the record's page, until it is saved. Not for « Perdu », which asks for a reason first. */
export async function changeRecordStatus(status: string): Promise<void> {
  await chooseOption(label("clients.field.status"), status);
  await shown(within("//header", byText(status)));
}

/** The date after « Converti le », which only a converted client has. */
export async function convertedOn(): Promise<string> {
  const date = `${byText(label("clients.field.converted_at"))}/following-sibling::*`;
  await shown(date);
  return (await $(date).getText()).trim();
}

/** « Convertir en client » on a prospect whose billing numbers are missing: ends on the billing dialog. */
export async function openConversion(): Promise<void> {
  await press(byRole("button", label("clients.action.convert")));
  await modalShown(label("clients.billing.title"));
}

/** Waits until the billing dialog shows `siren`, given without spaces: it follows what is saved elsewhere. */
export async function billingSirenShown(siren: string): Promise<void> {
  await browser.waitUntil(async () => (await fieldValue(label("firm.field.siren"))).replace(/\s/gu, "") === siren, {
    timeoutMsg: `the billing dialog does not show the SIREN ${siren}`,
  });
}

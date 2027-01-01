// The affiliations, on the page of a person or of a company.

import { $ } from "@wdio/globals";
import { byRole, byRoleShowing } from "../../support/selectors.ts";
import { chooseOption, currentField, fillField, searchAndChoose } from "./fields.ts";
import { label } from "./labels.ts";
import { modalClosed, modalShown, submitModal } from "./quick-create.ts";
import { press, shown } from "./ui.ts";

interface Affiliation {
  /** The other side as its page names it: « Éléonore Test », « Atelier Test Dupré ». */
  readonly other: string;
  readonly role: string;
}

/** `startDate` as typed: « 01/03/2024 ». */
export async function addAffiliation({
  other,
  role,
  startDate,
}: Affiliation & { readonly startDate?: string }): Promise<void> {
  const title = label("contacts.affiliation.add");
  await press(byRole("button", title));
  await modalShown(title);
  const person = label("contacts.affiliation.field.person");
  const onCompanyPage = await $(currentField(person)).isExisting();
  await searchAndChoose(onCompanyPage ? person : label("contacts.affiliation.field.company"), other, other);
  await chooseOption(label("contacts.affiliation.field.role"), role);
  if (startDate !== undefined) await fillField(label("contacts.affiliation.field.start_date"), startDate);
  await submitModal(label("contacts.affiliation.submit_add"));
  await modalClosed(title);
  await affiliationShown({ other, role });
}

/** `period` as shown: `label("contacts.affiliation.since", { date: "01/03/2024" })`. */
export async function affiliationShown({
  other,
  role,
  period,
}: Affiliation & { readonly period?: string }): Promise<void> {
  await shown(byRoleShowing("listitem", other, role, ...(period === undefined ? [] : [period])));
}

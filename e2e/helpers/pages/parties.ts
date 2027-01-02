// The « Parties » tab of a matter (`openMatterTab`).

import { byRole, byRoleShowing } from "../../support/selectors.ts";
import { chooseOption, searchAndChoose } from "./fields.ts";
import { label } from "./labels.ts";
import { modalClosed, modalShown, submitModal } from "./quick-create.ts";
import { check, currentField, fill, press, shown } from "./ui.ts";

export type Party = {
  readonly role: string;
  readonly court?: string;
  readonly caseNumber?: string;
} & ({ readonly company: string } | { readonly freeName: string });

const TITLE = label("matters.party.add");
export const ADD_PARTY = byRole("button", TITLE);

/** By its role: « Société » is also the label of the search field. */
const kind = (name: string) => `${currentField(name)}[@role="radio"]`;

/** A company that exists, or a free name. Ends with the party in the list. */
export async function addParty(party: Party): Promise<void> {
  await press(ADD_PARTY);
  await modalShown(TITLE);
  if ("company" in party) {
    const company = label("contacts.affiliation.field.company");
    await check(kind(company));
    await searchAndChoose(company, party.company, party.company);
  } else {
    await check(kind(label("matters.party.kind.free")));
    await fill(label("contacts.field.name"), party.freeName);
  }
  await chooseOption(label("contacts.affiliation.field.role"), party.role);
  if (party.court !== undefined) await fill(label("matters.party.court"), party.court);
  if (party.caseNumber !== undefined) await fill(label("matters.party.case_number"), party.caseNumber);
  await submitModal(label("contacts.affiliation.submit_add"));
  await modalClosed(TITLE);
  await partyShown(party);
}

/** One line of the list shows all that `party` gives. */
export async function partyShown(party: Party): Promise<void> {
  const name = "company" in party ? party.company : party.freeName;
  // One text on the screen: « Tribunal judiciaire · RG 24/00123 ».
  const procedure = [
    party.court,
    party.caseNumber && label("matters.party.case_number_line", { number: party.caseNumber }),
  ].filter(Boolean);
  await shown(byRoleShowing("listitem", name, party.role, ...(procedure.length > 0 ? [procedure.join(" · ")] : [])));
}

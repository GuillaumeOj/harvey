// Personnes and Sociétés, in the main window.

import { Key } from "webdriverio";
import { byField, byRole, byRoleContaining } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { fill, gone, press, pressKey, shown } from "./ui.ts";

export interface Person {
  readonly lastName: string;
  readonly firstName: string;
}

const heading = (name: string) => byRole("heading", name);
/** As the record's page names them, and as the list does. */
const pageName = ({ firstName, lastName }: Person) => `${firstName} ${lastName}`;
const rowName = ({ firstName, lastName }: Person) => `${lastName} ${firstName}`;

/** The row of a person (last name first) or of a company in its list. */
export const personRow = (person: Person) => byRoleContaining("row", rowName(person));
export const companyRow = (name: string) => byRoleContaining("row", name);

async function goToList(title: "nav.personnes" | "nav.societes"): Promise<void> {
  await press(byRole("link", label(title)));
  await shown(heading(label(title)));
}

export const goToPersons = () => goToList("nav.personnes");
export const goToCompanies = () => goToList("nav.societes");

/** Ends on the new person's page. */
export async function createPerson(person: Person): Promise<void> {
  await goToPersons();
  await press(byRole("button", label("empty.personnes.action")));
  await fill(label("contacts.field.name"), person.lastName);
  await fill(label("contacts.field.first_name"), person.firstName);
  await press(byRole("button", label("quick_create.submit")));
  await shown(heading(pageName(person)));
}

/** Ends on the new company's page. */
export async function createCompany(name: string): Promise<void> {
  await goToCompanies();
  await press(byRole("button", label("empty.societes.action")));
  await fill(label("contacts.field.name"), name);
  await press(byRole("button", label("quick_create.submit")));
  await shown(heading(name));
}

/** Deletes the record from its page, and ends on the list without it. */
export async function deletePerson(person: Person): Promise<void> {
  await goToPersons();
  await press(personRow(person));
  await shown(heading(pageName(person)));
  await pressKey(byRole("button", label("contacts.person.actions")), Key.ArrowDown);
  await press(byRole("menuitem", label("contacts.action.delete")));
  await press(byRole("button", label("confirm.delete_forever")));
  await shown(heading(label("nav.personnes")));
  await gone(personRow(person));
}

/** Edits the name on the company's page, which saves it. */
export async function renameCompany(name: string, newName: string): Promise<void> {
  await goToCompanies();
  await press(companyRow(name));
  await shown(heading(name));
  await fill(label("contacts.field.name"), newName);
  await pressKey(byField(label("contacts.field.name")), Key.Enter);
  await shown(heading(newName));
}

// The table of a list: Personnes, Sociétés, Clients, Prospects.

import { byRole, byRoleShowing } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { recordPageShown } from "./record-page.ts";
import { gone, press, shown } from "./ui.ts";

const EMPTY_TITLES = [
  "empty.personnes.title",
  "empty.societes.title",
  "empty.clients.title",
  "empty.prospects.title",
] as const;

/** In place of a list that has no record at all. */
export const EMPTY_LIST = EMPTY_TITLES.map((title) => byRole("heading", label(title))).join(" | ");

/** The table has its rows, or there is no record for it to show. */
export const TABLE_LOADED = `//*[@role="grid" and not(@aria-busy="true")] | ${EMPTY_LIST}`;

/** The row of `name` shows each of `cells`: a status, « Société », « 123 456 782 ». A list names a person last name first. */
export async function rowShown(name: string, cells: readonly string[] = []): Promise<void> {
  await shown(byRoleShowing("row", name, ...cells));
}

export async function rowGone(name: string): Promise<void> {
  await shown(TABLE_LOADED);
  await gone(byRoleShowing("row", name));
}

/** Ends on the record's page. */
export async function openRow(name: string): Promise<void> {
  await press(byRoleShowing("row", name));
  await recordPageShown();
}

// The page of a record: a person, a company, a client or a prospect.

import { $, browser } from "@wdio/globals";
import { byRole } from "../../support/selectors.ts";
import { label } from "./labels.ts";

export type Section = "personnes" | "societes" | "clients";

/** The address changes before the page does: until then the title is that of the list, as a table, a board or empty. */
const OTHER_TITLES = [
  label("nav.personnes"),
  label("nav.societes"),
  label("nav.clients"),
  label("nav.prospects"),
  label("contacts.loading"),
];
/** Only on the page of a client or a prospect, whose title is also that of its contact's page. */
const CLIENT_TABS = byRole("tablist", label("clients.tabs.label"));

/** Waits for the page of a record, one of `section` when it is given, and until it is read. Returns the record's id. */
export async function recordPageShown(section?: Section): Promise<string> {
  let id: string | undefined;
  await browser.waitUntil(
    async () => {
      const hash = await browser.execute(() => window.location.hash);
      const [, shownSection, shownId] = /^#\/(personnes|societes|clients)\/([0-9a-f-]{36})$/.exec(hash) ?? [];
      if (shownId === undefined || (section !== undefined && shownSection !== section)) return false;
      const title = $("//h1");
      if (!(await title.isExisting()) || OTHER_TITLES.includes((await title.getText()).trim())) return false;
      if ((await $(CLIENT_TABS).isExisting()) !== (shownSection === "clients")) return false;
      id = shownId;
      return true;
    },
    { timeoutMsg: `the page of a record${section ? ` of « ${section} »` : ""} did not show` },
  );
  return id as unknown as string;
}

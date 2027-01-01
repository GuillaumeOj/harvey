// The page of a record: a person, a company, a client or a prospect.

import { $, browser } from "@wdio/globals";
import { byRole } from "../../support/selectors.ts";
import { type LabelKey, label } from "./labels.ts";

/** The « … » button of each page, which is there once the record is read, and has the name of its kind. */
const ACTIONS = {
  personnes: ["contacts.person.actions"],
  societes: ["contacts.company.actions"],
  clients: ["clients.actions.client", "clients.actions.prospect"],
} as const satisfies Record<string, readonly LabelKey[]>;

export type Section = keyof typeof ACTIONS;

/** Waits for the page of a record, one of `section` when it is given, and until it is read. Returns the record's id. */
export function recordPageShown(section?: Section): Promise<string> {
  return browser.waitUntil(
    async () => {
      const hash = await browser.execute(() => window.location.hash);
      const [, shownSection, id] = /^#\/(personnes|societes|clients)\/([0-9a-f-]{36})$/.exec(hash) ?? [];
      if (id === undefined || (section !== undefined && shownSection !== section)) return false;
      // The address changes before the page does.
      const actions = ACTIONS[shownSection as Section].map((name) => byRole("button", label(name)));
      return (await $(actions.join(" | ")).isExisting()) && id;
    },
    { timeoutMsg: `the page of a record${section ? ` of « ${section} »` : ""} did not show` },
  );
}

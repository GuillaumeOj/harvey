// The page of a record: a person, a company, a client or a prospect.

import { $, browser } from "@wdio/globals";
import { label } from "./labels.ts";

export type Section = "personnes" | "societes" | "clients";

/** Waits for the page of a record, one of `section` when it is given, and until it is read. Returns the record's id. */
export async function recordPageShown(section?: Section): Promise<string> {
  let id: string | undefined;
  await browser.waitUntil(
    async () => {
      const hash = await browser.execute(() => window.location.hash);
      const [, shownSection, shownId] = /^#\/(personnes|societes|clients)\/([0-9a-f-]{36})$/.exec(hash) ?? [];
      if (shownId === undefined || (section !== undefined && shownSection !== section)) return false;
      // The address changes before the page does: until then the title is that of the list.
      const title = $("//h1");
      if ((await $('//*[@role="grid"]').isExisting()) || !(await title.isExisting())) return false;
      if ((await title.getText()).trim() === label("contacts.loading")) return false;
      id = shownId;
      return true;
    },
    { timeoutMsg: `the page of a record${section ? ` of « ${section} »` : ""} did not show` },
  );
  return id as unknown as string;
}

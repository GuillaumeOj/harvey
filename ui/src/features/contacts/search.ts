/** Persons and companies as the options of a combobox. Live records only (spec #58 decision 23). */
import type { ComboboxSearchResult } from "@/components/ui-kit";
import { commands, unwrap } from "@/lib/ipc";
import { type ContactEntity, personName } from "./keys";

type Search = (query: string, limit: number) => Promise<ComboboxSearchResult>;

export const SEARCH: Record<ContactEntity, Search> = {
  person: async (query, limit) => {
    const { rows, total } = await unwrap(commands.personList({ query, archived: "exclude", limit }));
    const options = rows.map((row) => ({
      value: row.id,
      label: personName(row),
      ...(row.profession && { detail: row.profession }),
    }));
    return { options, more: total > rows.length };
  },
  company: async (query, limit) => {
    const { rows, total } = await unwrap(commands.companyList({ query, archived: "exclude", limit }));
    const options = rows.map((row) => ({
      value: row.id,
      label: row.name,
      ...(row.city && { detail: row.city }),
    }));
    return { options, more: total > rows.length };
  },
};

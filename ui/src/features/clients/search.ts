/** Clients and prospects as the options of a combobox (#73): the client of a matter. */
import type { ClientRow_Serialize, ClientStage } from "@/bindings";
import { ENTITY_ICONS } from "@/components/editor/mentions/entity-icons";
import type { ComboboxOption, ComboboxSearchResult } from "@/components/ui-kit";
import { t } from "@/i18n";
import { commands, unwrap } from "@/lib/ipc";
import { PICKER_LIMIT } from "../contacts/ContactPicker";
import { KIND } from "./kind";

async function find(query: string, limit: number, filter: { stage?: ClientStage; archived: "include" | "exclude" }) {
  const { rows, total } = await unwrap(commands.clientList({ ...filter, query, limit }));
  return { rows, more: total > rows.length };
}

const GROUPS = [
  { stage: "client", heading: "nav.clients" },
  { stage: "prospect", heading: "nav.prospects" },
] as const;

/**
 * The live clients, then the live prospects, each under its heading. The value of an option is
 * `stage:kind:id`, which `clientChoice` reads back.
 */
export async function searchClientChoices(query: string): Promise<ComboboxSearchResult> {
  const groups = await Promise.all(
    GROUPS.map(async ({ stage, heading }) => {
      const { rows, more } = await find(query, PICKER_LIMIT, { stage, archived: "exclude" });
      return {
        more,
        options: rows.map(
          (row): ComboboxOption => ({
            value: `${stage}:${row.kind}:${row.id}`,
            label: row.display_name,
            icon: ENTITY_ICONS[row.kind],
            kind: t(`clients.stage.${stage}`).toLocaleLowerCase("fr"),
            detail: t(KIND[row.kind].label),
            group: t(heading),
          }),
        ),
      };
    }),
  );
  return { options: groups.flatMap((group) => group.options), more: groups.some((group) => group.more) };
}

export function clientChoice({ value, label }: ComboboxOption) {
  const [stage, kind, id] = value.split(":") as [ClientStage, ClientRow_Serialize["kind"], string];
  return { id, name: label, stage, kind };
}

/** Every client and prospect, archived ones included: the « Client » filter of the matters. The value is the id. */
export async function searchAllClients(query: string): Promise<ComboboxSearchResult> {
  const { rows, more } = await find(query, 2 * PICKER_LIMIT, { archived: "include" });
  return {
    more,
    options: rows.map((row) => ({
      value: row.id,
      label: row.display_name,
      icon: ENTITY_ICONS[row.kind],
      detail: t(`clients.stage.${row.stage}`),
      ...(row.archived_at !== null && { pill: t("table.archived.badge") }),
    })),
  };
}

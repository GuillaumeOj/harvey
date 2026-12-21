import { mockIPC } from "@tauri-apps/api/mocks";
import type { AppError, RefColor, RefList, RefSemantic, RefValue_Serialize as RefValue } from "@/bindings";

type Seed = [label: string, extra?: Partial<RefValue>];

let counter = 0;
const id = () => {
  counter += 1;
  return `0190-${counter.toString().padStart(4, "0")}`;
};
const ROTATION: RefColor[] = [
  "bordeaux",
  "rouille",
  "ocre",
  "olive",
  "sauge",
  "pin",
  "ardoise",
  "indigo",
  "prune",
  "taupe",
];

function seed(list: RefList, rows: Seed[]): RefValue[] {
  return rows.map(([label, extra], position) => ({
    id: id(),
    list,
    label,
    code: null,
    color: ROTATION[position % ROTATION.length] as RefColor,
    position,
    semantic: null,
    is_default: position === 0,
    active: true,
    in_use: false,
    ...extra,
  }));
}

const s = (semantic: RefSemantic): Partial<RefValue> => ({ semantic });

/** The lists the tests use, after the seed (`crates/harvey-core/src/reference/seed.rs`, shortened). */
export function seedLists(): Partial<Record<RefList, RefValue[]>> {
  counter = 0;
  return {
    prospect_status: seed("prospect_status", [
      ["Nouveau", s("open")],
      ["Contacté", s("open")],
      ["Rendez-vous fixé", s("open")],
      ["Proposition envoyée", s("open")],
      ["Converti", s("converted")],
      ["Perdu", s("lost")],
    ]),
    invoice_status: seed("invoice_status", [
      ["Brouillon", s("draft")],
      ["Émise", s("issued")],
      ["Payée", s("paid")],
    ]),
    practice_area: seed("practice_area", [
      ["Droit de la famille", { code: "FAM" }],
      ["Droit pénal", { code: "PEN" }],
      ["Droit social", {}],
    ]),
    payment_method: seed("payment_method", [
      ["Virement", { code: "VIR" }],
      ["Espèces", { code: "ESP" }],
    ]),
    activity: seed("activity", [["Rendez-vous"], ["Recherche"], ["Rédaction"], ["Négociation", { in_use: true }]]),
  };
}

export interface RefCall {
  cmd: string;
  args: Record<string, unknown>;
}

/**
 * A small `ReferenceService`: reads and writes `lists` like the backend (append, default switch, reorder, delete).
 * `fail` answers the next call of a command with an error instead; `hold` keeps the next call pending until released.
 */
export function mockRefBackend(lists: Partial<Record<RefList, RefValue[]>>) {
  const calls: RefCall[] = [];
  const failures = new Map<string, AppError[]>();
  const holds = new Map<string, Promise<void>[]>();
  const find = (valueId: string) => {
    for (const values of Object.values(lists)) {
      const value = values?.find((v) => v.id === valueId);
      if (value) return { value, values: values as RefValue[] };
    }
    throw { kind: "not_found" } satisfies AppError;
  };
  const answer = async (cmd: string, args: Record<string, unknown>): Promise<unknown> => {
    const gate = holds.get(cmd)?.shift();
    if (gate) await gate;
    const failure = failures.get(cmd)?.shift();
    if (failure) throw failure;
    switch (cmd) {
      case "ref_list":
        return structuredClone(lists[args.list as RefList] ?? []);
      case "ref_create": {
        const input = args.input as {
          list: RefList;
          label: string;
          color: RefColor;
          semantic: RefSemantic | null;
          code: string | null;
        };
        if (!lists[input.list]) lists[input.list] = [];
        const values = lists[input.list] as RefValue[];
        const created: RefValue = {
          id: id(),
          list: input.list,
          label: input.label,
          code: input.code,
          color: input.color,
          // As the service: after the last position (a delete leaves a gap, positions are not ranks).
          position: values.reduce((max, v) => Math.max(max, v.position + 1), 0),
          semantic: input.semantic,
          is_default: false,
          active: true,
          in_use: false,
        };
        values.push(created);
        return structuredClone(created);
      }
      case "ref_update": {
        const { value, values } = find(args.id as string);
        const patch = args.patch as Partial<RefValue>;
        if (patch.label !== undefined && patch.label !== null) value.label = patch.label;
        if (patch.color) value.color = patch.color;
        if (patch.code !== undefined && patch.code !== null) value.code = patch.code === "" ? null : patch.code;
        if (patch.is_default) for (const v of values) v.is_default = v.id === value.id;
        return structuredClone(value);
      }
      case "ref_reorder": {
        const list = args.list as RefList;
        const ids = args.ids as string[];
        const values = lists[list] ?? [];
        lists[list] = ids.map((x, position) => ({ ...(values.find((v) => v.id === x) as RefValue), position }));
        return structuredClone(lists[list]);
      }
      case "ref_deactivate": {
        const { value } = find(args.id as string);
        value.active = args.active as boolean;
        return structuredClone(value);
      }
      case "ref_delete": {
        const { value, values } = find(args.id as string);
        values.splice(values.indexOf(value), 1);
        return null;
      }
      case "maintenance_status":
        return { active: false };
      default:
        return undefined;
    }
  };
  mockIPC(
    (cmd, args) => {
      if (cmd.startsWith("ref_")) calls.push({ cmd, args: structuredClone(args) as Record<string, unknown> });
      return answer(cmd, (args ?? {}) as Record<string, unknown>);
    },
    { shouldMockEvents: true },
  );
  return {
    calls,
    /** The write calls only (not the reads). */
    writes: () => calls.filter((c) => c.cmd !== "ref_list"),
    fail(cmd: string, error: AppError) {
      failures.set(cmd, [...(failures.get(cmd) ?? []), error]);
    },
    /** The next `cmd` waits; call the returned function to let it answer. */
    hold(cmd: string): () => void {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      holds.set(cmd, [...(holds.get(cmd) ?? []), gate]);
      return () => release();
    },
  };
}

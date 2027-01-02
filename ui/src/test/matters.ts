// A fake backend of the matter and party commands (#70, #71, #73) for the tests of `features/matters`: versions, stale
// writes, and hooks to hold or fail a call.
import { QueryClient } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import type {
  AreaTag_Serialize,
  MatterListFilter_Deserialize,
  MatterParty_Serialize,
  MatterRow_Serialize,
  NumberingPreview_Serialize,
  RefList,
  RefTag_Serialize,
  RefValue_Serialize,
} from "@/bindings";
import { type Client, detailKey, type Matter } from "@/features/contacts/keys";
import { clientRecord } from "./clients";
import { role } from "./contacts";

const STAMP = "2026-12-30T10:00:00.000Z";

const refTag = (id: string, semantic: RefTag_Serialize["semantic"]): RefTag_Serialize => ({
  id,
  label: id,
  color: "indigo",
  semantic,
  active: true,
});

export const areaTag = (id: string, code: string | null = null): AreaTag_Serialize => ({
  id,
  label: id,
  code,
  color: "pin",
  active: true,
});

export function matter(fields: Partial<Matter> = {}): Matter {
  return {
    id: "m1",
    reference: "2026-0001",
    title: "Divorce Martin",
    client: { id: "k1", stage: "client", kind: "person", display_name: "Camille Martin", archived_at: null },
    status: refTag("open", "open"),
    practice_area: null,
    opened_date: "2026-12-01",
    closed_at: null,
    summary: null,
    mcp_excluded: false,
    archived_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function party(fields: Partial<MatterParty_Serialize> = {}): MatterParty_Serialize {
  return {
    id: "y1",
    matter_id: "m1",
    kind: "free",
    person_id: null,
    company_id: null,
    display_name: "Tribunal judiciaire",
    archived: false,
    role: refTag("court", null),
    court: null,
    chamber: null,
    case_number: null,
    other_references: null,
    notes: null,
    position: 0,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

function matterRow(record: Matter): MatterRow_Serialize {
  const { id, kind, display_name } = record.client;
  const { reference, title, status, practice_area, opened_date, closed_at, archived_at, updated_at } = record;
  return {
    id: record.id,
    reference,
    title,
    client: { id, kind, display_name, list_name: display_name },
    status,
    practice_area,
    opened_date,
    closed_at,
    archived_at,
    updated_at,
  };
}

type Args = Record<string, unknown>;
/** Runs before a command answers: throw to fail it, return a promise to hold it. */
type Before = (args: Args) => unknown;

export class FakeMatters {
  matters = new Map<string, Matter>();
  parties = new Map<string, MatterParty_Serialize>();
  clients = new Map<string, Client>([["k1", clientRecord({ stage: "client" })]]);
  /** The persons and companies that exist. */
  contacts = new Set<string>(["p1", "c1"]);
  refs: Partial<Record<RefList, RefValue_Serialize[]>> = { practice_area: [role("FAM", "Famille")] };
  /** What `matter_reference_preview` answers. */
  preview: (clientId: string, areaId: string | null) => NumberingPreview_Serialize = () => ({
    reference: "2026-0002",
    next_value: 2,
    errors: [],
  });
  calls: { cmd: string; args: Args }[] = [];
  private queued = new Map<string, Before[]>();
  private version = 0;

  constructor() {
    mockIPC((cmd, args) => this.handle(cmd, (args ?? {}) as Args), { shouldMockEvents: true });
  }

  add(...records: Matter[]): void {
    for (const record of records) this.matters.set(record.id, record);
  }

  /** A client whose cache holds every stored matter, as the pages that show them would. */
  client(): QueryClient {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Number.POSITIVE_INFINITY, networkMode: "always" },
        mutations: { networkMode: "always" },
      },
    });
    for (const [id, record] of this.matters) client.setQueryData(detailKey({ entity: "matter", id }), record);
    return client;
  }

  /** Once, before the next `cmd`. */
  before(cmd: string, hook: Before): void {
    this.queued.set(cmd, [...(this.queued.get(cmd) ?? []), hook]);
  }

  fail(cmd: string, error: object = { kind: "storage" }): void {
    this.before(cmd, () => {
      throw error;
    });
  }

  /** Holds the next `cmd` until the returned function is called. */
  hold(cmd: string): () => void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.before(cmd, () => held);
    return release;
  }

  of(cmd: string): Args[] {
    return this.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  }

  private stamp(): string {
    this.version += 1;
    return `2026-12-30T11:00:00.${String(this.version).padStart(3, "0")}Z`;
  }

  /** A write, from this window or elsewhere: it makes a new version. */
  change(id: string, fields: Partial<Matter>): Matter {
    const next = { ...(this.matters.get(id) as Matter), ...fields, updated_at: this.stamp() };
    this.matters.set(id, next);
    return structuredClone(next);
  }

  changeParty(id: string, fields: Partial<MatterParty_Serialize>): MatterParty_Serialize {
    const next = { ...(this.parties.get(id) as MatterParty_Serialize), ...fields, updated_at: this.stamp() };
    this.parties.set(id, next);
    return structuredClone(next);
  }

  async handle(cmd: string, args: Args): Promise<unknown> {
    this.calls.push({ cmd, args });
    const hook = this.queued.get(cmd)?.shift();
    if (hook) await hook(args);
    const id = args.id as string;
    if (cmd === "main__ref_list") return structuredClone(this.refs[args.list as RefList] ?? []);
    if (cmd === "person_get" || cmd === "company_get") {
      if (!this.contacts.has(id)) throw { kind: "not_found" };
      return { id };
    }
    if (cmd.startsWith("client_")) return this.clientCommand(cmd, id, args);
    if (cmd.startsWith("matter_party_")) return this.partyCommand(cmd, id, args);
    if (cmd === "matter_list") return this.list(args.filter as MatterListFilter_Deserialize);
    if (cmd === "matter_reference_preview") {
      return this.preview(args.clientId as string, args.practiceAreaId as string | null);
    }
    if (cmd === "matter_create") {
      const { title, reference } = args.input as { title: string; reference?: string };
      const record = matter({ id: `n${this.stamp()}`, title, reference: reference ?? "2026-0002" });
      this.add(record);
      return structuredClone(record);
    }
    const record = this.matters.get(id);
    if (!record) throw { kind: "not_found" };
    if (cmd === "matter_get") return structuredClone(record);
    if (cmd === "matter_archive") return this.change(id, { archived_at: STAMP });
    if (cmd === "matter_restore") return this.change(id, { archived_at: null });
    if (cmd !== "matter_update") throw new Error(`unexpected command ${cmd}`);
    if (args.expectedUpdatedAt !== record.updated_at) throw { kind: "conflict", key: "conflict.stale" };
    const { status_id, practice_area_id, summary, ...texts } = args.patch as Record<string, string | undefined>;
    return this.change(id, {
      ...texts,
      ...(status_id && { status: refTag(status_id, status_id === "closed" ? "closed" : "open") }),
      ...(practice_area_id !== undefined && { practice_area: practice_area_id ? areaTag(practice_area_id) : null }),
      ...(summary !== undefined && { summary: (summary.length > 0 ? summary : null) as Matter["summary"] }),
    });
  }

  private list(filter: MatterListFilter_Deserialize) {
    const query = filter.query?.toLowerCase() ?? "";
    const found = [...this.matters.values()].filter(
      (r) =>
        `${r.reference} ${r.title}`.toLowerCase().includes(query) &&
        (!filter.client_id || r.client.id === filter.client_id) &&
        (filter.archived === "include" || (r.archived_at !== null) === (filter.archived === "only")),
    );
    const offset = filter.offset ?? 0;
    return { rows: found.slice(offset, offset + (filter.limit ?? 100)).map(matterRow), total: found.length };
  }

  private clientCommand(cmd: string, id: string, args: Args) {
    const record = this.clients.get(id);
    if (!record) throw { kind: "not_found" };
    const write = (archived_at: string | null) => {
      const next = { ...record, archived_at, updated_at: this.stamp() };
      this.clients.set(id, next);
      return structuredClone(next);
    };
    if (cmd === "client_get") return structuredClone(record);
    if (cmd === "client_restore") {
      for (const matterId of args.matterIds as string[]) this.change(matterId, { archived_at: null });
      return write(null);
    }
    const open = [...this.matters.values()].filter(
      (m) => args.archiveOpenMatters && m.status.semantic === "open" && m.archived_at === null,
    );
    for (const m of open) this.change(m.id, { archived_at: STAMP });
    return { client: write(STAMP), matter_ids: open.map((m) => m.id) };
  }

  private partyCommand(cmd: string, id: string, args: Args) {
    if (cmd === "matter_party_list" || cmd === "matter_party_add") {
      if (!this.matters.has(args.matterId as string)) throw { kind: "not_found" };
      if (cmd === "matter_party_list") {
        return structuredClone([...this.parties.values()].filter((p) => p.matter_id === args.matterId));
      }
      const { free_name, court } = args.input as { free_name?: string; court?: string };
      const added = party({ id: `y${this.stamp()}`, display_name: free_name ?? "Contact", court: court ?? null });
      this.parties.set(added.id, added);
      return structuredClone(added);
    }
    const stored = this.parties.get(id);
    if (!stored) throw { kind: "not_found" };
    if (cmd === "matter_party_remove") {
      this.parties.delete(id);
      return null;
    }
    if (args.expectedUpdatedAt !== stored.updated_at) throw { kind: "conflict", key: "conflict.stale" };
    return this.changeParty(id, args.patch as Partial<MatterParty_Serialize>);
  }
}

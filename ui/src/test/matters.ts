// A fake backend of the matter and party commands (#70, #71, #73) for the tests of `features/matters`: versions, stale
// writes, and hooks to hold or fail a call.
import { QueryClient } from "@tanstack/react-query";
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
import { among, clientRecord } from "./clients";
import { role } from "./contacts";
import { type Args, FakeBackend } from "./fakeBackend";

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

export class FakeMatters extends FakeBackend {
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

  protected answer(cmd: string, args: Args): unknown {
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
    if ([...this.matters.values()].some((other) => other.id !== id && other.reference === texts.reference)) {
      throw { kind: "conflict", key: "matter.reference_taken" };
    }
    const closed = status_id === "closed";
    return this.change(id, {
      ...texts,
      ...(status_id && {
        status: refTag(status_id, closed ? "closed" : "open"),
        closed_at: closed ? (record.closed_at ?? "2027-01-12T09:30:00.000Z") : null,
      }),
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
        among(filter.semantics, r.status.semantic) &&
        among(filter.status_ids, r.status.id) &&
        among(filter.practice_area_ids, r.practice_area?.id) &&
        (filter.archived === "include" || (r.archived_at !== null) === (filter.archived === "only")),
    );
    // The two sorts the server is asked for with a limit; as text, like the server.
    const { sort, direction } = filter;
    if (sort === "reference" || sort === "opened_date") {
      const sign = direction === "desc" ? -1 : 1;
      found.sort((a, b) => (a[sort] < b[sort] ? -sign : a[sort] > b[sort] ? sign : 0));
    }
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

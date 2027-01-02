// A fake backend of the client commands (#57, #59) for the tests of `features/clients`: versions, stale writes, and
// hooks to hold or fail a call.
import { QueryClient } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ClientPatch_Deserialize, ClientRow_Serialize, RefTag_Serialize, RefValue_Serialize } from "@/bindings";
import type { Client } from "@/features/contacts/keys";
import { role } from "./contacts";

const STAMP = "2026-12-30T10:00:00.000Z";

export function status(
  id: string,
  semantic: RefValue_Serialize["semantic"],
  position: number,
  fields: Partial<RefValue_Serialize> = {},
): RefValue_Serialize {
  return role(id, id, { list: "prospect_status", color: "indigo", position, semantic, ...fields });
}

/** Two `open`, two `converted`, two `lost` and a deactivated status. */
export const STATUSES: RefValue_Serialize[] = [
  status("new", "open", 0, { is_default: true }),
  status("met", "open", 1),
  status("won", "converted", 2, { is_default: true }),
  status("signed", "converted", 3),
  status("lost", "lost", 4),
  status("dropped", "lost", 5),
  status("old", "open", 6, { active: false }),
];

export const tag = (id: string): RefTag_Serialize => {
  const { label, color, semantic, active } = STATUSES.find((s) => s.id === id) ?? status(id, "open", 0);
  return { id, label, color, semantic, active };
};

/** What the server answers to a conversion that lacks a SIREN. */
export const BILLING_REFUSAL = {
  kind: "validation",
  key: "client.professional_requires_siren",
  field: "billing_siren",
} as const;

/** `clientRecord` of a contact called `name`. */
export const namedRecord = (id: string, name: string, fields: Partial<Client> = {}): Client =>
  clientRecord({
    id,
    ...fields,
    contact: { kind: fields.contact?.kind ?? "person", id: `c-${id}`, display_name: name, archived_at: null },
  });

export function clientRecord(fields: Partial<Client> = {}): Client {
  return {
    id: "k1",
    stage: "prospect",
    contact: { kind: "person", id: "p1", display_name: "Camille Martin", archived_at: null },
    contact_points: [],
    prospect_status: tag("new"),
    client_status: null,
    lost_reason: null,
    source: null,
    expected_area: null,
    first_contact_date: null,
    converted_at: null,
    short_code: null,
    is_professional: false,
    billing_name: null,
    billing_address: null,
    billing_siren: null,
    billing_vat_number: null,
    billing: { name: "Camille Martin", address: null, siren: null, vat_number: null },
    mcp_excluded: false,
    archived_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function clientRow(record: Client = clientRecord(), fields: Partial<ClientRow_Serialize> = {}) {
  return {
    id: record.id,
    stage: record.stage,
    kind: record.contact.kind,
    display_name: record.contact.display_name,
    list_name: record.contact.display_name,
    status: (record.stage === "prospect" ? record.prospect_status : record.client_status) ?? tag("new"),
    expected_area: record.expected_area,
    source: record.source,
    first_contact_date: record.first_contact_date,
    last_activity: null,
    archived_at: record.archived_at,
    updated_at: record.updated_at,
    ...fields,
  } satisfies ClientRow_Serialize;
}

type Args = Record<string, unknown>;
/** Runs before a command answers: throw to fail it, return a promise to hold it. */
type Before = (args: Args) => unknown;

export class FakeClients {
  records = new Map<string, Client>();
  /** What the list row of a record has beyond it: its `list_name`, its `last_activity`. */
  rows = new Map<string, Partial<ClientRow_Serialize>>();
  calls: { cmd: string; args: Args }[] = [];
  private queued = new Map<string, Before[]>();
  private version = 0;

  constructor() {
    mockIPC((cmd, args) => this.handle(cmd, (args ?? {}) as Args), { shouldMockEvents: true });
  }

  add(...records: Client[]): void {
    for (const record of records) this.records.set(record.id, record);
  }

  client(): QueryClient {
    return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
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

  /** Holds the next `cmd` until the returned function is called; it then fails with `error`, when there is one. */
  hold(cmd: string, error?: object): () => void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.before(cmd, async () => {
      await held;
      if (error) throw error;
    });
    return release;
  }

  of(cmd: string): Args[] {
    return this.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  }

  /** A write, from this window or elsewhere: it makes a new version. */
  change(id: string, fields: Partial<Client>): Client {
    this.version += 1;
    const updated_at = `2026-12-30T11:00:00.${String(this.version).padStart(3, "0")}Z`;
    const next = { ...(this.records.get(id) as Client), ...fields, updated_at };
    this.records.set(id, next);
    return structuredClone(next);
  }

  async handle(cmd: string, args: Args): Promise<unknown> {
    this.calls.push({ cmd, args });
    const hook = this.queued.get(cmd)?.shift();
    if (hook) await hook(args);
    if (cmd === "client_list") return this.list(args.filter as Args);
    if (cmd === "client_create") {
      const record = clientRecord({ id: `n${this.records.size}`, stage: (args.input as Client).stage });
      this.add(record);
      return structuredClone(record);
    }
    const record = this.records.get(args.id as string);
    if (!record) throw { kind: "not_found", entity: "client" };
    if (cmd === "client_get") return structuredClone(record);
    if (cmd === "client_delete") {
      this.records.delete(record.id);
      return null;
    }
    if (cmd === "client_archive") return { client: this.change(record.id, { archived_at: STAMP }), matter_ids: [] };
    if (cmd === "client_restore") return this.change(record.id, { archived_at: null });
    if (cmd === "prospect_convert") return this.convert(record, args);
    if (cmd !== "client_update") throw new Error(`unexpected command ${cmd}`);
    this.checkVersion(record, args.expectedUpdatedAt);
    return this.change(record.id, this.patched(record, args.patch as ClientPatch_Deserialize));
  }

  /** What the contact of a record gives to its billing profile, where the record has no value of its own. */
  fallbacks = new Map<string, Partial<Client["billing"]>>();

  private patched(record: Client, patch: ClientPatch_Deserialize): Partial<Client> {
    const { prospect_status_id, client_status_id, source_id, expected_area_id, billing_address, ...rest } = patch;
    const next = { ...record };
    if (prospect_status_id) next.prospect_status = this.tag(prospect_status_id);
    if (client_status_id) next.client_status = this.tag(client_status_id);
    if (source_id != null) next.source = source_id === "" ? null : this.tag(source_id);
    if (expected_area_id != null) next.expected_area = expected_area_id === "" ? null : this.tag(expected_area_id);
    // `""` clears a text.
    for (const [key, value] of Object.entries(rest)) Object.assign(next, { [key]: value === "" ? null : value });
    if (next.prospect_status?.semantic !== "lost") next.lost_reason = null;
    if (billing_address) {
      const { line1, line2, postal_code, city, country } = billing_address;
      const own = [line1, line2, postal_code, city].some(Boolean);
      next.billing_address = own
        ? {
            line1: line1 || null,
            line2: line2 || null,
            postal_code: postal_code || null,
            city: city || null,
            country: country || "FR",
          }
        : null;
    }
    const contact = this.fallbacks.get(record.id);
    next.billing = {
      name: next.billing_name ?? next.contact.display_name,
      address: next.billing_address ?? contact?.address ?? null,
      siren: next.billing_siren ?? contact?.siren ?? null,
      vat_number: next.billing_vat_number ?? contact?.vat_number ?? null,
    };
    return next;
  }

  /** The value of a list; `FakeApp` gives the lists of the whole app. */
  tag: (id: string) => RefTag_Serialize = tag;

  private checkVersion(record: Client, expected: unknown): void {
    if (expected !== record.updated_at) throw { kind: "conflict", key: "conflict.stale" };
  }

  /** The checks of the contract, in their order. */
  private convert(record: Client, args: Args): Client {
    if (record.stage !== "prospect") throw { kind: "conflict", key: "client.already_converted" };
    this.checkVersion(record, args.expectedUpdatedAt);
    return this.change(record.id, {
      stage: "client",
      prospect_status: tag((args.prospectStatusId as string | null) ?? "won"),
      client_status: this.tag("active"),
      converted_at: STAMP,
      lost_reason: null,
    });
  }

  private list(filter: Args) {
    const { stage, archived, offset = 0, limit = 100 } = filter as Record<string, never>;
    const { query, status_ids, expected_area_ids } = filter as {
      query?: string;
      status_ids?: string[];
      expected_area_ids?: string[];
    };
    const among = (ids: string[] | undefined, id: string | undefined) =>
      !ids?.length || (id !== undefined && ids.includes(id));
    const matches = [...this.records.values()]
      .filter((r) => r.stage === stage && (archived === "include" || r.archived_at === null))
      .map((r) => clientRow(r, this.rows.get(r.id)))
      .filter(
        (row) =>
          row.display_name.toLowerCase().includes((query ?? "").toLowerCase()) &&
          among(status_ids, row.status.id) &&
          among(expected_area_ids, row.expected_area?.id),
      );
    return { rows: matches.slice(offset, offset + limit), total: matches.length };
  }
}

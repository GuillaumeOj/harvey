// A fake backend of the contact commands (#54 to #56) for the tests of `features/contacts`: versions, stale writes,
// and hooks to hold or fail a call.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { createElement, type ReactNode } from "react";
import type {
  Affiliation_Serialize,
  ContactPoint_Serialize,
  DuplicateCandidate,
  MaintenanceState,
  RefList,
  RefValue_Serialize,
} from "@/bindings";
import type { Doc } from "@/components/editor/autosave/session";
import { headOfficeOf } from "@/features/contacts/contactPoints";
import { type Company, detailKey, type Person } from "@/features/contacts/keys";
import { modelMarkdown, modelRebase } from "./autosave";

export function contactPoint(id: string, fields: Partial<ContactPoint_Serialize> = {}): ContactPoint_Serialize {
  return {
    id,
    kind: "email",
    label: null,
    value: `${id}@exemple.fr`,
    address_line1: null,
    address_line2: null,
    postal_code: null,
    city: null,
    country: null,
    is_primary: false,
    ...fields,
  };
}

const STAMP = "2026-12-30T10:00:00.000Z";

export function person(fields: Partial<Person> = {}): Person {
  return {
    id: "p1",
    civility: null,
    first_name: "Camille",
    last_name: "Martin",
    birth_date: null,
    birth_place: null,
    nationality: null,
    profession: null,
    notes: null,
    contact_points: [],
    affiliations: [],
    client: null,
    matter_roles: [],
    archived_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function company(fields: Partial<Company> = {}): Company {
  return {
    id: "c1",
    name: "Atelier Durand",
    legal_form: "SARL",
    siren: null,
    siret: null,
    vat_number: null,
    website: null,
    notes: null,
    contact_points: [],
    affiliations: [],
    client: null,
    matter_roles: [],
    archived_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function affiliation(fields: Partial<Affiliation_Serialize> = {}): Affiliation_Serialize {
  return {
    id: "a1",
    person: { id: "p1", display_name: "Camille Martin", archived: false },
    company: { id: "c1", display_name: "Atelier Durand", archived: false },
    role: { id: "r1", label: "Gérant", color: "bordeaux", active: true },
    start_date: null,
    end_date: null,
    active: true,
    is_primary_contact: false,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function duplicateCandidate(fields: Partial<DuplicateCandidate> = {}): DuplicateCandidate {
  return { kind: "person", id: "a", display_name: "Hélène Aubry", criteria: ["email"], archived: false, ...fields };
}

type Args = Record<string, unknown>;
type Entity = "person" | "company";
/** Runs before a command answers: throw to fail it, return a promise to hold it. */
type Before = (args: Args) => unknown;

export function role(id: string, label: string, fields: Partial<RefValue_Serialize> = {}): RefValue_Serialize {
  return {
    id,
    list: "affiliation_role",
    label,
    code: null,
    color: "bordeaux",
    position: 0,
    semantic: null,
    is_default: false,
    active: true,
    in_use: false,
    ...fields,
  };
}

/** The record with what a list row adds to it. */
function rowOf(record: Person | Company) {
  const points = record.contact_points;
  const first = (kind: string) =>
    (points.find((p) => p.kind === kind && p.is_primary) ?? points.find((p) => p.kind === kind))?.value ?? null;
  const active = record.affiliations.filter((a) => a.active);
  const address = headOfficeOf(points) ?? points.find((p) => p.kind === "address");
  return {
    ...record,
    email: first("email"),
    phone: first("phone"),
    city: address?.city ?? null,
    companies: active.map((a) => a.company.display_name),
    persons: active.map((a) => a.person.display_name),
  };
}

export class FakeContacts {
  persons = new Map<string, Person>();
  companies = new Map<string, Company>();
  calls: { cmd: string; args: Args }[] = [];
  private queued = new Map<string, Before[]>();
  private version = 0;
  /** The values of `affiliation_role`. */
  roles: RefValue_Serialize[] = [role("r1", "Gérant", { is_default: true }), role("r2", "Associé", { position: 1 })];
  /** What `contact_find_duplicates` answers. */
  duplicates: DuplicateCandidate[] = [];
  /** The values of the other lists; one that is not here answers `roles`. */
  refs: Partial<Record<RefList, RefValue_Serialize[]>> = {};
  /** What the settings commands of the main window answer. */
  settings: Record<string, unknown> = {
    "ui.table_sorts": {},
    "ui.sidebar_collapsed": false,
    "ui.prospects_view": "table",
  };

  /** What `main__maintenance_status` answers. */
  maintenance: MaintenanceState = { active: false, restart_required: false };

  constructor() {
    mockIPC((cmd, args) => this.handle(cmd, (args ?? {}) as Args), { shouldMockEvents: true });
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

  /** Holds the next `cmd` until the returned function is called, then fails it with `error` if given. */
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

  stamp(): string {
    this.version += 1;
    return `2026-12-30T11:00:00.${String(this.version).padStart(3, "0")}Z`;
  }

  /** A write from elsewhere (another window, the MCP server). */
  change(id: string, fields: Partial<Person> & Partial<Company>): void {
    const map = this.persons.has(id) ? this.persons : this.companies;
    const record = map.get(id) as Person;
    (map as Map<string, Person>).set(id, { ...record, ...fields, updated_at: this.stamp() } as Person);
  }

  async handle(cmd: string, args: Args): Promise<unknown> {
    this.calls.push({ cmd, args });
    const hook = this.queued.get(cmd)?.shift();
    if (hook) await hook(args);
    if (cmd === "main__settings_get") return structuredClone(this.settings);
    if (cmd === "main__settings_update") {
      this.settings[args.key as string] = args.value;
      return null;
    }
    if (cmd === "contact_find_duplicates") return structuredClone(this.duplicates);
    if (cmd === "main__maintenance_status") return { ...this.maintenance };
    if (cmd === "main__ref_list") return structuredClone(this.refs[args.list as RefList] ?? this.roles);
    if (cmd === "rich_text_rebase") {
      const { base, unconfirmed, local, latest } = args as Record<string, Doc>;
      return (await modelRebase(base ?? null, unconfirmed ?? null, local ?? null, latest ?? null)).data;
    }
    if (cmd === "rich_text_to_markdown") return (await modelMarkdown(args.document as Doc)).data;
    if (["link_open", "settings_window_open", "app_quit_ready"].includes(cmd)) return null;
    if (cmd === "window_focus_fullscreen") return { fullscreen: false, transition: false };
    if (cmd.startsWith("affiliation_")) return this.affiliation(cmd, args);
    const [entity, action] = cmd.split("_") as [Entity, string];
    const map = (entity === "person" ? this.persons : this.companies) as Map<string, Person>;
    if (action === "list") return this.list(entity, args.filter as Args);
    if (action === "create") {
      const input = args.input as Args;
      const id = `new${this.stamp()}`;
      const record = { ...(entity === "person" ? person() : company()), ...input, id, contact_points: [] };
      map.set(id, record as Person);
      return record;
    }
    const record = map.get(args.id as string);
    if (!record) throw { kind: "not_found" };
    if (action === "get") return structuredClone(record);
    if (action === "delete") {
      map.delete(record.id);
      return null;
    }
    let next: Person = record;
    if (action === "archive") next = { ...record, archived_at: STAMP, updated_at: this.stamp() };
    else if (action === "restore") next = { ...record, archived_at: null, updated_at: this.stamp() };
    else if (action === "update") {
      if (args.expectedUpdatedAt !== record.updated_at) throw { kind: "conflict", key: "conflict.stale" };
      next = this.patch(record, args.patch as Args);
    }
    map.set(record.id, next);
    return structuredClone(next);
  }

  private patch(record: Person, patch: Args): Person {
    const next = { ...record, updated_at: this.stamp() } as unknown as Args;
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) continue;
      if (key === "contact_points") {
        next[key] = (value as Args[]).map((point) => ({
          ...contactPoint(""),
          value: null,
          ...point,
          id: point.id ?? `point${this.stamp()}`,
          is_primary: point.is_primary ?? false,
        }));
      } else {
        const empty = value === "" || value === "none" || (Array.isArray(value) && value.length === 0);
        next[key] = empty ? null : value;
      }
    }
    return next as unknown as Person;
  }

  private list(entity: Entity, filter: Args) {
    const map: Map<string, Person | Company> = entity === "person" ? this.persons : this.companies;
    const query = String(filter.query ?? "").toLowerCase();
    const name = (r: Person | Company) => ("name" in r ? r.name : `${r.first_name ?? ""} ${r.last_name}`);
    const matches = [...map.values()].filter((r) => {
      if (!name(r).toLowerCase().includes(query)) return false;
      if (filter.archived === "exclude") return r.archived_at === null;
      return filter.archived === "only" ? r.archived_at !== null : true;
    });
    const forms = ((filter.legal_forms as string[] | undefined) ?? []).map((form) => form.toLowerCase());
    const found = forms.length
      ? matches.filter((r) => "legal_form" in r && forms.includes(r.legal_form?.toLowerCase() ?? ""))
      : matches;
    const offset = (filter.offset as number | undefined) ?? 0;
    return { rows: found.slice(offset, offset + (filter.limit as number)).map(rowOf), total: found.length };
  }

  private affiliation(cmd: string, args: Args) {
    const holders = [...this.persons.values(), ...this.companies.values()];
    if (cmd === "affiliation_create") return this.createAffiliation(args.input as Args);
    const stored = holders.flatMap((r) => r.affiliations).find((a) => a.id === args.id);
    if (!stored) throw { kind: "not_found" };
    let next: Affiliation_Serialize | null = null;
    if (cmd === "affiliation_update") {
      if (args.expectedUpdatedAt !== stored.updated_at) throw { kind: "conflict", key: "conflict.stale" };
      const { role_id, ...patch } = args.patch as Args;
      next = { ...stored, updated_at: this.stamp() };
      for (const [key, value] of Object.entries(patch)) Object.assign(next, { [key]: value === "" ? null : value });
      if (role_id) next.role = { ...next.role, id: role_id as string };
      if (next.is_primary_contact) this.clearPrimary(next.company.id, next.id);
    }
    this.setAffiliation(stored.id, next);
    return next;
  }

  private createAffiliation(input: Args): Affiliation_Serialize {
    if (input.is_primary_contact === true) this.clearPrimary(input.company_id as string);
    const person = this.persons.get(input.person_id as string);
    const company = this.companies.get(input.company_id as string);
    if (!person || !company) throw { kind: "not_found" };
    const created = affiliation({
      id: `a${this.stamp()}`,
      person: { id: person.id, display_name: `${person.first_name} ${person.last_name}`, archived: false },
      company: { id: company.id, display_name: company.name, archived: false },
      role: { ...affiliation().role, id: input.role_id as string },
      start_date: (input.start_date as string | undefined) ?? null,
      end_date: (input.end_date as string | undefined) ?? null,
      is_primary_contact: input.is_primary_contact === true,
    });
    // Copies: a test's cache may hold the stored objects.
    this.persons.set(person.id, { ...person, affiliations: [...person.affiliations, created] });
    this.companies.set(company.id, { ...company, affiliations: [...company.affiliations, created] });
    return created;
  }

  /** At most one primary contact per company: the previous one gets a new version. */
  private clearPrimary(companyId: string, keepId?: string): void {
    const previous = this.companies.get(companyId)?.affiliations.find((a) => a.id !== keepId && a.is_primary_contact);
    if (previous) {
      this.setAffiliation(previous.id, { ...previous, is_primary_contact: false, updated_at: this.stamp() });
    }
  }

  /** Replaces or removes an affiliation on both records that hold it. */
  setAffiliation(id: string, next: Affiliation_Serialize | null): void {
    for (const map of [this.persons, this.companies] as Map<string, Person>[]) {
      for (const record of map.values()) {
        const affiliations = record.affiliations.flatMap((a) => (a.id !== id ? [a] : next ? [next] : []));
        map.set(record.id, { ...record, affiliations });
      }
    }
  }

  /** A client whose cache holds every stored record, as the pages that show them would. */
  client(): QueryClient {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Number.POSITIVE_INFINITY, networkMode: "always" },
        mutations: { networkMode: "always" },
      },
    });
    for (const [id, record] of this.persons) client.setQueryData(detailKey({ entity: "person", id }), record);
    for (const [id, record] of this.companies) client.setQueryData(detailKey({ entity: "company", id }), record);
    return client;
  }
}

export const wrapperOf =
  (client: QueryClient) =>
  ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);

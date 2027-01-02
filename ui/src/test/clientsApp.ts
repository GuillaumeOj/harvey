// The whole app on the pages of clients and prospects, over `FakeContacts` and `FakeClients` answering together.
import { mockIPC } from "@tauri-apps/api/mocks";
import type { RefList, RefValue_Serialize } from "@/bindings";
import { registerClientModals } from "@/features/clients/create/register";
import { FakeClients, STATUSES, status, tag } from "./clients";
import { FakeContacts, role } from "./contacts";
import { setUpContactsApp } from "./contactsApp";

export const refValue = (
  list: RefList,
  id: string,
  label: string,
  position: number,
  fields: Partial<RefValue_Serialize> = {},
): RefValue_Serialize => role(id, label, { list, position, ...fields });

export class FakeApp {
  contacts = new FakeContacts();
  clients = new FakeClients();
  /** What `dashboard_get` answers. */
  dashboard: () => unknown = () => ({ today: "2026-12-18", cards: {}, failed: [] });

  constructor() {
    this.contacts.refs = {
      prospect_status: STATUSES,
      client_status: [
        status("active", null, 0, { list: "client_status", label: "Actif" }),
        status("dormant", null, 1, { list: "client_status", label: "Dormant" }),
      ],
      practice_area: [
        refValue("practice_area", "family", "Famille", 0),
        refValue("practice_area", "business", "Affaires", 1),
        refValue("practice_area", "tax", "Fiscal", 2, { active: false, in_use: true }),
        refValue("practice_area", "sport", "Sport", 3, { active: false }),
      ],
      prospect_source: [
        refValue("prospect_source", "website", "Site web", 0),
        refValue("prospect_source", "network", "Réseau", 1),
      ],
    };
    this.clients.tag = (id) => {
      const value = Object.values(this.contacts.refs)
        .flat()
        .find((entry) => entry.id === id);
      return value
        ? { id, label: value.label, color: value.color, semantic: value.semantic, active: value.active }
        : tag(id);
    };
    this.listen();
  }

  /** Each fake mocks the IPC when it is built: called last, this takes the place of theirs. */
  protected listen(): void {
    mockIPC((cmd, args) => this.route(cmd, (args ?? {}) as never), { shouldMockEvents: true });
  }

  /** The fake that answers `cmd`. */
  protected route(cmd: string, args: never): unknown {
    if (cmd === "dashboard_get") return this.dashboard();
    if (cmd === "matter_list") return { rows: [], total: 0 };
    return (/^(client|prospect)_/.test(cmd) ? this.clients : this.contacts).handle(cmd, args);
  }
}

/** Registers the quick-create modals of contacts and clients; returns the teardown of the test. */
export function setUpClientsApp(): () => Promise<void> {
  const tearDown = setUpContactsApp();
  const unregister = registerClientModals();
  return async () => {
    // First: it unmounts the page.
    await tearDown();
    unregister();
  };
}

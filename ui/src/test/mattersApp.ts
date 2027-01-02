// The whole app on the matters, over `FakeMatters` beside the fakes of contacts and clients.
import { personName } from "@/features/contacts/keys";
import { registerMatterModal } from "@/features/matters/create/register";
import { status } from "./clients";
import { FakeApp, refValue, setUpClientsApp } from "./clientsApp";
import { FakeMatters } from "./matters";

const matterStatus = (id: string, label: string, position: number, semantic: "open" | "closed", fields = {}) =>
  status(id, semantic, position, { list: "matter_status", label, ...fields });

export class FakeMattersApp extends FakeApp {
  matters = new FakeMatters();

  constructor() {
    super();
    this.contacts.refs.matter_status = [
      matterStatus("open", "Ouvert", 0, "open", { is_default: true }),
      matterStatus("hearing", "Audience fixée", 1, "open"),
      matterStatus("closed", "Clos", 2, "closed", { is_default: true }),
      matterStatus("stayed", "Suspendu", 3, "open", { active: false, in_use: true }),
      matterStatus("unused", "Abandonné", 4, "open", { active: false }),
    ];
    this.contacts.refs.practice_area = [
      refValue("practice_area", "family", "Famille", 0),
      refValue("practice_area", "rural", "Droit rural", 1),
    ];
    this.contacts.refs.party_role = [
      refValue("party_role", "defendant", "Défendeur", 0, { is_default: true }),
      refValue("party_role", "opponent", "Partie adverse", 1),
      refValue("party_role", "witness", "Témoin", 2, { active: false, in_use: true }),
    ];
    // The parties name the persons and companies of the fake of contacts.
    this.matters.contactOf = (kind, id) => {
      const record = (kind === "person" ? this.contacts.persons : this.contacts.companies).get(id);
      if (!record) return undefined;
      const display_name = "name" in record ? record.name : personName(record);
      return { display_name, archived: record.archived_at !== null };
    };
    this.matters.partyRole = (id) => {
      const value = this.contacts.refs.party_role?.find((role) => role.id === id);
      if (!value) throw { kind: "not_found" };
      const { label, color, semantic, active } = value;
      return { id, label, color: color ?? "indigo", semantic, active };
    };
    // Again: `matters` was built after the base class listened.
    this.listen();
  }

  protected override route(cmd: string, args: never): unknown {
    if (cmd === "client_archive" || cmd === "client_restore") return this.cascade(cmd, args, super.route(cmd, args));
    return cmd.startsWith("matter_") ? this.matters.handle(cmd, args) : super.route(cmd, args);
  }

  /** What the client's command does to its matters, once the client itself is written. */
  private async cascade(cmd: string, args: never, written: unknown): Promise<unknown> {
    const answer = await written;
    const { id, archiveOpenMatters, matterIds } = args as {
      id: string;
      archiveOpenMatters?: boolean;
      matterIds?: string[];
    };
    if (cmd === "client_restore") {
      for (const matterId of matterIds ?? []) this.matters.change(matterId, { archived_at: null });
      return answer;
    }
    const open = [...this.matters.matters.values()].filter(
      (m) => archiveOpenMatters && m.client.id === id && m.status.semantic === "open" && m.archived_at === null,
    );
    for (const m of open) this.matters.change(m.id, { archived_at: "2027-01-12T09:30:00.000Z" });
    return { ...(answer as object), matter_ids: open.map((m) => m.id) };
  }
}

/** Registers the quick-create modals of contacts, clients and matters; returns the teardown of the test. */
export function setUpMattersApp(): () => Promise<void> {
  const tearDown = setUpClientsApp();
  const unregister = registerMatterModal();
  return () => {
    unregister();
    return tearDown();
  };
}

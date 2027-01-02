// The whole app on the matters, over `FakeMatters` beside the fakes of contacts and clients.
import { mockIPC } from "@tauri-apps/api/mocks";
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
    // Last: it takes the place of the mocks of the three fakes.
    mockIPC(
      (cmd, args) => {
        const values = (args ?? {}) as never;
        if (cmd === "dashboard_get") return this.dashboard();
        if (cmd.startsWith("matter_")) return this.matters.handle(cmd, values);
        return (/^(client|prospect)_/.test(cmd) ? this.clients : this.contacts).handle(cmd, values);
      },
      { shouldMockEvents: true },
    );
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

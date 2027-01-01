import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/lib/ipc";
import { EMPTY_PROFILE } from "@/test/firm";
import { mockNumberingBackend, refused } from "@/test/numbering";
import { teardownTauriMocks } from "@/test/tauri";
import { ENDED_BANNER_MS, RECHECK_MS } from "./maintenance";
import { SettingsApp } from "./SettingsApp";
import { renderSettings } from "./testing";

let section: string;
let calls: string[];
let writes: unknown[];
let aboutResult: () => unknown;
let maintenance: boolean;

beforeEach(() => {
  section = "general";
  calls = [];
  writes = [];
  maintenance = false;
  aboutResult = () => ({ version: "0.1.0", build_channel: "release", schema_version: 7 });
  mockIPC(
    (cmd, args) => {
      calls.push(cmd);
      if (cmd === "settings_get")
        return { "ui.settings_section": section, "contacts.person_identity_fields_enabled": false };
      if (cmd === "settings_update") {
        writes.push(args);
        section = (args as { value: string }).value;
        return null;
      }
      if (cmd === "settings_about") return aboutResult();
      if (cmd === "maintenance_status") return { active: maintenance };
      if (cmd === "firm_profile_get") return EMPTY_PROFILE;
    },
    { shouldMockEvents: true },
  );
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.useRealTimers();
});

const tabs = () => within(screen.getByRole("tablist")).getAllByRole("tab");
const selectedTab = () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true");

describe("SettingsApp: navigation", () => {
  it("lists the ten sections in order, À propos last after a separator, Général selected and focused", async () => {
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(selectedTab()).toHaveFocus());
    expect(tabs().map((tab) => tab.textContent)).toEqual([
      "Général",
      "Listes de choix",
      "Numérotation",
      "Agenda & rappels",
      "Temps & facturation",
      "Sauvegarde",
      "Connecteur Claude",
      "Widget & barre de menus",
      "Démarrage",
      "À propos",
    ]);
    expect(selectedTab()).toHaveTextContent("Général");
    expect(screen.getByRole("navigation", { name: "Sections des réglages" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Général");
    // Roving tabindex: only the selected tab is a tab stop.
    expect(tabs().filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
    // Général holds controls, so its panel is not a tab stop of its own.
    expect(screen.getByRole("tabpanel", { name: "Général" })).not.toHaveAttribute("tabindex");
  });

  it("shows a placeholder for a section that is not built yet, as a tab stop", async () => {
    section = "calendar";
    renderSettings(<SettingsApp />);
    expect(
      await screen.findByRole("heading", { level: 2, name: "Disponible dans une prochaine version" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tabpanel", { name: "Agenda & rappels" })).toHaveAttribute("tabindex", "0");
  });

  it("opens on the last section and saves a new one when the user picks it", async () => {
    section = "calendar";
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Agenda & rappels"));
    await userEvent.click(screen.getByRole("tab", { name: "Sauvegarde" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sauvegarde");
    await waitFor(() => expect(writes).toEqual([{ key: "ui.settings_section", value: "backup" }]));
  });

  it("keeps the section the user picked when saving it fails", async () => {
    mockIPC(
      (cmd) => {
        if (cmd === "settings_get")
          return { "ui.settings_section": "general", "contacts.person_identity_fields_enabled": false };
        if (cmd === "settings_update") throw { kind: "storage" };
        if (cmd === "maintenance_status") return { active: false };
      },
      { shouldMockEvents: true },
    );
    renderSettings(<SettingsApp />);
    await userEvent.click(await screen.findByRole("tab", { name: "Sauvegarde" }));
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Sauvegarde"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sauvegarde");
  });

  it("falls back to Général when the stored section is unknown", async () => {
    section = "from_the_future";
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(calls).toContain("settings_get"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Général");
  });

  it("moves with ↑ ↓ Home End, keeps focus in the list and stops at the ends", async () => {
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(selectedTab()).toHaveFocus());
    await userEvent.keyboard("{ArrowUp}");
    expect(selectedTab()).toHaveTextContent("Général");
    await userEvent.keyboard("{ArrowDown}");
    expect(selectedTab()).toHaveTextContent("Listes de choix");
    expect(selectedTab()).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(selectedTab()).toHaveTextContent("À propos");
    await userEvent.keyboard("{ArrowDown}");
    expect(selectedTab()).toHaveTextContent("À propos");
    await userEvent.keyboard("{Home}");
    expect(selectedTab()).toHaveTextContent("Général");
  });

  it("moves with ⌘⇧] and ⌘⇧[ and stops at the ends", async () => {
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(selectedTab()).toHaveFocus());
    fireEvent.keyDown(window, { code: "BracketRight", metaKey: true, shiftKey: true });
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Listes de choix"));
    fireEvent.keyDown(window, { code: "BracketLeft", metaKey: true, shiftKey: true });
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Général"));
    fireEvent.keyDown(window, { code: "BracketLeft", metaKey: true, shiftKey: true });
    expect(selectedTab()).toHaveTextContent("Général");
    fireEvent.keyDown(window, { code: "KeyA", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { code: "BracketRight", metaKey: true });
    expect(selectedTab()).toHaveTextContent("Général");
  });

  it("refetches its settings on entity_changed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(calls.filter((c) => c === "settings_get").length).toBeGreaterThan(0));
    const before = calls.filter((c) => c === "settings_get").length;
    await act(async () => {
      await events.entityChanged.emit({ entity: "settings", ids: [], source: "app" });
      await vi.advanceTimersByTimeAsync(200);
    });
    await waitFor(() => expect(calls.filter((c) => c === "settings_get").length).toBeGreaterThan(before));
  });

  it("has no accessibility violation", async () => {
    section = "about";
    const { container } = renderSettings(<SettingsApp />);
    await screen.findByText("Production");
    const result = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe("SettingsApp: À propos", () => {
  beforeEach(() => {
    section = "about";
  });

  it("shows the version, the schema version, the build, the font licences and the local-data paragraph", async () => {
    renderSettings(<SettingsApp />);
    expect(await screen.findByText("Production")).toBeInTheDocument();
    const info = screen.getByRole("group", { name: "Informations" });
    expect(within(info).getByText("0.1.0")).toBeInTheDocument();
    expect(within(info).getByText("7")).toBeInTheDocument();
    expect(screen.getByText("Version 0.1.0")).toBeInTheDocument();
    const fonts = screen.getByRole("group", { name: "Polices" });
    expect(within(fonts).getAllByText("SIL Open Font License 1.1")).toHaveLength(3);
    expect(screen.getByText(/Toutes vos données restent sur ce Mac/)).toBeInTheDocument();
    expect(screen.getByRole("tabpanel").querySelector("img")).toHaveAttribute("alt", "");
  });

  it.each([
    ["active", "Activé", "Le chiffrement du disque FileVault est activé."],
    ["inactive", "Désactivé", "FileVault n’est pas activé sur ce Mac. Pour protéger le secret professionnel"],
    ["unknown", "Non vérifié", "Harvey n’a pas pu vérifier l’état de FileVault."],
  ])("shows FileVault %s as a word, with its line under the row", async (filevault, word, hint) => {
    aboutResult = () => ({ version: "0.1.0", build_channel: "release", schema_version: 7, filevault });
    renderSettings(<SettingsApp />);
    const group = await screen.findByRole("group", { name: "Chiffrement du disque" });
    const row = await within(group).findByRole("group", { name: `FileVault ${word}` });
    expect(row).toHaveAccessibleDescription(new RegExp(`^${hint}`));
    if (filevault !== "active") {
      expect(within(row).getByText(/Réglages Système/).tagName).toBe("STRONG");
    } else {
      expect(within(row).queryByText(/Réglages Système/)).toBeNull();
    }
    // After « Données stockées localement ».
    const local = screen.getByText("Données stockées localement");
    expect(local.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names a development build", async () => {
    aboutResult = () => ({ version: "0.1.0", build_channel: "dev", schema_version: 7 });
    renderSettings(<SettingsApp />);
    expect(await screen.findByText("Développement")).toBeInTheDocument();
  });

  it("shows the static parts while the values load", async () => {
    aboutResult = () => new Promise(() => {});
    renderSettings(<SettingsApp />);
    expect(await screen.findAllByText("SIL Open Font License 1.1")).toHaveLength(3);
    expect(screen.queryByText("Production")).toBeNull();
  });

  it("keeps the loading state however long the reply takes: a slow reply is not an error", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    aboutResult = () => new Promise(() => {});
    renderSettings(<SettingsApp />);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the read error and refetches on « Réessayer »", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    aboutResult = () => {
      if (fail) throw { kind: "storage" };
      return { version: "0.2.0", build_channel: "release", schema_version: 8 };
    };
    renderSettings(<SettingsApp />);
    expect(
      await screen.findByText("Harvey ne parvient pas à lire ses données. Réessayez dans un instant."),
    ).toBeInTheDocument();
    // The list still works.
    expect(screen.getAllByRole("tab")).toHaveLength(10);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Version 0.2.0")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("resets the error block when another section is picked", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    aboutResult = () => {
      throw { kind: "internal" };
    };
    renderSettings(<SettingsApp />);
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("tab", { name: "Agenda & rappels" }));
    expect(await screen.findByText("Disponible dans une prochaine version")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    spy.mockRestore();
  });

  it("shows no error block for a Maintenance refusal and reads again when maintenance ends", async () => {
    maintenance = true;
    let locked = true;
    aboutResult = () => {
      if (locked) throw { kind: "maintenance" };
      return { version: "0.3.0", build_channel: "release", schema_version: 9 };
    };
    renderSettings(<SettingsApp />);
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    expect(screen.queryByText("Impossible d’afficher cette section")).toBeNull();
    locked = false;
    maintenance = false;
    await act(() => events.maintenanceChanged.emit({ active: false, restart_required: false }));
    expect(await screen.findByText("Version 0.3.0")).toBeInTheDocument();
  });
});

describe("SettingsApp: maintenance banner", () => {
  it("shows when maintenance is already on at mount, announced politely, over any section", async () => {
    maintenance = true;
    renderSettings(<SettingsApp />);
    const banner = (await screen.findByText("Maintenance en cours")).closest("[role=status]");
    expect(banner).toHaveTextContent("Maintenance en cours");
    expect(banner).toHaveTextContent("Les réglages sont en lecture seule");
    expect(banner).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByRole("tab")).toHaveLength(10);
  });

  it("follows maintenance-changed: on, then a success banner for 4 s, then nothing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(calls).toContain("maintenance_status"));
    expect(screen.queryByText("Maintenance en cours")).toBeNull();
    await act(() => events.maintenanceChanged.emit({ active: true, restart_required: false }));
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    await act(() => events.maintenanceChanged.emit({ active: false, restart_required: false }));
    expect(await screen.findByText("Maintenance terminée")).toBeInTheDocument();
    expect(screen.getByText("Vous pouvez de nouveau modifier les réglages.")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(ENDED_BANNER_MS + 10));
    expect(screen.queryByText("Maintenance terminée")).toBeNull();
  });

  it("checks the state again while the banner is on, so a banner raised by a refused write ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(calls).toContain("maintenance_status"));
    maintenance = true;
    await act(() => events.maintenanceChanged.emit({ active: true, restart_required: false }));
    await screen.findByText("Maintenance en cours");
    maintenance = false; // the event never comes
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS + 10));
    expect(await screen.findByText("Maintenance terminée")).toBeInTheDocument();
  });

  it("re-checks when the window gets focus", async () => {
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(calls).toContain("maintenance_status"));
    maintenance = true;
    await act(() => events.maintenanceChanged.emit({ active: true, restart_required: false }));
    await screen.findByText("Maintenance en cours");
    maintenance = false;
    fireEvent.focus(window);
    expect(await screen.findByText("Maintenance terminée")).toBeInTheDocument();
  });

  it("raises the banner when a read is refused with Maintenance, and reads again at the end", async () => {
    section = "about";
    let locked = true;
    aboutResult = () => {
      if (locked) throw { kind: "maintenance" };
      return { version: "0.4.0", build_channel: "release", schema_version: 1 };
    };
    renderSettings(<SettingsApp />);
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    locked = false;
    maintenance = false;
    fireEvent.focus(window);
    expect(await screen.findByText("Version 0.4.0")).toBeInTheDocument();
  });

  it("stays silent when maintenance_status fails", async () => {
    mockIPC(
      (cmd) => {
        if (cmd === "settings_get") return { "ui.settings_section": "calendar" };
        if (cmd === "maintenance_status") throw { kind: "internal" };
      },
      { shouldMockEvents: true },
    );
    renderSettings(<SettingsApp />);
    await screen.findByText("Disponible dans une prochaine version");
    expect(screen.queryByText("Maintenance en cours")).toBeNull();
  });
});

describe("SettingsApp: Numérotation", () => {
  it("opens Listes de choix on the practice areas, its tab focused, from the warning", async () => {
    const backend = mockNumberingBackend();
    renderSettings(<SettingsApp />);
    const area = await screen.findByRole("radio", { name: "Domaine et année" });
    backend.preview = () => refused(["practice_area_id", "numbering.area_code_missing"]);
    await userEvent.click(area);
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir Listes de choix" }));
    await userEvent.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Listes de choix"));
    expect(selectedTab()).toHaveFocus();
    expect(await screen.findByRole("combobox", { name: "Liste" })).toHaveTextContent("Domaines d’activité");
  });

  it("shows the error block when the first read fails, and retries", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const backend = mockNumberingBackend();
    backend.readError = { kind: "storage" };
    renderSettings(<SettingsApp />);
    // « Général » shows until the stored section is known.
    const panel = await screen.findByRole("tabpanel", { name: "Numérotation" });
    await within(panel).findByRole("alert");
    backend.readError = null;
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("radio", { name: "Année et numéro" })).toBeChecked();
    spy.mockRestore();
  });
});

describe("SettingsApp: settings_navigate", () => {
  it("selects and focuses the section the main window asked for", async () => {
    renderSettings(<SettingsApp />);
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Général"));
    await act(() => events.settingsNavigate.emit({ section: "backup" }));
    await waitFor(() => expect(selectedTab()).toHaveTextContent("Sauvegarde"));
    expect(selectedTab()).toHaveFocus();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sauvegarde");
    // Rust stored it already: the window does not write it again.
    expect(writes).toEqual([]);
  });
});

describe("SettingsApp: announcements", () => {
  it("says the same message again when it is repeated", async () => {
    mockIPC(
      (cmd) => {
        if (cmd === "settings_get") return { "ui.settings_section": "startup" };
        if (cmd === "maintenance_status") return { active: false };
        if (cmd === "login_item_status") return "not_registered";
        if (cmd === "login_item_set") return "not_found";
      },
      { shouldMockEvents: true },
    );
    renderSettings(<SettingsApp />);
    const toggle = await screen.findByRole("switch");
    const region = document.querySelector("[role=status].sr-only") as HTMLElement;
    const texts: string[] = [];
    const observer = new MutationObserver(() => {
      if (region.textContent) texts.push(region.textContent);
    });
    observer.observe(region, { childList: true });

    for (const turn of [1, 2]) {
      await userEvent.click(toggle);
      await waitFor(() => expect(texts).toHaveLength(turn));
    }
    observer.disconnect();
    expect(texts[1]).toBe(texts[0]);
    expect(texts[0]).toMatch(/macOS ne parvient pas à vérifier/);
  });
});

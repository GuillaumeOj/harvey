import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShortcutHandler, useShortcutListener } from "@/app/shortcuts";
import { flushAll, installFlushListeners, resetRegistry, sessionCount } from "@/components/editor/autosave/registry";
import type { Doc } from "@/components/editor/autosave/session";
import { useRichTextAutosave } from "@/components/editor/autosave/useRichTextAutosave";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getToasts, openQuickCreate, QuickCreateHost, registerQuickCreateModal, toastUndo } from "@/components/ui-kit";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { doc, texts } from "@/test/autosave";
import { mockBackup } from "@/test/backup";
import { teardownTauriMocks } from "@/test/tauri";
import { RECHECK_MS, RESTORE_MIN_MS, RestoreGate } from "./RestoreGate";

const save = vi.fn(async (_doc: Doc, _expected: string) => ({ updatedAt: "v2" }));
let database = "avant";
let uninstall: () => void;

/** A page with an editor (the autosave hook as a field uses it), a query, a dialog and two shortcuts. */
function Page({ onSettings, onSearch }: { onSettings: () => void; onSearch: () => void }) {
  const note = useQuery({ queryKey: ["note"], queryFn: async () => database });
  const [open, setOpen] = useState(false);
  const autosave = useRichTextAutosave({
    recordKey: "note:1",
    value: doc("enregistré"),
    baseUpdatedAt: "v1",
    save,
    fetchLatest: async () => ({ document: null, updatedAt: "v1" }),
  });
  useShortcutListener();
  useShortcutHandler("settings", onSettings);
  useShortcutHandler("search", onSearch);
  return (
    <main>
      <h1 tabIndex={-1}>Page</h1>
      <p data-testid="note">{note.data}</p>
      <textarea
        aria-label="Note"
        onChange={(e) => autosave.editorProps.onChange(doc(e.target.value))}
        onBlur={autosave.editorProps.onBlur}
      />
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Dialogue</DialogTitle>
          <input aria-label="Champ" />
        </DialogContent>
      </Dialog>
    </main>
  );
}

async function setup(active = false, restart_required = false) {
  const backend = mockBackup();
  backend.maintenance = { active, restart_required };
  const client = createQueryClient();
  const onFreshStart = vi.fn();
  const onSettings = vi.fn();
  const onSearch = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <RestoreGate onFreshStart={onFreshStart}>
          <Page onSettings={onSettings} onSearch={onSearch} />
        </RestoreGate>
      </BackupCommandsProvider>
    </QueryClientProvider>,
  );
  await tick(10);
  return { ...view, backend, client, onFreshStart, onSettings, onSearch };
}

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const maintenance = async (active: boolean, restart_required = false) => {
  await act(() => events.maintenanceChanged.emit({ active, restart_required }));
  await tick(0);
};
const restored = async () => {
  await act(() => events.backupRestored.emit());
  await tick(0);
};
const running = () => screen.queryByRole("heading", { name: "Restauration en cours…" });
const restart = () => screen.queryByRole("heading", { name: "Rouvrez Harvey pour terminer" });
const page = () => screen.queryByText("Page");
const editor = () => screen.getByLabelText("Note");
const type = (text: string) => fireEvent.change(editor(), { target: { value: text } });
const messages = () => getToasts().map((item) => item.message);

beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
  resetRegistry();
  save.mockClear();
  database = "avant";
  uninstall = installFlushListeners();
});
afterEach(async () => {
  await teardownTauriMocks();
  uninstall();
  resetRegistry();
});

describe("the screen", () => {
  it("covers the app at once, inert, with the focus on its title", async () => {
    const { container } = await setup();
    expect(page()).toBeInTheDocument();
    await maintenance(true);
    expect(running()).toHaveFocus();
    expect(screen.getByText(/Harvey remplace vos données par celles de la sauvegarde/)).toBeInTheDocument();
    expect(container).toHaveAttribute("inert");
    expect(running()?.closest("[inert]")).toBeNull();
  });

  it("swallows the app's shortcuts, except ⌘,", async () => {
    const { onSearch, onSettings } = await setup();
    await maintenance(true);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    expect(onSearch).not.toHaveBeenCalled();
    expect(onSettings).toHaveBeenCalledOnce();
  });

  it("covers an open dialog too, which Échap and a click on the screen leave as it is", async () => {
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(screen.getByLabelText("Champ"), { target: { value: "saisi" } });
    await tick(10);
    await maintenance(true);
    expect(dialog.closest("[inert]")).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.pointerDown(screen.getByText(/Harvey remplace/));
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText("Champ")).toHaveValue("saisi");
    expect(dialog.closest("[inert]")).toBeNull();
  });

  it("an open dialog goes with the old page after a success", async () => {
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    await tick(10);
    await maintenance(true);
    await restored();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Ouvrir" })).toBeEnabled();
    expect(document.body.style.pointerEvents).not.toBe("none");
  });

  it("stays 600 ms at least", async () => {
    await setup();
    await maintenance(true);
    await tick(100);
    await maintenance(false);
    await tick(RESTORE_MIN_MS - 200);
    expect(running()).toBeInTheDocument();
    await tick(200);
    expect(running()).toBeNull();
  });
});

describe("a restore that succeeded", () => {
  it("empties the cache, goes to the dashboard, then says so", async () => {
    const { client, container, onFreshStart } = await setup();
    expect(screen.getByTestId("note")).toHaveTextContent("avant");
    toastUndo({ message: "Client archivé", onUndo: () => {} });
    await maintenance(true);
    database = "après";
    await restored();
    expect(page()).toBeNull();
    expect(client.getQueryCache().getAll()).toEqual([]);
    expect(onFreshStart).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
    expect(running()).toBeInTheDocument();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(running()).toBeNull();
    expect(container).not.toHaveAttribute("inert");
    await tick(10);
    expect(screen.getByTestId("note")).toHaveTextContent("après");
    expect(screen.getByRole("heading", { name: "Page" })).toHaveFocus();
    expect(messages()).toEqual(["Restauration terminée."]);
  });

  it("never saves the text typed before it: not on a timer, a flush, `pagehide`, the unmount or a blur", async () => {
    const { backend } = await setup();
    editor().focus();
    type("tapé après la sauvegarde");
    await maintenance(true);
    backend.maintenance = { active: true, restart_required: false };
    fireEvent.blur(editor());
    window.dispatchEvent(new Event("pagehide"));
    await tick(5000);
    expect(save).not.toHaveBeenCalled();
    const old = editor();
    await restored();
    expect(old).not.toBeInTheDocument();
    window.dispatchEvent(new Event("pagehide"));
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    window.dispatchEvent(new Event("pagehide"));
    await act(() => flushAll());
    await tick(60_000);
    expect(save).not.toHaveBeenCalled();
    expect(sessionCount()).toBe(1); // the new page's own
  });

  it("the new editor saves again, from its own snapshot", async () => {
    await setup();
    type("ancien");
    await maintenance(true);
    await restored();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    type("nouveau");
    await tick(1000);
    expect(save).toHaveBeenCalledOnce();
    expect(texts(save.mock.calls[0]?.[0] ?? null)).toEqual(["nouveau"]);
    expect(save.mock.calls[0]?.[1]).toBe("v1");
  });

  it("closes the quick-create modal, whose state outlives the app", async () => {
    const unregister = registerQuickCreateModal({
      id: "essai",
      labelKey: "nav.clients",
      render: () => <p>Création</p>,
    });
    await setup();
    const host = render(<QuickCreateHost />);
    act(() => openQuickCreate("essai"));
    expect(screen.getByText("Création")).toBeInTheDocument();
    await maintenance(true);
    await restored();
    expect(screen.queryByText("Création")).toBeNull();
    host.unmount();
    unregister();
  });
});

describe("a restore that failed", () => {
  it("gives back the same page and focus, saves the held text, and says so", async () => {
    const { backend, onFreshStart } = await setup();
    const field = editor();
    field.focus();
    type("en cours de frappe");
    await maintenance(true);
    backend.maintenance = { active: true, restart_required: false };
    await tick(5000);
    expect(save).not.toHaveBeenCalled();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(editor()).toBe(field);
    expect(field).toHaveFocus();
    expect(field).toHaveValue("en cours de frappe");
    expect(save).toHaveBeenCalledOnce();
    expect(texts(save.mock.calls[0]?.[0] ?? null)).toEqual(["en cours de frappe"]);
    expect(messages()).toEqual(["La restauration a échoué. Vos données n’ont pas changé."]);
    expect(onFreshStart).not.toHaveBeenCalled();
  });

  it("without a focus to give back, the page's heading takes it", async () => {
    await setup();
    await maintenance(true);
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(screen.getByRole("heading", { name: "Page" })).toHaveFocus();
  });
});

describe("a restart is needed", () => {
  it("says so from the event, with « Quitter », no toast, and nothing saved", async () => {
    const { backend } = await setup();
    type("texte");
    await maintenance(true);
    await maintenance(true, true);
    expect(running()).toBeNull();
    expect(restart()).toHaveFocus();
    expect(screen.getByRole("alert")).toContainElement(restart());
    backend.maintenance = { active: false, restart_required: false };
    await maintenance(false);
    await restored();
    await tick(60_000);
    expect(restart()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitter" }));
    await tick(0);
    expect(backend.count("app_quit")).toBe(1);
    expect(save).not.toHaveBeenCalled();
    expect(messages()).toEqual([]);
  });

  it("says so when the window opens, and from the recheck when the event is lost", async () => {
    const first = await setup(true, true);
    expect(restart()).toBeInTheDocument();
    first.unmount();
    const { backend } = await setup();
    await maintenance(true);
    backend.maintenance = { active: true, restart_required: true };
    await tick(RECHECK_MS);
    expect(restart()).toBeInTheDocument();
  });
});

describe("events missed", () => {
  it("a window opened during the maintenance shows the screen, then starts afresh even after a failure", async () => {
    const { onFreshStart } = await setup(true);
    expect(running()).toBeInTheDocument();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(running()).toBeNull();
    expect(page()).toBeInTheDocument();
    expect(onFreshStart).toHaveBeenCalledOnce();
    expect(messages()).toEqual(["La restauration a échoué. Vos données n’ont pas changé."]);
  });

  it("the end is lost after `backup_restored`: the recheck ends it as a success", async () => {
    const { backend, onFreshStart } = await setup();
    await maintenance(true);
    backend.maintenance = { active: true, restart_required: false };
    await restored();
    await tick(RECHECK_MS * 3);
    expect(running()).toBeInTheDocument();
    backend.maintenance = { active: false, restart_required: false };
    act(() => void window.dispatchEvent(new Event("focus")));
    await tick(10);
    expect(running()).toBeNull();
    expect(onFreshStart).toHaveBeenCalledOnce();
    expect(messages()).toEqual(["Restauration terminée."]);
  });

  it("both ends are lost: after a second look the app starts afresh, without saying how it ended or saving", async () => {
    const { onFreshStart } = await setup();
    type("perdu");
    await maintenance(true);
    await tick(RECHECK_MS);
    expect(running()).toBeInTheDocument();
    await tick(RECHECK_MS * 2);
    expect(running()).toBeNull();
    expect(onFreshStart).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
    await tick(60_000);
    expect(save).not.toHaveBeenCalled();
  });

  it("`backup_restored` alone (its start was lost) still starts afresh", async () => {
    const { onFreshStart } = await setup();
    type("ancien");
    await restored();
    expect(running()).toBeInTheDocument();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(onFreshStart).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it("a state that cannot be read keeps the screen until the event", async () => {
    const backend = (await setup()).backend;
    await maintenance(true);
    Object.defineProperty(backend, "maintenance", {
      get: () => {
        throw { kind: "internal" };
      },
    });
    await tick(RECHECK_MS * 5);
    expect(running()).toBeInTheDocument();
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(running()).toBeNull();
  });
});

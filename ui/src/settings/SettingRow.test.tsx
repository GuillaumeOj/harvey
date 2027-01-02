import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnounceContext } from "@/components/ui-kit/announce";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "@/components/ui-kit/form/saveTiming";
import { IpcError } from "@/lib/ipc";
import { MaintenanceContext } from "./context";
import { DEBOUNCE_MS, SettingRow, writeErrorMessage } from "./SettingRow";
import { renderSettings } from "./testing";

const KEY = "display.reference_only";

let stored = false;
let updates: unknown[] = [];
let failWith: unknown;

beforeEach(() => {
  stored = false;
  updates = [];
  failWith = undefined;
  mockIPC((cmd, args) => {
    if (cmd === "settings_get") return { [KEY]: stored };
    if (cmd === "settings_update") {
      if (failWith) throw failWith;
      updates.push(args);
      stored = (args as { value: boolean }).value;
      return null;
    }
  });
});
afterEach(() => {
  clearMocks();
  vi.useRealTimers();
});

const Row = ({ mode }: { mode?: "instant" | "text" }) => (
  <SettingRow settingKey={KEY} label="Référence seule" help="Aide" mode={mode ?? "instant"} controlKind="toggle">
    {(c) => (
      <input
        id={c.id}
        type="checkbox"
        checked={c.value}
        disabled={c.disabled}
        aria-invalid={c.invalid}
        aria-describedby={c.describedBy}
        onChange={(e) => c.onChange(e.target.checked)}
        onBlur={c.onCommit}
      />
    )}
  </SettingRow>
);

describe("SettingRow", () => {
  it("shows a skeleton while the value loads, then the label, help and control", async () => {
    renderSettings(<Row />);
    expect(screen.getByText("Chargement des réglages")).toBeInTheDocument();
    const box = await screen.findByRole("checkbox", { name: "Référence seule" });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription("Aide");
  });

  it("saves a toggle at once, shows « Enregistré » for 2 s, then fades it", async () => {
    const announce = vi.fn();
    renderSettings(
      <AnnounceContext value={announce}>
        <Row />
      </AnnounceContext>,
    );
    const box = await screen.findByRole("checkbox");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await act(async () => {
      fireEvent.click(box);
    });
    await waitFor(() => expect(updates).toEqual([{ key: KEY, value: true }]));
    expect(await screen.findByText("Enregistré")).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith("Référence seule\u00a0: enregistré");
    await act(() => vi.advanceTimersByTimeAsync(SAVED_VISIBLE_MS + 1));
    expect(screen.getByText("Enregistré")).toHaveClass("opacity-0");
    await act(() => vi.advanceTimersByTimeAsync(SAVED_FADE_MS + 1));
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("saves a text row after the debounce, and at once on blur", async () => {
    renderSettings(<Row mode="text" />);
    const box = await screen.findByRole("checkbox");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(box);
    expect(updates).toEqual([]);
    expect(box).toBeChecked(); // the draft shows at once
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1));
    await waitFor(() => expect(updates).toHaveLength(1));
    fireEvent.click(box);
    fireEvent.blur(box);
    await waitFor(() => expect(updates).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1));
    expect(updates).toHaveLength(2); // the debounce was cancelled by the save
  });

  it("restarts the debounce on a second edit", async () => {
    renderSettings(<Row mode="text" />);
    const box = await screen.findByRole("checkbox");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(box);
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100));
    fireEvent.click(box);
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100));
    expect(updates).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    await waitFor(() => expect(updates).toEqual([{ key: KEY, value: false }]));
  });

  it("keeps an edit made while the previous save is still in flight", async () => {
    let release: () => void = () => {};
    mockIPC((cmd, args) => {
      if (cmd === "settings_get") return { [KEY]: stored };
      if (cmd === "settings_update") {
        updates.push(args);
        stored = (args as { value: boolean }).value;
        // The first write answers only when released; later ones at once.
        if (updates.length > 1) return null;
        return new Promise<null>((resolve) => {
          release = () => resolve(null);
        });
      }
    });
    renderSettings(<Row mode="text" />);
    const box = await screen.findByRole("checkbox");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(box); // draft: on
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1));
    await waitFor(() => expect(updates).toHaveLength(1));
    fireEvent.click(box); // draft: off, typed while the first save is in flight
    await act(async () => release());
    expect(box).not.toBeChecked(); // the newer draft survived the first save settling
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1));
    await waitFor(() =>
      expect(updates).toEqual([
        { key: KEY, value: true },
        { key: KEY, value: false },
      ]),
    );
  });

  it("maps a validation error to the catalog message, rolls back, and clears it on the next change", async () => {
    renderSettings(<Row />);
    const box = await screen.findByRole("checkbox");
    failWith = { kind: "validation", field: KEY, key: "settings.invalid_type" };
    await userEvent.click(box);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cette valeur n’a pas le bon format.");
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription("Aide Cette valeur n’a pas le bon format.");
    failWith = undefined;
    await userEvent.click(box);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows the generic write failure and clears an error when focus leaves the row", async () => {
    renderSettings(
      <>
        <Row />
        <button type="button">Ailleurs</button>
      </>,
    );
    const box = await screen.findByRole("checkbox");
    failWith = { kind: "storage" };
    await userEvent.click(box);
    expect(await screen.findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    await userEvent.click(screen.getByRole("button", { name: "Ailleurs" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows the banner instead of a row error when a write answers Maintenance", async () => {
    const markActive = vi.fn();
    renderSettings(
      <MaintenanceContext value={{ active: false, markActive }}>
        <Row />
      </MaintenanceContext>,
    );
    const box = await screen.findByRole("checkbox");
    failWith = { kind: "maintenance" };
    await userEvent.click(box);
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disables the control in maintenance and drops a pending debounce", async () => {
    const view = renderSettings(
      <MaintenanceContext value={{ active: false, markActive: () => {} }}>
        <Row mode="text" />
      </MaintenanceContext>,
    );
    const box = await screen.findByRole("checkbox");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(box);
    view.rerender(
      <MaintenanceContext value={{ active: true, markActive: () => {} }}>
        <Row mode="text" />
      </MaintenanceContext>,
    );
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByRole("checkbox")).not.toBeChecked(); // rolled back
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1));
    expect(updates).toEqual([]);
  });
});

describe("writeErrorMessage", () => {
  const validation = (key: string) => new IpcError({ kind: "validation", field: "f", key });

  it("maps the two settings keys, a catalog key, and falls back otherwise", () => {
    expect(writeErrorMessage(validation("settings.unknown_key"))).toBe("Ce réglage n’existe pas.");
    expect(writeErrorMessage(validation("settings.invalid_type"))).toBe("Cette valeur n’a pas le bon format.");
    expect(writeErrorMessage(validation("settings.row.invalid"))).toBe("Valeur non valide.");
    expect(writeErrorMessage(validation("something.else"))).toBe("Valeur non valide.");
    expect(writeErrorMessage(new IpcError({ kind: "internal" }))).toBe("Une erreur inattendue est survenue.");
  });
});

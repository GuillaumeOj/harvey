import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TableSort } from "@/bindings";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { useTableSort } from "./useTableSort";

afterEach(() => clearMocks());

type SortMap = Record<string, TableSort>;

/** A fake backend holding the whole `ui.table_sorts` map; every write is recorded. */
function backend(initial: SortMap = {}) {
  const state = { map: initial, writes: [] as SortMap[] };
  mockIPC(async (cmd, args) => {
    if (cmd === "main__settings_get") return { "ui.table_sorts": state.map };
    if (cmd === "main__settings_update") {
      // Slow enough that two unchained writes would overlap.
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.map = (args as { value: SortMap }).value;
      state.writes.push(state.map);
      return null;
    }
  });
  return state;
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>{children}</SettingsCommandsProvider>
    </QueryClientProvider>
  );
  return wrapper;
}

const NAME_ASC = { column: "name", direction: "asc" } as const;
const DATE_DESC = { column: "date", direction: "desc" } as const;

describe("useTableSort", () => {
  it("without a viewId, keeps the sort in local state and writes nothing", () => {
    const state = backend();
    const { result } = renderHook(() => useTableSort(undefined, DATE_DESC), { wrapper: setup() });
    expect(result.current[0]).toEqual(DATE_DESC);
    expect(result.current[2]).toBe(true);
    act(() => result.current[1](NAME_ASC));
    expect(result.current[0]).toEqual(NAME_ASC);
    expect(state.writes).toEqual([]);
  });

  it("is not ready until the stored map is read, then returns the stored sort", async () => {
    backend({ clients: NAME_ASC });
    const { result } = renderHook(() => useTableSort("clients", DATE_DESC, ["name", "date"]), { wrapper: setup() });
    expect(result.current[2]).toBe(false);
    expect(result.current[0]).toEqual(DATE_DESC);
    await waitFor(() => expect(result.current[2]).toBe(true));
    expect(result.current[0]).toEqual(NAME_ASC);
  });

  it("ignores a stored column the table no longer has", async () => {
    backend({ clients: { column: "gone", direction: "asc" } });
    const { result } = renderHook(() => useTableSort("clients", DATE_DESC, ["name", "date"]), { wrapper: setup() });
    await waitFor(() => expect(result.current[2]).toBe(true));
    expect(result.current[0]).toEqual(DATE_DESC);
  });

  it("writes only its own entry, and deletes it when set back to the default or null", async () => {
    const state = backend({ other: DATE_DESC });
    const { result } = renderHook(() => useTableSort("clients", null), { wrapper: setup() });
    await waitFor(() => expect(result.current[2]).toBe(true));
    act(() => result.current[1](NAME_ASC));
    await waitFor(() => expect(state.map).toEqual({ other: DATE_DESC, clients: NAME_ASC }));
    act(() => result.current[1](null));
    await waitFor(() => expect(state.map).toEqual({ other: DATE_DESC }));
    expect(result.current[0]).toBeNull();
  });

  it("two views writing back to back never drop each other's entry", async () => {
    const state = backend();
    const wrapper = setup();
    const a = renderHook(() => useTableSort("clients", null), { wrapper });
    const b = renderHook(() => useTableSort("matters", null), { wrapper });
    await waitFor(() => expect(a.result.current[2] && b.result.current[2]).toBe(true));
    act(() => {
      a.result.current[1](NAME_ASC);
      b.result.current[1](DATE_DESC);
    });
    await waitFor(() => expect(state.writes).toHaveLength(2));
    expect(state.map).toEqual({ clients: NAME_ASC, matters: DATE_DESC });
    expect(state.writes[0]).toEqual({ clients: NAME_ASC });
  });

  it("throws for a view or column id the backend would refuse", () => {
    backend();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useTableSort("dueDate", null), { wrapper: setup() })).toThrow(/dueDate/);
    expect(() => renderHook(() => useTableSort("clients", null, ["name", "Due Date"]), { wrapper: setup() })).toThrow(
      /Due Date/,
    );
    quiet.mockRestore();
  });

  it("shows the chosen sort even when the write is refused", async () => {
    mockIPC((cmd) => {
      if (cmd === "main__settings_get") return { "ui.table_sorts": {} };
      if (cmd === "main__settings_update")
        throw { kind: "validation", field: "ui.table_sorts", key: "settings.invalid_value" };
    });
    const { result } = renderHook(() => useTableSort("clients", null), { wrapper: setup() });
    await waitFor(() => expect(result.current[2]).toBe(true));
    act(() => result.current[1](NAME_ASC));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(result.current[0]).toEqual(NAME_ASC);
  });
});

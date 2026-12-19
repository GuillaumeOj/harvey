import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import type { ColumnDef, TableQuery } from "./types";
import { useDataTableModel } from "./useDataTableModel";

interface Row {
  id: string;
  name: string;
  archived?: boolean;
}
const rows: Row[] = [
  { id: "1", name: "Bravo" },
  { id: "2", name: "Alpha" },
  { id: "3", name: "Charlie", archived: true },
];
const columns: ColumnDef<Row>[] = [
  { id: "name", header: "nav.clients", cell: (r) => r.name, sortValue: (r) => r.name, searchValue: (r) => r.name },
];
const getRowId = (r: Row) => r.id;
const isArchived = (r: Row) => !!r.archived;

beforeEach(() => {
  mockIPC((cmd) => (cmd === "main__settings_get" ? { "ui.table_sorts": {} } : null));
});
afterEach(() => clearMocks());

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>{children}</SettingsCommandsProvider>
  </QueryClientProvider>
);
const ids = (r: { current: { visibleRows: Row[] } }) => r.current.visibleRows.map((x) => x.id);

describe("useDataTableModel (client mode)", () => {
  it("filters, searches and sorts the rows from its own state", async () => {
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, isArchived }), { wrapper });
    expect(ids(result)).toEqual(["1", "2"]);
    act(() => result.current.toggleSort("name"));
    expect(ids(result)).toEqual(["2", "1"]);
    act(() => result.current.patch({ showArchived: true }));
    expect(ids(result)).toEqual(["2", "1", "3"]);
    act(() => result.current.patch({ search: "char" }));
    expect(ids(result)).toEqual(["3"]);
  });

  it("drops hidden rows from the selection and reports it", () => {
    const onSelectionChange = vi.fn();
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, isArchived, onSelectionChange }), {
      wrapper,
    });
    act(() => result.current.setSelection(new Set(["1", "2"])));
    onSelectionChange.mockClear();
    act(() => result.current.patch({ search: "alp" }));
    expect([...result.current.selection]).toEqual(["2"]);
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["2"]));
  });

  it("uses a controlled selection as is", () => {
    const onSelectionChange = vi.fn();
    const { result } = renderHook(
      () => useDataTableModel({ rows, getRowId, columns, selection: new Set(["1", "9"]), onSelectionChange }),
      { wrapper },
    );
    expect(onSelectionChange).toHaveBeenCalledWith(new Set(["1"]));
    expect([...result.current.selection]).toEqual(["1", "9"]);
  });
});

describe("useDataTableModel (controlled / server)", () => {
  it("gives the rows through unprocessed and reports every change", () => {
    const onQueryChange = vi.fn();
    const query: TableQuery = { sort: null, filters: {}, search: "zzz", showArchived: false };
    const { result } = renderHook(
      () => useDataTableModel({ rows, getRowId, columns, mode: "server", query, onQueryChange, isArchived }),
      { wrapper },
    );
    expect(ids(result)).toEqual(["1", "2", "3"]);
    act(() => result.current.toggleSort("name"));
    expect(onQueryChange).toHaveBeenCalledWith({ ...query, sort: { column: "name", direction: "asc" } });
    expect(result.current.query).toBe(query);
  });

  it("persists the sort of a view and reports ready once the setting is read", async () => {
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, viewId: "clients" }), { wrapper });
    await waitFor(() => expect(result.current.sortReady).toBe(true));
  });
});

describe("useDataTableModel batching", () => {
  it("keeps both of two query updates made in the same tick", () => {
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, isArchived }), { wrapper });
    act(() => {
      result.current.patch({ search: "a" });
      result.current.patch({ showArchived: true });
    });
    expect(result.current.query).toMatchObject({ search: "a", showArchived: true });
  });
});

describe("useDataTableModel sort persistence", () => {
  it("writes the setting only when the sort changes, not on every search keystroke", async () => {
    let updates = 0;
    mockIPC((cmd) => {
      if (cmd === "main__settings_update") updates += 1;
      return cmd === "main__settings_get" ? { "ui.table_sorts": {} } : null;
    });
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, viewId: "clients" }), { wrapper });
    await waitFor(() => expect(result.current.sortReady).toBe(true));
    act(() => result.current.patch({ search: "a" }));
    act(() => result.current.patch({ search: "al" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(updates).toBe(0);
    act(() => result.current.toggleSort("name"));
    await waitFor(() => expect(updates).toBe(1));
  });
});

describe("useDataTableModel toggleSort then search", () => {
  it("one settings_update and the sort stays", async () => {
    const writes: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "main__settings_update") writes.push((args as { value: unknown }).value);
      return cmd === "main__settings_get" ? { "ui.table_sorts": {} } : null;
    });
    const { result } = renderHook(() => useDataTableModel({ rows, getRowId, columns, viewId: "clients" }), { wrapper });
    await waitFor(() => expect(result.current.sortReady).toBe(true));
    act(() => {
      result.current.toggleSort("name");
      result.current.patch({ search: "a" });
      result.current.patch({ search: "al" });
    });
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ clients: { column: "name", direction: "asc" } });
    expect(result.current.query.sort).toEqual({ column: "name", direction: "asc" });
  });
});

describe("useDataTableModel restores a saved sort in controlled mode", () => {
  const query: TableQuery = { sort: null, filters: {}, search: "", showArchived: false };
  const mount = (stored: unknown, onQueryChange: (q: TableQuery) => void) => {
    mockIPC((cmd) => (cmd === "main__settings_get" ? { "ui.table_sorts": stored } : null));
    return renderHook(
      () => useDataTableModel({ rows, getRowId, columns, mode: "server", query, onQueryChange, viewId: "clients" }),
      { wrapper },
    );
  };

  it("calls onQueryChange once with the saved sort", async () => {
    const onQueryChange = vi.fn();
    const { result } = mount({ clients: { column: "name", direction: "desc" } }, onQueryChange);
    await waitFor(() => expect(onQueryChange).toHaveBeenCalledTimes(1));
    expect(onQueryChange).toHaveBeenCalledWith({ ...query, sort: { column: "name", direction: "desc" } });
    expect(result.current.sortReady).toBe(true);
  });

  it("does nothing when nothing is stored or the stored column is unknown", async () => {
    for (const stored of [{}, { clients: { column: "gone", direction: "asc" } }]) {
      const onQueryChange = vi.fn();
      const { result, unmount } = mount(stored, onQueryChange);
      await waitFor(() => expect(result.current.sortReady).toBe(true));
      await new Promise((r) => setTimeout(r, 10));
      expect(onQueryChange).not.toHaveBeenCalled();
      unmount();
    }
  });
});

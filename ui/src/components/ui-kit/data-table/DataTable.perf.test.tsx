import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageKey } from "@/i18n";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider, settingQueryKey } from "@/lib/settings";
import { DataTable } from "./DataTable";
import type { ColumnDef } from "./types";

/**
 * NFR-04 (spec decision 16): 3 000 rows × 10 columns in client mode render in under 100 ms (× 5 on CI), with fewer
 * than 100 row elements in the DOM. jsdom has no layout: the grid's size is stubbed (a 600 px viewport).
 *
 * `PERF_BUDGET_FACTOR` overrides the factor: `lefthook run check-all` sets it to CI's, since it runs this suite
 * alongside clippy and `cargo test` on the same CPU, and so does `bun run check`. A plain local `bun run test` keeps
 * the strict budget.
 */

const ROWS = 3000;
const BUDGET_MS = 100 * (Number(process.env.PERF_BUDGET_FACTOR) || (process.env.CI ? 5 : 1));
const MOUNTS = 5;
const HEADERS: MessageKey[] = [
  "nav.clients",
  "nav.prospects",
  "nav.personnes",
  "nav.societes",
  "nav.dossiers",
  "nav.temps",
  "nav.facturation",
  "nav.agenda",
  "nav.settings",
  "table.archived.badge",
];

type Row = { id: string; values: string[] };

const rows: Row[] = Array.from({ length: ROWS }, (_, i) => ({
  id: `row-${i}`,
  values: HEADERS.map((_, c) => `Cellule ${i}-${c}`),
}));

const columns: ColumnDef<Row>[] = HEADERS.map((header, c) => ({
  id: `col${c}`,
  header,
  cell: (row) => row.values[c],
  sortValue: (row) => row.values[c] ?? null,
  searchValue: (row) => row.values[c] ?? "",
}));

beforeEach(() => {
  mockIPC((cmd) => (cmd === "main__settings_get" ? { "ui.table_sorts": {} } : null));
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? 600 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? 1200 : 0;
  });
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

describe("DataTable performance", () => {
  it(`renders ${ROWS} rows × ${HEADERS.length} columns in under ${BUDGET_MS} ms, virtualised`, () => {
    // Settings already read (startup cache): the first render paints the rows.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(settingQueryKey("ui.table_sorts"), {});
    const ui = (
      <QueryClientProvider client={client}>
        <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
          <DataTable<Row> rows={rows} getRowId={(row) => row.id} columns={columns} label="nav.clients" selectable />
        </SettingsCommandsProvider>
      </QueryClientProvider>
    );
    // Each mount is a first render. The fastest of a few is the table's cost: module init, JIT and the other test
    // workers sharing the CPU only ever add time.
    const timings: number[] = [];
    for (let run = 0; run < MOUNTS; run += 1) {
      const start = performance.now();
      const { unmount } = render(ui);
      timings.push(performance.now() - start);
      if (run < MOUNTS - 1) unmount();
    }
    const elapsed = Math.min(...timings);

    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("aria-rowcount", String(ROWS + 1));
    const rendered = within(grid).getAllByRole("row").length - 1;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(100);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});

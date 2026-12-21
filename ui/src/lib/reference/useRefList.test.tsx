import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppError, events, IpcError, type RefValue_Serialize } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import {
  MAIN_SETTINGS_COMMANDS,
  SETTINGS_WINDOW_COMMANDS,
  type SettingsCommands,
  SettingsCommandsProvider,
} from "@/lib/settings";
import { refValueKeys, useRefList } from "./useRefList";

const value = (label: string): RefValue_Serialize => ({
  id: "0190-1",
  list: "note_type",
  label,
  code: null,
  color: "bordeaux",
  position: 0,
  semantic: null,
  is_default: true,
  active: true,
  in_use: false,
});

const setup = (windowCommands: SettingsCommands = SETTINGS_WINDOW_COMMANDS) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={windowCommands}>{children}</SettingsCommandsProvider>
    </QueryClientProvider>
  );
  return { client, wrapper };
};

function Probe() {
  useRefList("note_type");
  return null;
}

describe("refValueKeys", () => {
  it("roots every key at ref_value", () => {
    expect(refValueKeys.all).toEqual(["ref_value"]);
    expect(refValueKeys.list("note_type")).toEqual(["ref_value", "note_type"]);
  });
});

describe("useRefList", () => {
  beforeEach(() => mockIPC(() => undefined, { shouldMockEvents: true }));
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("returns the values and calls ref_list with the list", async () => {
    const calls: unknown[] = [];
    mockIPC(
      (cmd, args) => {
        calls.push([cmd, args]);
        return [value("Appel")];
      },
      { shouldMockEvents: true },
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useRefList("note_type"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([value("Appel")]);
    expect(calls).toEqual([["ref_list", { list: "note_type" }]]);
  });

  it("reads through main__ref_list in the main window, same query key", async () => {
    const calls: unknown[] = [];
    mockIPC(
      (cmd, args) => {
        calls.push([cmd, args]);
        return [value("Appel")];
      },
      { shouldMockEvents: true },
    );
    const { client, wrapper } = setup(MAIN_SETTINGS_COMMANDS);
    const { result } = renderHook(() => useRefList("note_type"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls).toEqual([["main__ref_list", { list: "note_type" }]]);
    expect(client.getQueryData(refValueKeys.list("note_type"))).toEqual([value("Appel")]);
  });

  it("throws without a SettingsCommandsProvider", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>,
      ),
    ).toThrow("SettingsCommandsProvider manquant");
    spy.mockRestore();
  });

  it("surfaces an error result as an IpcError carrying the AppError", async () => {
    const error: AppError = { kind: "conflict", key: "ref.in_use" };
    mockIPC(() => Promise.reject(error), { shouldMockEvents: true });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRefList("note_type"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(IpcError);
    expect((result.current.error as IpcError).error).toEqual(error);
  });

  it("refetches on an entity_changed event for ref_value", async () => {
    let label = "Avant";
    mockIPC(() => [value(label)], { shouldMockEvents: true });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => {
        useEntityChangedInvalidation();
        return useRefList("note_type");
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.data?.[0]?.label).toBe("Avant"));
    label = "Après";
    await events.entityChanged.emit({ entity: "ref_value", ids: ["0190-1"], source: "app" });
    await waitFor(() => expect(result.current.data?.[0]?.label).toBe("Après"));
  });
});

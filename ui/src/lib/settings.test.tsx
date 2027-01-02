import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IpcError } from "@/lib/ipc";
import {
  MAIN_SETTINGS_COMMANDS,
  SETTINGS_WINDOW_COMMANDS,
  type SettingsCommands,
  SettingsCommandsProvider,
  type SettingUpdate,
  useSetting,
  useUpdateSetting,
} from "@/lib/settings";

afterEach(() => clearMocks());

function setup(source: SettingsCommands = SETTINGS_WINDOW_COMMANDS) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={source}>{children}</SettingsCommandsProvider>
    </QueryClientProvider>
  );
  return { client, wrapper };
}

describe("useSetting", () => {
  it("returns the stored value and asks only for its key", async () => {
    let args: unknown;
    mockIPC((cmd, a) => {
      if (cmd === "settings_get") {
        args = a;
        return { "display.reference_only": true };
      }
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSetting("display.reference_only"), { wrapper });
    await waitFor(() => expect(result.current.data).toBe(true));
    expect(args).toEqual({ keys: ["display.reference_only"] });
  });

  it("returns the default (false) as given by the backend", async () => {
    mockIPC((cmd) => (cmd === "settings_get" ? { "display.reference_only": false } : undefined));
    const { wrapper } = setup();
    const { result } = renderHook(() => useSetting("display.reference_only"), { wrapper });
    await waitFor(() => expect(result.current.data).toBe(false));
  });

  it("surfaces an IpcError", async () => {
    mockIPC((cmd) => {
      if (cmd === "settings_get") throw { kind: "validation", field: "key", key: "settings.unknown_key" };
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSetting("display.reference_only"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(IpcError);
    expect(result.current.error?.error.kind).toBe("validation");
  });
});

describe("the window's commands", () => {
  it("reads and writes through the main wrappers when the main entry provides them", async () => {
    const seen: string[] = [];
    mockIPC((cmd) => {
      seen.push(cmd);
      if (cmd === "main__settings_get") return { "display.reference_only": true };
      if (cmd === "main__settings_update") return null;
    });
    const { wrapper } = setup(MAIN_SETTINGS_COMMANDS);
    const { result } = renderHook(() => ({ get: useSetting("display.reference_only"), set: useUpdateSetting() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.get.data).toBe(true));
    await act(() => result.current.set.mutateAsync({ key: "display.reference_only", value: false }));
    expect(seen).toEqual(["main__settings_get", "main__settings_update"]);
  });

  it("refuses to run without a provider", () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useSetting("display.reference_only"), { wrapper })).toThrow(
      "SettingsCommandsProvider",
    );
    error.mockRestore();
  });
});

describe("useUpdateSetting", () => {
  it("calls settings_update and invalidates the key's query", async () => {
    let stored = false;
    const calls: unknown[] = [];
    mockIPC((cmd, a) => {
      if (cmd === "settings_update") {
        calls.push(a);
        stored = (a as { value: boolean }).value;
        return null;
      }
      if (cmd === "settings_get") return { "display.reference_only": stored };
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ get: useSetting("display.reference_only"), set: useUpdateSetting() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.get.data).toBe(false));
    await act(() => result.current.set.mutateAsync({ key: "display.reference_only", value: true }));
    expect(calls).toEqual([{ key: "display.reference_only", value: true }]);
    await waitFor(() => expect(result.current.get.data).toBe(true));
  });

  it("shows the new value before the write returns, so a second toggle reads it", async () => {
    let release: () => void = () => {};
    mockIPC((cmd) => {
      if (cmd === "settings_get") return { "display.reference_only": false };
      if (cmd === "settings_update") return new Promise((resolve) => (release = () => resolve(null)));
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ get: useSetting("display.reference_only"), set: useUpdateSetting() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.get.data).toBe(false));
    act(() => result.current.set.mutate({ key: "display.reference_only", value: true }));
    await waitFor(() => expect(result.current.get.data).toBe(true));
    release();
  });

  it("surfaces an IpcError and puts the previous value back", async () => {
    mockIPC((cmd) => {
      if (cmd === "settings_get") return { "display.reference_only": false };
      if (cmd === "settings_update")
        throw { kind: "validation", field: "display.reference_only", key: "settings.invalid_type" };
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ get: useSetting("display.reference_only"), set: useUpdateSetting() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.get.data).toBe(false));
    await act(async () => {
      await result.current.set.mutateAsync({ key: "display.reference_only", value: true }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.set.error).toBeInstanceOf(IpcError));
    expect(result.current.get.data).toBe(false);
  });

  it("rejects a wrong value type at compile time", () => {
    // @ts-expect-error a boolean setting does not take a string
    const bad: SettingUpdate = { key: "display.reference_only", value: "yes" };
    // @ts-expect-error an unknown key does not compile
    const unknownKey: SettingUpdate = { key: "nope", value: true };
    expect([bad, unknownKey]).toHaveLength(2);
  });
});

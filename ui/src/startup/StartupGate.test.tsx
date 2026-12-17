import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOADING_DELAY_MS, LOADING_MIN_MS, StartupGate } from "@/startup/StartupGate";

afterEach(() => {
  cleanup(); // unmount (and unlisten) before the IPC mock goes away
  clearMocks();
  vi.useRealTimers();
});

function renderGate() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <StartupGate>
        <p>App prête</p>
      </StartupGate>
    </QueryClientProvider>,
  );
}

/** `app_ready` answers after `ms` with `result` (a value, or `{ error }`). */
function mockReady(ms: number, result: unknown = null, onQuit?: () => unknown) {
  mockIPC(
    (cmd) => {
      if (cmd === "app_ready")
        return new Promise((resolve, reject) =>
          setTimeout(
            () => (result && typeof result === "object" && "kind" in result ? reject(result) : resolve(result)),
            ms,
          ),
        );
      if (cmd === "app_quit") return onQuit?.();
      return undefined;
    },
    { shouldMockEvents: true },
  );
}

describe("StartupGate (fake timers)", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: false }));

  it("fast launch: nothing is drawn, then the app, with no loading screen", async () => {
    mockReady(100);
    const { container } = renderGate();
    expect(screen.queryByRole("status")).toBeNull();
    expect(container).not.toHaveTextContent("Ouverture");
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText("App prête")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS));
    expect(screen.queryByText("Ouverture de Harvey…")).toBeNull();
  });

  it("shows loading after 300 ms and keeps it 400 ms before the app", async () => {
    mockReady(LOADING_DELAY_MS + 50);
    renderGate();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1));
    expect(screen.queryByRole("status")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByRole("status")).toHaveTextContent("Ouverture de Harvey…");
    await act(() => vi.advanceTimersByTimeAsync(50)); // answer arrives 50 ms after the screen appeared
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("App prête")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_MIN_MS - 50));
    expect(screen.getByText("App prête")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("an answer after the minimum display goes straight to the app", async () => {
    mockReady(LOADING_DELAY_MS + LOADING_MIN_MS + 100);
    renderGate();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS + LOADING_MIN_MS + 100));
    expect(screen.getByText("App prête")).toBeInTheDocument();
  });

  it("an error replaces the loading screen at once, ignoring the minimum", async () => {
    mockReady(LOADING_DELAY_MS + 10, { kind: "schema_mismatch" });
    renderGate();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS));
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Version de Harvey trop ancienne");
  });

  it("an error before 300 ms never shows the loading screen", async () => {
    mockReady(50, { kind: "maintenance" });
    renderGate();
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.getByRole("alert")).toHaveTextContent("Harvey est en maintenance");
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("an unknown or malformed failure shows the fallback copy", async () => {
    mockIPC(() => Promise.reject("denied"));
    renderGate();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("alert")).toHaveTextContent("Harvey ne peut pas démarrer");
  });

  it("unmounting before the answer does not update state", async () => {
    mockReady(LOADING_DELAY_MS + 10);
    const { unmount } = renderGate();
    await act(() => vi.advanceTimersByTimeAsync(LOADING_DELAY_MS));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(errors).not.toHaveBeenCalled();
    expect(screen.queryByText("App prête")).toBeNull();
    errors.mockRestore();
  });
});

describe("StartupGate « Quitter »", () => {
  it("calls app_quit, and stays on the screen when it fails", async () => {
    const quit = vi.fn(() => Promise.reject("boom"));
    mockReady(0, { kind: "internal" }, quit);
    renderGate();
    const button = await screen.findByRole("button", { name: "Quitter" });
    await userEvent.click(button);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});

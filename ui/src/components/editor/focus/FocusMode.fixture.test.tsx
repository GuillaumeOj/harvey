// Fixture smoke (spec decision 10): the 50-page note loads into FocusMode (variant `document`) in jsdom, renders its
// blocks and round-trips through `onChange` on a first edit. No timing assertion: latency is measured in the real
// WKWebView by e2e/specs/editor-latency.e2e.ts.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { typeAtEnd } from "@/test/editor";
import fixture from "../../../../tests/fixtures/long-note-50p.json";
import type { EditorDocument } from "../schema";
import { FocusMode } from "./FocusMode";

const LOAD_TIMEOUT_MS = 20_000;

/** How many inline nodes of `type` the document holds, at any depth (children, table cells). */
function count(node: unknown, type: string): number {
  if (Array.isArray(node)) return node.reduce<number>((sum, item) => sum + count(item, type), 0);
  if (node === null || typeof node !== "object") return 0;
  const { type: own, ...rest } = node as { type?: string } & Record<string, unknown>;
  return (own === type ? 1 : 0) + Object.values(rest).reduce<number>((sum, item) => sum + count(item, type), 0);
}

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
});

it("loads the 50-page fixture without errors, renders its blocks, and emits the first edit", async () => {
  // `mention_resolve` answers « unknown » for every target: the chips stay as stored, no database needed.
  mockIPC(
    (cmd, args) => {
      if (cmd === "window_focus_fullscreen") return { fullscreen: true };
      if (cmd === "mention_resolve") return (args as { targets: unknown[] }).targets.map(() => ({ status: "unknown" }));
      return undefined;
    },
    { shouldMockEvents: true },
  );
  const errors = vi.spyOn(console, "error");
  const warnings = vi.spyOn(console, "warn");
  const onChange = vi.fn();
  const value = fixture as unknown as EditorDocument;
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <FocusMode value={value} onChange={onChange} ariaLabel="Note longue" title="Dossier" />
    </QueryClientProvider>,
  );

  // Mounting 2 275 blocks takes seconds in jsdom under a parallel suite: wait longer than the 1 s default.
  const box = await screen.findByRole("textbox", { name: "Note longue" }, { timeout: LOAD_TIMEOUT_MS });
  const topLevel = container.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer");
  expect(topLevel.length).toBe(value.length);
  expect(container.querySelectorAll(".bn-block-outer").length).toBeGreaterThan(2_000);
  // #51: the fixture's mention and date nodes are kept by the product schema and rendered as chips.
  expect(count(value, "mention")).toBeGreaterThan(0);
  expect(count(value, "date")).toBeGreaterThan(0);
  expect(container.querySelectorAll(".harvey-chip").length).toBeGreaterThanOrEqual(
    count(value, "mention") + count(value, "date"),
  );
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Mode concentration" }));
  typeAtEnd(box, "é");
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: LOAD_TIMEOUT_MS });
  const emitted = onChange.mock.calls[0]?.[0] as EditorDocument;
  expect(emitted).toHaveLength(value.length);
  // Nothing is dropped: the edit round-trips every mention and date.
  expect(count(emitted, "mention")).toBe(count(value, "mention"));
  expect(count(emitted, "date")).toBe(count(value, "date"));
  expect(errors).not.toHaveBeenCalled();
  // BlockNote's mobile viewport hint is the only warning allowed: a desktop app, index.html does not set it either.
  const viewportHint = (message: unknown) => String(message).includes("interactive-widget=resizes-content");
  expect(warnings.mock.calls.filter(([message]) => !viewportHint(message))).toEqual([]);
});

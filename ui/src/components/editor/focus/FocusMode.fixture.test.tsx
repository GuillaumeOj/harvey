// Fixture smoke (spec decision 10): the 50-page note loads into FocusMode (variant `document`) in jsdom, renders its
// blocks and round-trips through `onChange` on a first edit. No timing assertion: latency is measured in the real
// WKWebView by e2e/specs/editor-latency.e2e.ts.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import fixture from "../../../../tests/fixtures/long-note-50p.json";
import type { EditorDocument } from "../schema";
import { FocusMode } from "./FocusMode";

const LOAD_TIMEOUT_MS = 20_000;

beforeAll(() => {
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
});

it("loads the 50-page fixture without errors, renders its blocks, and emits the first edit", async () => {
  mockIPC((cmd) => (cmd === "window_focus_fullscreen" ? { fullscreen: true } : undefined), { shouldMockEvents: true });
  const errors = vi.spyOn(console, "error");
  const warnings = vi.spyOn(console, "warn");
  const onChange = vi.fn();
  const value = fixture as unknown as EditorDocument;
  const { container } = render(<FocusMode value={value} onChange={onChange} ariaLabel="Note longue" title="Dossier" />);

  // Mounting 2 275 blocks takes seconds in jsdom under a parallel suite: wait longer than the 1 s default.
  const box = await screen.findByRole("textbox", { name: "Note longue" }, { timeout: LOAD_TIMEOUT_MS });
  const topLevel = container.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer");
  expect(topLevel.length).toBe(value.length);
  expect(container.querySelectorAll(".bn-block-outer").length).toBeGreaterThan(2_000);
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Mode concentration" }));
  const view = (box as unknown as { editor: { view: EditorView } }).editor.view;
  act(() => {
    view.dispatch(view.state.tr.insertText("é", Selection.atEnd(view.state.doc).from));
  });
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: LOAD_TIMEOUT_MS });
  const emitted = onChange.mock.calls[0]?.[0] as EditorDocument;
  expect(emitted).toHaveLength(value.length);
  expect(errors).not.toHaveBeenCalled();
  // BlockNote's mobile viewport hint is the only warning allowed: a desktop app, index.html does not set it either.
  const viewportHint = (message: unknown) => String(message).includes("interactive-widget=resizes-content");
  expect(warnings.mock.calls.filter(([message]) => !viewportHint(message))).toEqual([]);
});

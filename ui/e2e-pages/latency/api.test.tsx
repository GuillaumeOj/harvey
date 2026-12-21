import { act, render, screen } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RichTextEditor } from "@/components/editor/RichTextEditor";
import type { EditorDocument } from "@/components/editor/schema";
import { createLatencyApi, findView } from "./api";
import { caretRatio, placeCursor } from "./positions";

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });
const DOC = [
  para("un"),
  { type: "codeBlock", content: [{ type: "text", text: "code();", styles: {} }] },
  { ...para("deux"), children: [para("deux bis")] },
  para("trois"),
] as unknown as EditorDocument;

beforeAll(() => {
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

afterEach(() => vi.unstubAllGlobals());

async function mounted() {
  const onChange = vi.fn();
  render(<RichTextEditor value={DOC} onChange={onChange} variant="document" ariaLabel="Note" />);
  await screen.findByRole("textbox", { name: "Note" });
  const view = findView();
  if (!view) throw new Error("no view");
  return { view, onChange };
}

describe("latency positions", () => {
  it("puts the caret at the end of the middle text block or of the last one, never in code", async () => {
    const { view } = await mounted();
    const textAt = () => view.state.selection.$from.parent.textContent;
    expect(placeCursor(view, "middle")).toBe(true);
    // Text blocks: un, deux, deux bis, trois (the code block does not count): the third is the middle one.
    expect(textAt()).toBe("deux bis");
    expect(view.state.selection.$from.parentOffset).toBe(8);
    expect(placeCursor(view, "end")).toBe(true);
    expect(textAt()).toBe("trois");
  });
});

describe("createLatencyApi", () => {
  it("is ready once the editor shows the document, and counts nested blocks", async () => {
    const api = createLatencyApi();
    const ready = api.ready();
    await mounted();
    // jsdom paints nothing: the paint wait gives up after its timeout.
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    expect(await ready).toEqual({ blocks: 5 });
  });

  it("inserts text one timed character at a time after start, and reports where the caret is", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    const { view, onChange } = await mounted();
    const api = createLatencyApi();
    api.start("end");
    await act(() => api.insert("éà"));
    expect(view.state.selection.$from.parent.textContent).toBe("troiséà");
    const { report, caret } = await api.finish();
    expect(report.samples).toBe(2);
    expect(caret).toBeGreaterThan(0.9);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());

    act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1))));
    expect(caretRatio(view)).toBeLessThan(0.1);
    expect(api.frameInterval).toBeTypeOf("function");
  });

  it("counts the settled full-screen events, and refuses to work without an editor", () => {
    const api = createLatencyApi(() => null);
    expect(api.fullscreen()).toEqual({ events: 0, fullscreen: null });
    api.onFullscreen(true);
    api.onFullscreen(false);
    expect(api.fullscreen()).toEqual({ events: 2, fullscreen: false });
    expect(() => api.start("middle")).toThrow("editor not mounted");
  });

  it("settled: waits while the layer marks a transition, then says whether an event came", async () => {
    const api = createLatencyApi(() => null);
    const marker = document.createElement("div");
    marker.setAttribute("data-fullscreen-transition", "");
    document.body.append(marker);
    const settled = api.settled(0, 2000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    api.onFullscreen(true);
    marker.remove();
    await expect(settled).resolves.toBe(true);
    // No transition requested, no event: answers after the reply grace, false.
    await expect(api.settled(1, 2000)).resolves.toBe(false);
  });
});

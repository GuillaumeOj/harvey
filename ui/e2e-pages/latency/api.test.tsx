import { act, render, screen } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A frame at once: jsdom paints nothing. */
const stubImmediateFrames = () =>
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));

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
    stubImmediateFrames();
    expect(await ready).toEqual({ blocks: 5 });
  });

  it("turns the native spell check off on the editable region only when asked", async () => {
    const { view } = await mounted();
    const api = createLatencyApi();
    api.start("end", { spellcheck: false });
    expect(view.dom.getAttribute("spellcheck")).toBe("false");
    api.start("end", { spellcheck: true });
    expect(view.dom.hasAttribute("spellcheck")).toBe(false);
    api.start("middle", { spellcheck: false });
    api.start("middle");
    expect(view.dom.hasAttribute("spellcheck")).toBe(false);
  });

  it("inserts text one timed character at a time after start, and reports where the caret is", async () => {
    stubImmediateFrames();
    const { view, onChange } = await mounted();
    const api = createLatencyApi();
    api.start("end");
    await act(() => api.insert("éà", 10));
    expect(view.state.selection.$from.parent.textContent).toBe("troiséà");
    const { report, caret } = await api.finish();
    expect(report.samples).toBe(2);
    expect(caret).toBeGreaterThan(0.9);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());

    act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1))));
    expect(caretRatio(view)).toBeLessThan(0.1);
    expect(api.frameInterval).toBeTypeOf("function");
  });

  it("inserts on a fixed schedule, and restarts it after a late character", async () => {
    const { view } = await mounted();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    // No jitter; a frame at once, so a character costs no time unless the test makes it late.
    vi.spyOn(Math, "random").mockReturnValue(0);
    stubImmediateFrames();
    const sent: number[] = [];
    const dispatch = view.dispatch.bind(view);
    const origin = performance.now();
    view.dispatch = (tr) => {
      // The editor's plugins dispatch transactions of their own: only the insertions change the document.
      if (tr.docChanged) {
        sent.push(performance.now() - origin);
        // The second character takes 250 ms to apply.
        if (sent.length === 2) vi.advanceTimersByTime(250);
      }
      dispatch(tr);
    };
    const api = createLatencyApi();
    api.start("end");
    await act(async () => {
      const inserted = api.insert("abcd", 100);
      await vi.advanceTimersByTimeAsync(1000);
      await inserted;
    });
    const gaps = sent.slice(1).map((at, i) => Math.round(at - (sent[i] ?? 0)));
    // On time, then 250 ms late (sent at once), then 100 ms from there.
    expect(gaps).toEqual([expect.closeTo(100, -1), expect.closeTo(250, -1), expect.closeTo(100, -1)]);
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

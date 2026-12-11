import { afterEach, describe, expect, it, vi } from "vitest";
import { FILE_DROP_BLOCKED_EVENT } from "../editor/guards";
import { attachDragTracking, blockOrder, type DragSnapshot, NO_DRAGS } from "./drag-tracking";

/** A `bn-container` with a side menu handle and the contenteditable, attached to the document. */
function setup() {
  const container = document.createElement("div");
  container.className = "bn-container";
  const handle = document.createElement("button");
  const editable = document.createElement("div");
  container.append(handle, editable);
  const outside = document.createElement("header");
  document.body.append(container, outside);
  let order = ["a", "b", "c"];
  let snapshot: DragSnapshot = NO_DRAGS;
  const stop = attachDragTracking(
    { dom: editable },
    () => order,
    (next) => {
      snapshot = next;
    },
  );
  return {
    container,
    handle,
    editable,
    outside,
    stop,
    setOrder: (next: string[]) => {
      order = next;
    },
    snapshot: () => snapshot,
  };
}

function fire(target: EventTarget, type: string, transfer?: { types: string[]; files?: unknown[] }) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (transfer) Object.defineProperty(event, "dataTransfer", { value: { files: [], ...transfer } });
  target.dispatchEvent(event);
  return event;
}

describe("blockOrder", () => {
  it("lists ids in document order with their parent, so a block moved into another counts", () => {
    const flat = blockOrder([{ id: "a" }, { id: "b" }]);
    const nested = blockOrder([{ id: "a", children: [{ id: "b" }] }]);
    expect(flat).toEqual(["/a", "/b"]);
    expect(nested).toEqual(["/a", "/a/b"]);
    expect(nested).not.toEqual(flat);
  });
});

describe("attachDragTracking", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("records the types of the last drop and counts drops anywhere in the window", () => {
    const t = setup();
    fire(t.editable, "drop", { types: ["text/html", "text/plain"] });
    fire(t.outside, "drop", { types: ["Files", "text/uri-list"], files: [{}, {}] });
    expect(t.snapshot().drops).toBe(2);
    expect(t.snapshot().lastDrop).toEqual({ types: ["Files", "text/uri-list"], files: 2 });
    t.stop();
  });

  it("records the types and file count of a cancelled file drop, not its names", () => {
    const t = setup();
    t.editable.dispatchEvent(
      new CustomEvent(FILE_DROP_BLOCKED_EVENT, { detail: { types: ["Files"], files: 1 }, bubbles: true }),
    );
    expect(t.snapshot().fileDropsBlocked).toBe(1);
    expect(t.snapshot().lastBlockedDrop).toEqual({ types: ["Files"], files: 1 });
    expect(JSON.stringify(t.snapshot())).not.toMatch(/\.(png|pdf)|\/Users/);
    t.stop();
  });

  it("says a block drag moved the block when the order changed after the drop", () => {
    vi.useFakeTimers();
    const t = setup();
    fire(t.handle, "dragstart");
    expect(t.snapshot().dragStarts).toBe(1);
    fire(t.editable, "drop", { types: ["blocknote/html"] });
    t.setOrder(["b", "a", "c"]); // the editor applies the drop
    vi.runAllTimers();
    expect(t.snapshot().blockMoved).toBe(true);
    t.stop();
  });

  it("says no when the drop changed nothing, or when there was no drop at all", () => {
    vi.useFakeTimers();
    const t = setup();
    fire(t.handle, "dragstart");
    fire(t.editable, "drop", { types: ["blocknote/html"] });
    vi.runAllTimers();
    expect(t.snapshot().blockMoved).toBe(false);

    t.setOrder(["a", "b", "c"]);
    fire(t.handle, "dragstart");
    fire(t.handle, "dragend"); // WebKit ended the drag, no drop reached the page
    vi.runAllTimers();
    expect(t.snapshot()).toMatchObject({ dragStarts: 2, drops: 1, blockMoved: false });
    t.stop();
  });

  it("leaves « Bloc déplacé » alone for a text drag inside the editor", () => {
    vi.useFakeTimers();
    const t = setup();
    fire(t.editable, "dragstart");
    fire(t.editable, "drop", { types: ["text/plain"] });
    vi.runAllTimers();
    expect(t.snapshot()).toMatchObject({ dragStarts: 1, drops: 1, blockMoved: undefined });
    t.stop();
  });

  it("stops listening once detached", () => {
    const t = setup();
    t.stop();
    fire(t.editable, "drop", { types: ["text/plain"] });
    expect(t.snapshot().drops).toBe(0);
  });
});

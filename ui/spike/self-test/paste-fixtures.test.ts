import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { createLinkGuard, createPasteHandler, pasteGuard } from "../editor/guards";
import { isAllowedHref } from "../editor/paste-filter";
import { schema } from "../editor/schema";
import type { SerialisableBlock } from "../editor/serialise";
import { pasteFixtures } from "../fixtures/paste";
import { analyse } from "./run";

// Same pipeline as the in-app self-test, in jsdom: each fixture is pasted through the editor's paste path.
if (!("ClipboardEvent" in globalThis)) {
  Object.assign(globalThis, {
    ClipboardEvent: class extends Event {
      clipboardData: DataTransfer | null = null;
    },
  });
}

function pasteInto(data: Record<string, string>) {
  const editor = BlockNoteEditor.create({
    schema,
    links: { isValidLink: isAllowedHref },
    pasteHandler: createPasteHandler(() => {}),
    extensions: [pasteGuard, createLinkGuard(() => {})],
  });
  editor.mount(document.createElement("div"));
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { types: Object.keys(data), getData: (type: string) => data[type] ?? "" },
  });
  editor.prosemirrorView?.dom.dispatchEvent(event);
  return editor.document as unknown as SerialisableBlock[];
}

describe("paste fixtures through the editor", () => {
  it.each(pasteFixtures().map((f) => [f.source, f] as const))("%s", (_source, fixture) => {
    const data: Record<string, string> = { "text/plain": fixture.text };
    if (fixture.html !== undefined) data["text/html"] = fixture.html;
    const blocks = pasteInto(data);
    const stats = analyse(blocks);
    const types = Object.keys(stats.blockTypes);
    expect(types.filter((t) => ["image", "video", "audio", "file"].includes(t))).toEqual([]);
    expect(stats.disallowedLinks).toBe(0);
    expect(stats.keptLinks).toBe(fixture.expect.keptLinks);
    if (fixture.expect.nestedList) expect(stats.nestedList).toBe(true);
    if (fixture.expect.bold) expect(stats.bold).toBe(true);
    if (fixture.expect.table) expect(types).toContain("table");
    if (fixture.expect.checkList) expect(types).toContain("checkListItem");
  });
});

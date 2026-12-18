import { afterEach, describe, expect, it, vi } from "vitest";
import { caretInFirstBlock, dispatchTransfer, makeEditor, unmountEditors } from "@/test/editor";
import { isAllowedHref } from "../links";
import type { HarveyBlock, HarveyEditor } from "../schema";
import { rawFixtures } from "./fixtures";
import { codeLanguageFor, DROP_BLOCKED_EVENT, isFileDrop, isForeignEditorDrop, type PasteRemoved } from "./handler";

afterEach(unmountEditors);

type Inline = { type: string; text?: string; href?: string; styles?: Record<string, unknown>; content?: unknown };

/** Every block of the document, children included. */
function allBlocks(blocks: readonly HarveyBlock[]): HarveyBlock[] {
  return blocks.flatMap((block) => [block, ...allBlocks(block.children as HarveyBlock[])]);
}

/** Inline content of a block, table cells included. */
function inlineOf(block: HarveyBlock): Inline[] {
  const content = block.content as unknown;
  if (Array.isArray(content)) return content as Inline[];
  if (content && typeof content === "object" && "rows" in content) {
    const rows = (content as { rows: { cells: unknown[] }[] }).rows;
    return rows.flatMap((row) =>
      row.cells.flatMap((cell) =>
        Array.isArray(cell) ? (cell as Inline[]) : ((cell as { content?: Inline[] }).content ?? []),
      ),
    );
  }
  return [];
}

function stats(editor: HarveyEditor) {
  const blocks = allBlocks(editor.document);
  const inline = blocks.flatMap(inlineOf);
  const texts = inline.flatMap((item) => (item.type === "link" ? ((item.content as Inline[]) ?? []) : [item]));
  const isEmpty = (block: HarveyBlock | undefined) => block?.type === "paragraph" && inlineOf(block).length === 0;
  return {
    types: new Set(blocks.map((block) => block.type)),
    nested: blocks.some((block) => block.type.endsWith("ListItem") && block.children.length > 0),
    links: inline.filter((item) => item.type === "link").map((item) => item.href ?? ""),
    bold: texts.some((item) => item.styles?.bold === true),
    coloured: texts.some((item) => item.styles?.textColor !== undefined || item.styles?.backgroundColor !== undefined),
    emptyRun: editor.document.some((block, i) => isEmpty(block) && isEmpty(editor.document[i + 1])),
  };
}

function paste(editor: HarveyEditor, data: Record<string, string>, extraTypes: string[] = []) {
  caretInFirstBlock(editor);
  return dispatchTransfer(editor, "paste", data, extraTypes);
}

const textOf = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";

describe("paste fixtures through the editor's paste path", () => {
  const cases: [
    string,
    string,
    { nested?: boolean; heading?: boolean; table?: boolean; checks?: boolean; links: number },
    string[]?,
  ][] = [
    ["word-mso-legacy", rawFixtures.wordMsoLegacy, { nested: true, table: true, links: 2 }],
    ["word-mac-webkit", rawFixtures.wordMacWebkit, { links: 0 }],
    ["wordcraft", rawFixtures.wordcraft, { heading: true, links: 0 }],
    ["pages", rawFixtures.pages, { nested: true, table: true, links: 1 }],
    ["safari", rawFixtures.safari, { nested: true, links: 1 }],
    ["chrome", rawFixtures.chrome, { nested: true, table: true, links: 1 }],
    ["google-docs", rawFixtures.googleDocs, { nested: true, table: true, checks: true, links: 2 }],
    ["notes", rawFixtures.notes, { nested: true, links: 1 }],
    ["textedit", rawFixtures.textedit, { nested: true, table: true, links: 1 }],
    ["excel", rawFixtures.excel, { table: true, links: 1 }, ["Files"]],
    ["hostile", rawFixtures.hostile, { links: 5 }],
  ];

  it.each(cases)(
    "%s: structure kept, no media, no refused link, no colour, no run of empty paragraphs",
    (_n, html, want, extra) => {
      const removed: PasteRemoved[] = [];
      const editor = makeEditor({ onSanitised: (r) => removed.push(r) });
      paste(editor, { "text/html": html, "text/plain": textOf(html) }, extra);
      const s = stats(editor);
      expect(removed).toHaveLength(1);
      expect(s.links.every(isAllowedHref)).toBe(true);
      expect(s.links).toHaveLength(want.links);
      expect(s.coloured).toBe(false);
      expect(s.emptyRun).toBe(false);
      if (want.nested) expect(s.nested).toBe(true);
      if (want.heading) expect(s.types.has("heading")).toBe(true);
      if (want.table) expect(s.types.has("table")).toBe(true);
      if (want.checks) expect(s.types.has("checkListItem")).toBe(true);
    },
  );

  it("plain text is pasted as text, without Markdown interpretation", () => {
    const editor = makeEditor();
    paste(editor, { "text/plain": "# pas un titre\n- pas une liste" });
    expect(stats(editor).types.has("heading")).toBe(false);
    expect(stats(editor).types.has("bulletListItem")).toBe(false);
    expect(JSON.stringify(editor.document)).toContain("# pas un titre");
  });
});

describe("paste handler", () => {
  it("reports what was removed, never the content", () => {
    const removed: PasteRemoved[] = [];
    const editor = makeEditor({ onSanitised: (r) => removed.push(r) });
    paste(editor, {
      "text/html":
        '<p>a <img src="https://x.test/p.png"> <a href="javascript:alert(1)">b</a> <a href="http://x.test">c</a></p>',
      "text/plain": "a b c",
    });
    expect(removed).toEqual([{ media: 1, links: 2 }]);
    expect(stats(editor).links).toEqual([]);
    expect(JSON.stringify(editor.document)).toContain("a b c");
  });

  it("keeps the plain text when the HTML sanitises to nothing", () => {
    const editor = makeEditor();
    paste(editor, { "text/html": '<img src="https://x.test/a.png">', "text/plain": "texte de secours" });
    expect(JSON.stringify(editor.document)).toContain("texte de secours");
  });

  it("Files without HTML: pastes the text if any, never a block from the file", () => {
    const editor = makeEditor();
    paste(editor, { "text/plain": "nom du fichier" }, ["Files"]);
    expect(JSON.stringify(editor.document)).toContain("nom du fichier");
    const empty = makeEditor();
    const event = paste(empty, {}, ["Files"]);
    expect(event.defaultPrevented).toBe(true);
    expect(empty.document).toHaveLength(1);
    expect(stats(empty).types).toEqual(new Set(["paragraph"]));
  });

  it("pastes plain text verbatim inside a code block, even with HTML on the clipboard", () => {
    const editor = makeEditor({}, [{ type: "codeBlock", content: "" }]);
    paste(editor, { "text/html": "<h1># titre</h1>", "text/plain": "<b>x</b>\n# y" });
    expect(editor.document[0]?.type).toBe("codeBlock");
    expect(
      inlineOf(editor.document[0] as HarveyBlock)
        .map((i) => i.text)
        .join(""),
    ).toBe("<b>x</b>\n# y");
  });

  it("turns a VS Code paste into a code block in its language, with the text escaped", () => {
    const editor = makeEditor();
    paste(editor, {
      "text/plain": 'const a = "<img src=x onerror=alert(1)>";\r\nfn()',
      "text/html": "<div><span>const a</span></div>",
      "vscode-editor-data": JSON.stringify({ mode: "typescript" }),
    });
    const code = editor.document.find((block) => block.type === "codeBlock");
    expect(code?.props).toMatchObject({ language: "typescript" });
    expect(
      inlineOf(code as HarveyBlock)
        .map((i) => i.text)
        .join(""),
    ).toBe('const a = "<img src=x onerror=alert(1)>";\nfn()');
  });

  it("maps VS Code modes to the schema's languages", () => {
    expect(codeLanguageFor("typescriptreact")).toBe("tsx");
    expect(codeLanguageFor("RUST")).toBe("rust");
    expect(codeLanguageFor("bash")).toBe("shellscript");
    expect(codeLanguageFor("cobol")).toBe("text");
    expect(codeLanguageFor(undefined)).toBe("text");
  });

  it("reads an unreadable vscode-editor-data as plain text code", () => {
    const editor = makeEditor();
    paste(editor, { "text/plain": "x", "vscode-editor-data": "{pas du json" });
    expect(editor.document.find((block) => block.type === "codeBlock")?.props).toMatchObject({ language: "text" });
  });

  it("copy and paste inside the editor keeps callouts, colours and allowed links (internal variant)", async () => {
    // A first paragraph: ProseMirror merges a pasted first block into the empty paragraph that holds the caret.
    const source = makeEditor({}, [
      { type: "paragraph", content: "avant" },
      {
        type: "callout",
        props: { variant: "error" },
        content: [{ type: "text", text: "rouge", styles: { textColor: "red" } }],
      },
      { type: "heading", props: { level: 2 }, content: [{ type: "link", href: "https://ok.test", content: "lien" }] },
    ]);
    const internal = await source.blocksToFullHTML(source.document);
    const target = makeEditor();
    paste(target, { "blocknote/html": internal, "text/html": "<p>rouge lien</p>", "text/plain": "rouge lien" });
    const callout = target.document.find((block) => block.type === "callout");
    expect(callout?.props).toMatchObject({ variant: "error" });
    expect(inlineOf(callout as HarveyBlock)[0]?.styles).toMatchObject({ textColor: "red" });
    expect(target.document.find((block) => block.type === "heading")?.props).toMatchObject({ level: 2 });
    expect(stats(target).links).toEqual(["https://ok.test"]);
  });

  it("a forged blocknote/html payload loses its bad links, media and scripts", () => {
    const removed: PasteRemoved[] = [];
    const editor = makeEditor({ onSanitised: (r) => removed.push(r) });
    const forged =
      '<div data-node-type="blockGroup"><div data-node-type="blockOuter" data-id="x"><div data-node-type="blockContainer" data-id="x">' +
      '<div data-content-type="paragraph"><p class="bn-inline-content"><a href="javascript:alert(1)" data-inline-content-type="link">piège</a>' +
      '<img src="https://x.test/t.png" onerror="alert(1)"><script>alert(2)</script></p></div></div></div>' +
      '<div data-node-type="blockOuter" data-id="y"><div data-node-type="blockContainer" data-id="y">' +
      '<div data-content-type="image" data-url="https://x.test/a.png"></div></div></div></div>';
    paste(editor, { "blocknote/html": forged, "text/plain": "piège" });
    expect(removed).toEqual([{ media: 1, links: 1 }]);
    expect(stats(editor).links).toEqual([]);
    expect(stats(editor).types.has("image" as never)).toBe(false);
    expect(JSON.stringify(editor.document)).toContain("piège");
  });

  it("falls back to the HTML or the text when a forged blocknote/html payload cannot be parsed", () => {
    const editor = makeEditor();
    // No `.bn-inline-content`: BlockNote's parse rule has no content element and ProseMirror throws.
    const broken =
      '<div data-node-type="blockGroup"><div data-node-type="blockOuter" data-id="x"><div data-node-type="blockContainer" data-id="x"><div data-content-type="paragraph"><p>x</p></div></div></div></div>';
    paste(editor, { "blocknote/html": broken, "text/html": "<h2>secours</h2>", "text/plain": "secours" });
    expect(editor.document.some((block) => block.type === "heading")).toBe(true);
    // Into an empty paragraph the same payload parses as inline text: pasted, never thrown out of the handler.
    const textOnly = makeEditor();
    expect(() => paste(textOnly, { "blocknote/html": broken, "text/plain": "texte" })).not.toThrow();
    expect(JSON.stringify(textOnly.document)).toContain('"x"');
  });

  it("ignores a paste event without clipboard data", () => {
    const editor = makeEditor();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    editor.prosemirrorView?.dom.dispatchEvent(event);
    expect(editor.document).toHaveLength(1);
  });
});

describe("drops", () => {
  it("isFileDrop: Files and file: URIs, not text that merely starts with file:", () => {
    const data = (record: Record<string, string>, extra: string[] = []) => ({
      types: [...extra, ...Object.keys(record)],
      getData: (t: string) => record[t] ?? "",
    });
    expect(isFileDrop(data({}, ["Files"]))).toBe(true);
    expect(isFileDrop(data({ "text/uri-list": "# c\nfile:///Users/x/a.pdf" }))).toBe(true);
    expect(isFileDrop(data({ "text/uri-list": "https://x.test\r\n  FILE:///a" }))).toBe(true);
    // A forged list of newlines is checked in linear time.
    const started = performance.now();
    expect(isFileDrop(data({ "text/uri-list": `${"\n".repeat(200_000)}x` }))).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
    expect(isFileDrop(data({ "text/plain": "file:///Users/x/a.pdf" }))).toBe(true);
    expect(isFileDrop(data({ "text/plain": "file:///Users/x/a.pdf" }), true)).toBe(false);
    expect(isFileDrop(data({ "text/plain": "file: dossier 12" }))).toBe(false);
    expect(isFileDrop(data({ "text/uri-list": "https://x.test" }))).toBe(false);
    expect(isFileDrop(null)).toBe(false);
  });

  it("cancels a Finder file drop on the editor and announces it without names", () => {
    const editor = makeEditor();
    const blocked = vi.fn();
    document.addEventListener(DROP_BLOCKED_EVENT, (e) => blocked((e as CustomEvent).detail), { once: true });
    const event = dispatchTransfer(editor, "drop", { "text/uri-list": "file:///Users/x/secret.pdf" }, ["Files"]);
    expect(event.defaultPrevented).toBe(true);
    expect(blocked).toHaveBeenCalledWith({ types: ["Files", "text/uri-list"], files: 0 });
    expect(JSON.stringify(blocked.mock.calls)).not.toContain("secret");
    expect(editor.document).toHaveLength(1);
  });

  it("with two editors, a drop on one is judged and announced by that editor, not the other", () => {
    const first = makeEditor();
    const second = makeEditor();
    const firstDom = first.prosemirrorView?.dom;
    const secondDom = second.prosemirrorView?.dom;
    if (!firstDom || !secondDom) throw new Error("no view");
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    firstDom.addEventListener(DROP_BLOCKED_EVENT, onFirst);
    secondDom.addEventListener(DROP_BLOCKED_EVENT, onSecond);
    const view = first.prosemirrorView;
    if (!view) throw new Error("no view");

    // A Finder drop on the first editor: blocked, announced on the first editor only.
    expect(dispatchTransfer(first, "drop", {}, ["Files"]).defaultPrevented).toBe(true);
    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(onSecond).not.toHaveBeenCalled();

    // Text that starts with file:// dragged inside the first editor is not a Finder drop for the second one either.
    // The drop then reaches ProseMirror, whose drop position needs layout (none in jsdom): no position, no insertion.
    const elementFromPoint = vi.fn(() => null);
    Object.defineProperty(document, "elementFromPoint", { value: elementFromPoint, configurable: true });
    view.dragging = { slice: view.state.doc.slice(0, 0), move: true };
    try {
      const event = dispatchTransfer(first, "drop", { "text/plain": "file:///Users/x/a.pdf" });
      expect(onFirst).toHaveBeenCalledTimes(1);
      expect(onSecond).not.toHaveBeenCalled();
      // Nobody cancelled it: ProseMirror got the drop.
      expect(event.defaultPrevented).toBe(false);
      expect(elementFromPoint).toHaveBeenCalled();
    } finally {
      view.dragging = null;
      Reflect.deleteProperty(document, "elementFromPoint");
    }
  });

  it("cancels a file drop outside the editor (WebKit would navigate) and its dragover, not other drops", () => {
    makeEditor();
    const outside = document.createElement("header");
    document.body.append(outside);
    expect(dispatchTransfer(outside, "dragover", {}, ["Files"]).defaultPrevented).toBe(true);
    expect(dispatchTransfer(outside, "drop", {}, ["Files"]).defaultPrevented).toBe(true);
    expect(dispatchTransfer(outside, "dragover", { "text/plain": "x" }).defaultPrevented).toBe(false);
    expect(dispatchTransfer(outside, "drop", { "text/plain": "x" }).defaultPrevented).toBe(false);
    outside.remove();
  });

  it("lets a page drop zone outside the editor receive the file first, and then stays out of the way", () => {
    makeEditor();
    const zone = document.createElement("section");
    document.body.append(zone);
    const received: number[] = [];
    zone.addEventListener("drop", (event) => {
      received.push(1);
      event.preventDefault();
    });
    const blocked: unknown[] = [];
    const onBlocked = (event: Event) => blocked.push(event);
    document.addEventListener(DROP_BLOCKED_EVENT, onBlocked);
    try {
      expect(dispatchTransfer(zone, "drop", {}, ["Files"]).defaultPrevented).toBe(true);
      expect(received).toEqual([1]);
      expect(blocked).toEqual([]);
    } finally {
      document.removeEventListener(DROP_BLOCKED_EVENT, onBlocked);
      zone.remove();
    }
  });

  it("shares one set of window listeners between editors and removes it with the last one", () => {
    const dropListeners = () => {
      const added = vi.spyOn(window, "addEventListener");
      return added;
    };
    const added = dropListeners();
    try {
      makeEditor();
      const afterFirst = added.mock.calls.filter(([type]) => type === "drop" || type === "dragover").length;
      expect(afterFirst).toBe(3);
      makeEditor();
      expect(added.mock.calls.filter(([type]) => type === "drop" || type === "dragover").length).toBe(afterFirst);
      const outside = document.createElement("header");
      document.body.append(outside);
      // One announcement per drop, not one per editor.
      const blocked: Event[] = [];
      document.addEventListener(DROP_BLOCKED_EVENT, (event) => blocked.push(event), { once: true });
      dispatchTransfer(outside, "drop", {}, ["Files"]);
      expect(blocked).toHaveLength(1);
      outside.remove();
      unmountEditors();
      // Nothing left listening: a file drop outside is no longer cancelled by us.
      const late = document.createElement("header");
      document.body.append(late);
      expect(dispatchTransfer(late, "drop", {}, ["Files"]).defaultPrevented).toBe(false);
      late.remove();
    } finally {
      added.mockRestore();
    }
  });

  it("cancels a blocknote/html drop that no editor of the window started", () => {
    const editor = makeEditor();
    expect(isForeignEditorDrop({ types: ["blocknote/html"], getData: () => "" })).toBe(true);
    const event = dispatchTransfer(editor, "drop", { "blocknote/html": "<p>x</p>", "text/plain": "x" });
    expect(event.defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.document)).not.toContain('"x"');
  });

  it("allows a blocknote/html drag started by an editor of the window", () => {
    const editor = makeEditor();
    const view = editor.prosemirrorView;
    if (!view) throw new Error("no view");
    view.dragging = { slice: view.state.doc.slice(0, 0), move: true };
    try {
      expect(isForeignEditorDrop({ types: ["blocknote/html"], getData: () => "" })).toBe(false);
    } finally {
      view.dragging = null;
    }
  });

  it("sanitises HTML that ProseMirror imports from a drop (transformPastedHTML)", () => {
    const removed: PasteRemoved[] = [];
    const editor = makeEditor({ onSanitised: (r) => removed.push(r) });
    const view = editor.prosemirrorView;
    if (!view) throw new Error("no view");
    let out = "";
    const guard = view.state.plugins.find((plugin) =>
      (plugin as unknown as { key: string }).key.startsWith("harveyPasteGuard"),
    );
    out =
      guard?.props.transformPastedHTML?.call(
        guard,
        '<p><a href="javascript:x()">a</a><img src="https://x.test/i.png"></p>',
        view,
      ) ?? "";
    expect(out).toBe("<p>a</p>");
    expect(removed).toEqual([{ media: 1, links: 1 }]);
  });
});

describe("no content in logs (spec §3.20)", () => {
  it("logs nothing while pasting hostile content, refusing links and cancelling drops", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    try {
      const editor = makeEditor();
      paste(editor, { "text/html": rawFixtures.hostile, "text/plain": "secret" });
      paste(editor, { "blocknote/html": '<p><a href="javascript:x()">secret</a></p>', "text/plain": "secret" });
      dispatchTransfer(editor, "drop", { "text/uri-list": "file:///secret" }, ["Files"]);
      editor.insertInlineContent([{ type: "link", href: "javascript:secret()", content: "secret" }]);
      for (const spy of spies) {
        expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret|javascript|https?:/);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

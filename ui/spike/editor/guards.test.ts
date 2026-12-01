import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it, vi } from "vitest";
import { createLinkGuard, createPasteHandler, isFileDrop, pasteGuard } from "./guards";
import { isAllowedHref } from "./paste-filter";
import { schema } from "./schema";

// jsdom has no ClipboardEvent; ProseMirror's pasteText/pasteHTML construct one.
if (!("ClipboardEvent" in globalThis)) {
  Object.assign(globalThis, {
    ClipboardEvent: class extends Event {
      clipboardData: DataTransfer | null = null;
    },
  });
}

function makeEditor(onRejected = vi.fn(), onCapture = vi.fn()) {
  const editor = BlockNoteEditor.create({
    schema,
    links: { isValidLink: isAllowedHref },
    pasteHandler: createPasteHandler(onCapture),
    extensions: [pasteGuard, createLinkGuard(onRejected)],
  });
  editor.mount(document.createElement("div"));
  return editor;
}

const links = (editor: ReturnType<typeof makeEditor>) => JSON.stringify(editor.document).match(/"href":"[^"]*"/g) ?? [];

describe("link guard", () => {
  it("removes a link with a refused scheme created through the API (⌘K path), keeps the text", () => {
    const onRejected = vi.fn();
    const editor = makeEditor(onRejected);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.setTextCursorPosition(first, "end");
    editor.createLink("http://exemple.test", "clair");
    editor.createLink("javascript:alert(1)", "js");
    expect(links(editor)).toEqual([]);
    expect(onRejected).toHaveBeenCalledWith("http://exemple.test");
    expect(onRejected).toHaveBeenCalledWith("javascript:alert(1)");
  });

  it("keeps an allowed link", () => {
    const editor = makeEditor();
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.setTextCursorPosition(first, "end");
    editor.createLink("https://exemple.test", "ok");
    expect(links(editor)).toEqual(['"href":"https://exemple.test"']);
  });

  it("refuses bad links inserted as inline content and in replaced blocks", () => {
    const editor = makeEditor();
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.replaceBlocks(
      [first],
      [
        {
          type: "paragraph",
          content: [
            { type: "link", href: "file:///etc/passwd", content: "fichier" },
            { type: "link", href: "mailto:a@exemple.test", content: "courriel" },
          ],
        },
      ],
    );
    expect(links(editor)).toEqual(['"href":"mailto:a@exemple.test"']);
  });
});

describe("paste handler", () => {
  function paste(editor: ReturnType<typeof makeEditor>, data: Record<string, string>) {
    const clipboardData = {
      types: Object.keys(data),
      getData: (type: string) => data[type] ?? "",
    } as unknown as DataTransfer;
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    editor.prosemirrorView?.dom.dispatchEvent(event);
  }

  it("keeps mentions, dates and callouts on copy/paste inside the editor (blocknote/html)", () => {
    // Headless (not mounted): BlockNote renders the React blocks to HTML only in that mode.
    const source = BlockNoteEditor.create({ schema });
    source.replaceBlocks(source.document, [
      {
        type: "paragraph",
        content: [
          {
            type: "mention",
            props: { entity: "person", id: "0b7e5c1a-0000-4000-8000-000000000001", label: "Camille" },
          },
          " le ",
          { type: "date", props: { date: "2027-03-12" } },
        ],
      },
      { type: "callout", props: { variant: "warning" }, content: "Attention" },
    ]);
    const internal = source.blocksToFullHTML(source.document);
    const target = makeEditor();
    paste(target, { "blocknote/html": internal, "text/html": "<p>@Camille le 12/03/2027</p>", "text/plain": "x" });
    const json = JSON.stringify(target.document);
    expect(json).toContain('"type":"mention"');
    expect(json).toContain('"date":"2027-03-12"');
    expect(json).toContain('"variant":"warning"');
  });

  it("still refuses bad links and media in a forged blocknote/html", () => {
    const editor = makeEditor();
    paste(editor, {
      "blocknote/html": '<p><a href="javascript:alert(1)">js</a> <img src="https://x.test/p.png"></p>',
      "text/plain": "js",
    });
    const json = JSON.stringify(editor.document);
    expect(links(editor)).toEqual([]);
    expect(json).not.toMatch(/"type":"(image|video|audio|file)"/);
    expect(json).toContain("js");
  });

  it("filters text/html: no image, only allowed links, structure kept, capture reported", () => {
    const onCapture = vi.fn();
    const editor = makeEditor(vi.fn(), onCapture);
    paste(editor, {
      "text/html":
        '<h5>Titre</h5><p><img src="https://x.test/p.png" alt="alt"><a href="http://x.test">clair</a> ' +
        '<a href="https://x.test/ok">ok</a></p><ul><li>a<ul><li>b</li></ul></li></ul>',
      "text/plain": "Titre",
    });
    const json = JSON.stringify(editor.document);
    expect(json).not.toMatch(/"type":"(image|video|audio|file)"/);
    expect(links(editor)).toEqual(['"href":"https://x.test/ok"']);
    expect(json).toContain('"level":3');
    expect(json).toContain("alt");
    const list = editor.document.find((b) => b.type === "bulletListItem");
    expect(list?.children[0]?.type).toBe("bulletListItem");
    expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ types: ["text/html", "text/plain"] }));
  });

  it("pastes text/plain as text: no Markdown blocks, no HTML; Tiptap paste rules still apply (finding)", () => {
    const editor = makeEditor();
    paste(editor, { "text/plain": '- puce\n**gras** <img src="https://x.test/p.png">' });
    const json = JSON.stringify(editor.document);
    expect(json).not.toContain("bulletListItem");
    expect(json).not.toMatch(/"type":"(image|video|audio|file)"/);
    expect(json).toContain('"text":"- puce"');
    // Finding for #50: the bold mark paste rule (`**x**`) and autolink run on plain text; linkify keeps the `">`.
    expect(json).toContain('"text":"gras","styles":{"bold":true}');
    expect(json).toContain(String.raw`"href":"https://x.test/p.png\">"`);
  });
});

describe("paste in a code block", () => {
  it("pastes the plain text verbatim even when HTML is on the clipboard", () => {
    const editor = makeEditor();
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.replaceBlocks([first], [{ type: "codeBlock", content: "" }]);
    const code = editor.document[0];
    if (!code) throw new Error("no block");
    editor.setTextCursorPosition(code, "start");
    const data: Record<string, string> = { "text/html": "<p><b>a</b></p><p>b</p>", "text/plain": "a\nb" };
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", {
      value: { types: Object.keys(data), getData: (type: string) => data[type] ?? "" } as unknown as DataTransfer,
    });
    editor.prosemirrorView?.dom.dispatchEvent(event);
    expect(editor.document.map((block) => block.type)).toEqual(["codeBlock"]);
    expect(JSON.stringify(editor.document[0]?.content)).toContain(String.raw`"text":"a\nb"`);
  });
});

describe("file drops", () => {
  const data = (entries: Record<string, string>, files = false) => ({
    types: [...(files ? ["Files"] : []), ...Object.keys(entries)],
    getData: (type: string) => entries[type] ?? "",
  });

  it("recognises Finder drops: Files, file: URIs in text/uri-list or text/plain", () => {
    expect(isFileDrop(data({}, true))).toBe(true);
    expect(isFileDrop(data({ "text/uri-list": "file:///Users/exemple/Documents/note.pdf" }))).toBe(true);
    expect(isFileDrop(data({ "text/uri-list": "# commentaire\nfile:///tmp/a" }))).toBe(true);
    expect(isFileDrop(data({ "text/plain": "FILE:///tmp/a" }))).toBe(true);
  });

  it("lets text, HTML and web-link drops through", () => {
    expect(isFileDrop(null)).toBe(false);
    expect(isFileDrop(data({ "text/plain": "du texte" }))).toBe(false);
    expect(isFileDrop(data({ "text/plain": "File: rapport annuel" }))).toBe(false);
    expect(isFileDrop(data({ "text/html": "<p>x</p>", "text/plain": "x" }))).toBe(false);
    expect(isFileDrop(data({ "text/uri-list": "https://exemple.test", "text/plain": "https://exemple.test" }))).toBe(
      false,
    );
  });

  it("cancels a file drop on the editor before ProseMirror sees it, inserting nothing", () => {
    const editor = makeEditor();
    const before = JSON.stringify(editor.document);
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: data(
        { "text/uri-list": "file:///Users/exemple/x.png", "text/plain": "file:///Users/exemple/x.png" },
        true,
      ),
    });
    editor.prosemirrorView?.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.document)).toBe(before);
  });
});

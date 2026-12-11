import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it, vi } from "vitest";
import { dispatchTransfer, makeEditor, type TestEditor } from "../test-utils";
import { type ClipboardCapture, countBlockNodes, isFileDrop } from "./guards";
import { schema } from "./schema";

const links = (editor: TestEditor) => JSON.stringify(editor.document).match(/"href":"[^"]*"/g) ?? [];

describe("link guard", () => {
  it("removes a link with a refused scheme created through the API (⌘K path), keeps the text", () => {
    const onRejected = vi.fn();
    const editor = makeEditor({ onLinkRejected: onRejected });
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
  const paste = (editor: TestEditor, data: Record<string, string>) => dispatchTransfer(editor, "paste", data);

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
    const editor = makeEditor({ onClipboard: onCapture });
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
    const capture: ClipboardCapture = onCapture.mock.calls[0]?.[0];
    expect(capture.types).toEqual(["text/html", "text/plain"]);
    expect(capture.payloads["text/plain"]).toBe("Titre");
    expect(capture.filtered).toContain("<h3>Titre</h3>");
    expect(capture.filtered?.length).toBeLessThan(capture.payloads["text/html"]?.length ?? 0);
    expect(capture.docAfter).not.toBe(capture.docBefore);
    // The heading, the paragraph and two list items, net of the empty paragraph the paste replaced.
    expect(countBlockNodes(capture.docAfter) - countBlockNodes(capture.docBefore)).toBe(3);
  });

  it("keeps the plain text, not the raw HTML, when the HTML filters to nothing", () => {
    const editor = makeEditor();
    paste(editor, { "text/html": "<svg><text>secret</text></svg><canvas></canvas>", "text/plain": "texte brut" });
    const json = JSON.stringify(editor.document);
    expect(json).toContain('"text":"texte brut"');
    expect(json).not.toContain("secret");
  });

  describe("with Files on the clipboard", () => {
    const table =
      "<table><tbody><tr><td>Poste</td><td>Montant</td></tr><tr><td>Honoraires</td><td>1 200</td></tr></tbody></table>";
    const pasteWith = (data: Record<string, string>, types: string[]) => {
      const editor = makeEditor();
      const event = dispatchTransfer(editor, "paste", data, types);
      return { editor, event, json: JSON.stringify(editor.document) };
    };
    const noMedia = (json: string) => expect(json).not.toMatch(/"type":"(image|video|audio|file)"/);

    it("pastes the filtered HTML when text/html comes with Files (Excel, Numbers: HTML, text, image)", () => {
      const { json, event } = pasteWith({ "text/html": table, "text/plain": "Poste\tMontant" }, ["Files"]);
      expect(event.defaultPrevented).toBe(true);
      expect(json).toContain('"type":"table"');
      expect(json).toContain("Honoraires");
      noMedia(json);
    });

    it("pastes the filtered HTML whatever the order of the types WebKit reports", () => {
      const onCapture = vi.fn();
      const editor = makeEditor({ onClipboard: onCapture });
      dispatchTransfer(editor, "paste", { "text/html": table, "text/plain": "x" }, ["text/plain", "Files"]);
      expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ types: expect.arrayContaining(["Files"]) }));
      expect(JSON.stringify(editor.document)).toContain("Honoraires");
    });

    it("inserts nothing for Files alone (image-only copy)", () => {
      const { editor, event, json } = pasteWith({}, ["Files"]);
      expect(event.defaultPrevented).toBe(true);
      expect(editor.document).toHaveLength(1);
      expect(json).not.toContain('"text":"');
      noMedia(json);
    });

    it("pastes the plain text when Files comes with text/plain only", () => {
      const { json } = pasteWith({ "text/plain": "Montant : 1 200" }, ["Files"]);
      expect(json).toContain('"text":"Montant : 1 200"');
      noMedia(json);
    });

    it("pastes the plain text, not the HTML, inside a code block", () => {
      const editor = makeEditor();
      const first = editor.document[0];
      if (!first) throw new Error("no block");
      editor.updateBlock(first, { type: "codeBlock" });
      editor.setTextCursorPosition(first, "end");
      dispatchTransfer(editor, "paste", { "text/html": table, "text/plain": "a\tb" }, ["Files"]);
      const json = JSON.stringify(editor.document);
      expect(json).toContain("a");
      expect(json).not.toContain('"type":"table"');
    });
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
    dispatchTransfer(editor, "paste", { "text/html": "<p><b>a</b></p><p>b</p>", "text/plain": "a\nb" });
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
    const file = "file:///Users/exemple/x.png";
    const event = dispatchTransfer(editor, "drop", { "text/uri-list": file, "text/plain": file }, ["Files"]);
    expect(event.defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.document)).toBe(before);
  });
});

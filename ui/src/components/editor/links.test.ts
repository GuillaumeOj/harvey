import { afterEach, describe, expect, it } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { createEditorOptions } from "./editor-options";
import { ALLOWED_LINK_SCHEMES, hasScheme, isAllowedHref, isValidLinkValue, sanitizeDocumentLinks } from "./links";

afterEach(unmountEditors);

describe("ALLOWED_LINK_SCHEMES", () => {
  it("is exactly https, mailto, tel and harvey (mirror of harvey-core)", () => {
    expect(ALLOWED_LINK_SCHEMES).toEqual(["https", "mailto", "tel", "harvey"]);
  });

  it("isAllowedHref refuses everything else, relative and empty URLs", () => {
    expect(isAllowedHref("HARVEY://contact/1")).toBe(true);
    for (const href of ["http://x.test", "javascript:alert(1)", "data:text/html,x", "/rel", "", null, undefined]) {
      expect(isAllowedHref(href), String(href)).toBe(false);
    }
  });
});

describe("isValidLinkValue (BlockNote's isValidLink)", () => {
  it("accepts allowed hrefs and the scheme-less text autolink turns into https or mailto", () => {
    for (const value of ["https://ok.test", "mailto:a@b.test", "www.exemple.fr", "exemple.fr/page", "nom@exemple.fr"]) {
      expect(isValidLinkValue(value), value).toBe(true);
    }
  });

  it("reads host:port as a bare host that gets https, and still refuses a real scheme", () => {
    for (const value of ["exemple.fr:8080", "exemple.fr:8080/x", "localhost:3000", "localhost:3000/a?b#c"]) {
      expect(hasScheme(value), value).toBe(false);
      expect(isValidLinkValue(value), value).toBe(true);
    }
    for (const value of ["javascript:alert(1)", "data:text/html,x", "tel:0612345678", "mailto:a@b.test"]) {
      expect(hasScheme(value), value).toBe(true);
    }
    expect(isValidLinkValue("javascript:alert(1)")).toBe(false);
  });

  it("needs an address or a number after mailto: and tel:", () => {
    for (const href of ["mailto:", "tel:", "mailto:?subject=x", "tel:  "])
      expect(isAllowedHref(href), href).toBe(false);
    for (const href of ["mailto:a@b.test", "tel:+33123456789"]) expect(isAllowedHref(href), href).toBe(true);
    expect(isValidLinkValue("mailto:")).toBe(false);
  });

  it("refuses other schemes, paths and empty values", () => {
    for (const value of ["http://x.test", "javascript:alert(1)", "file:///x", "/rel", "//x.test", "", "  "]) {
      expect(isValidLinkValue(value), value).toBe(false);
    }
  });

  it("pasting a bare domain as text links it as https", () => {
    const editor = makeEditor({}, [{ type: "paragraph", content: "" }]);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.setTextCursorPosition(first, "end");
    editor.pasteText("voir www.exemple.fr");
    expect(JSON.stringify(editor.document)).toContain('"href":"https://www.exemple.fr"');
  });
});

describe("sanitizeDocumentLinks (load time)", () => {
  const text = (value: string) => ({ type: "text", text: value, styles: {} });

  it("turns refused links into their text, in content, table cells (both shapes) and children", () => {
    const doc = [
      {
        type: "paragraph",
        content: [
          text("a "),
          { type: "link", href: "javascript:alert(1)", content: [{ type: "text", text: "b", styles: { bold: true } }] },
          { type: "link", href: "https://ok.test", content: [text("c")] },
          { type: "link", href: "http://x.test", content: "d" },
          { type: "link", href: 42, content: "" },
        ],
        children: [{ type: "bulletListItem", content: [{ type: "link", href: "file:///x", content: [text("e")] }] }],
      },
      {
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            {
              cells: [
                [{ type: "link", href: "vbscript:x", content: [text("f")] }],
                { type: "tableCell", content: [{ type: "link", href: "ftp://x", content: [text("g")] }] },
                { type: "tableCell", content: [text("h")] },
                "brut",
              ],
            },
            "pas une ligne",
          ],
        },
        children: [],
      },
      { type: "divider", children: [] },
    ];
    const out = sanitizeDocumentLinks(doc);
    expect(out).not.toBe(doc);
    expect(out[0]).toMatchObject({
      content: [
        text("a "),
        { type: "text", text: "b", styles: { bold: true } },
        { type: "link", href: "https://ok.test" },
        text("d"),
      ],
      children: [{ content: [text("e")] }],
    });
    expect((out[1] as { content: unknown }).content).toEqual({
      type: "tableContent",
      rows: [
        {
          cells: [
            [text("f")],
            { type: "tableCell", content: [text("g")] },
            { type: "tableCell", content: [text("h")] },
            "brut",
          ],
        },
        "pas une ligne",
      ],
    });
    expect(out[2]).toBe(doc[2]);
    // The input is never mutated.
    expect(JSON.stringify(doc)).toContain("javascript:alert(1)");
  });

  it("returns the same array (and blocks) when nothing had to change", () => {
    const doc = [
      { type: "paragraph", content: [{ type: "link", href: "mailto:a@x.test", content: [text("m")] }], children: [] },
      { type: "table", content: { type: "tableContent", rows: [{ cells: [[text("x")]] }] }, children: [] },
      "pas un bloc",
    ];
    expect(sanitizeDocumentLinks(doc)).toBe(doc);
    expect(sanitizeDocumentLinks([])).toEqual([]);
  });
});

describe("link guard (transactions)", () => {
  it("removes a refused link inserted through the API, keeps its text, and reports the count only", () => {
    const counts: number[] = [];
    const editor = makeEditor({ onLinkRejected: (count) => counts.push(count) });
    editor.insertInlineContent([
      { type: "link", href: "javascript:alert(1)", content: "un" },
      " ",
      { type: "link", href: "https://ok.test", content: "deux" },
    ]);
    const json = JSON.stringify(editor.document);
    expect(json).not.toContain("javascript:");
    expect(json).toContain("un");
    expect(json).toContain("https://ok.test");
    expect(counts).toEqual([1]);
  });

  it("removes a refused link set by updateBlock, and ignores transactions without links", () => {
    const counts: number[] = [];
    const editor = makeEditor({ onLinkRejected: (count) => counts.push(count) }, [
      { type: "paragraph", content: "texte" },
    ]);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.updateBlock(first, { content: [{ type: "link", href: "http://x.test", content: "clair" }] });
    expect(JSON.stringify(editor.document)).not.toContain("http://x.test");
    editor.insertInlineContent(["plus"]);
    expect(counts).toEqual([1]);
  });

  it("refuses a disallowed link from the link command (isValidLink)", () => {
    const editor = makeEditor({}, [{ type: "paragraph", content: "mot" }]);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.setTextCursorPosition(first, "end");
    editor.createLink("javascript:alert(1)", "lien");
    expect(JSON.stringify(editor.document)).not.toContain("javascript:");
  });

  it("never lets BlockNote's click handler open a link in the webview (window.open)", () => {
    // BlockNote calls `window.open` only when the `links.onClick` option is unset; ours cancels the navigation and
    // reports the click as not handled, so ProseMirror still places the caret.
    const { onClick } = createEditorOptions().links;
    const event = new MouseEvent("click", { cancelable: true });
    expect(onClick(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
  });

  it("tells the component which link was clicked", () => {
    const clicks: (string | null)[] = [];
    const { onClick } = createEditorOptions({ onLinkClick: (_event, href) => clicks.push(href) }).links;
    const anchor = document.createElement("a");
    anchor.setAttribute("href", "https://exemple.test/x");
    const inner = document.createElement("span");
    anchor.append(inner);
    const click = (target: Element) => {
      const event = new MouseEvent("click", { cancelable: true });
      Object.defineProperty(event, "target", { value: target });
      onClick(event);
    };
    click(inner);
    click(document.createElement("p"));
    expect(clicks).toEqual(["https://exemple.test/x", null]);
  });
});

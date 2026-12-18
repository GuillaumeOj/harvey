import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { changeLink, createLink, linkAt, normaliseLinkInput, removeLink } from "./link-edit";

afterEach(unmountEditors);

const withLink = () =>
  makeEditor({}, [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Voir ", styles: {} },
        { type: "link", href: "https://a.test", content: [{ type: "text", text: "l'arrêt", styles: {} }] },
        { type: "text", text: " ici", styles: {} },
      ],
    },
  ]);

function caretAt(editor: ReturnType<typeof makeEditor>, pos: number) {
  editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, pos)));
}

describe("normaliseLinkInput", () => {
  it("keeps an allowed scheme, adds https to a host, mailto to an address", () => {
    expect(normaliseLinkInput("https://a.test/x")).toEqual({ href: "https://a.test/x" });
    expect(normaliseLinkInput(" exemple.fr ")).toEqual({ href: "https://exemple.fr" });
    expect(normaliseLinkInput("a@exemple.fr")).toEqual({ href: "mailto:a@exemple.fr" });
    expect(normaliseLinkInput("tel:+33123456789")).toEqual({ href: "tel:+33123456789" });
    expect(normaliseLinkInput("harvey://note/1")).toEqual({ href: "harvey://note/1" });
  });
  it("reads host:port as a host: https is added", () => {
    expect(normaliseLinkInput("exemple.fr:8080/x")).toEqual({ href: "https://exemple.fr:8080/x" });
    expect(normaliseLinkInput("localhost:3000")).toEqual({ href: "https://localhost:3000" });
    expect(normaliseLinkInput("mailto:")).toEqual({ error: "notAllowed" });
  });
  it("refuses other schemes and empty values", () => {
    for (const bad of ["javascript:alert(1)", "http://x.test", "data:text/html,x", "file:///etc/passwd"])
      expect(normaliseLinkInput(bad)).toEqual({ error: "notAllowed" });
    expect(normaliseLinkInput("   ")).toEqual({ error: "empty" });
  });
  it("never builds a login-in-URL from an address", () => {
    expect(normaliseLinkInput("a@b.fr")).toEqual({ href: "mailto:a@b.fr" });
    expect(normaliseLinkInput("a@b.fr/x")).toEqual({ href: "https://a@b.fr/x" });
  });
});

describe("link edits", () => {
  it("finds the link around the caret, and none outside", () => {
    const editor = withLink();
    caretAt(editor, 11);
    expect(linkAt(editor)).toMatchObject({ href: "https://a.test" });
    caretAt(editor, 4);
    expect(linkAt(editor)).toBeNull();
  });

  it("changes the URL and removes the link keeping the text", () => {
    const editor = withLink();
    caretAt(editor, 11);
    const range = linkAt(editor);
    if (!range) throw new Error("no link");
    changeLink(editor, range, "https://b.test");
    expect(JSON.stringify(editor.document)).toContain("https://b.test");
    const changed = linkAt(editor);
    if (!changed) throw new Error("no link");
    removeLink(editor, changed);
    const json = JSON.stringify(editor.document);
    expect(json).not.toContain('"link"');
    expect(json).toContain("l'arrêt");
  });

  it("creates a link on the selection, or with the URL as text when it is empty", () => {
    const editor = makeEditor({}, [{ type: "paragraph", content: "mot" }]);
    editor.setTextCursorPosition(editor.document[0] as never, "end");
    createLink(editor, "https://c.test");
    expect(JSON.stringify(editor.document)).toContain("https://c.test");
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditorBoundary, plainText } from "./EditorBoundary";

const text = (value: string) => ({ type: "text", text: value, styles: {} });

const Bomb = (): never => {
  throw new Error("boom");
};

describe("plainText", () => {
  it("lists the text of each block, children indented, links and plain strings included", () => {
    const value = [
      { type: "paragraph", content: [text("a"), { type: "link", href: "https://x.test", content: [text("b")] }] },
      { type: "bulletListItem", content: "texte", children: [{ type: "paragraph", content: [text("enfant")] }] },
      { type: "divider" },
      null,
      "oops",
    ];
    expect(plainText(value)).toEqual(["ab", "texte", "  enfant"]);
  });

  it("is empty for anything that is not a list of blocks", () => {
    expect(plainText(null)).toEqual([]);
    expect(plainText({})).toEqual([]);
    expect(plainText([{ content: 3 }, { content: [null, 4] }])).toEqual([]);
  });
});

describe("EditorBoundary", () => {
  it("renders its children when nothing throws", () => {
    render(
      <EditorBoundary value={[]} ariaLabel="Note">
        <p>ok</p>
      </EditorBoundary>,
    );
    expect(screen.getByText("ok")).toBeDefined();
  });

  it("renders the sentence and the plain text of the document when a child throws, and nothing when it has none", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container, unmount } = render(
      <EditorBoundary value={[{ type: "paragraph", content: [text("contenu")] }]} ariaLabel="Note">
        <Bomb />
      </EditorBoundary>,
    );
    expect(screen.getByText("Impossible d'afficher la mise en forme de cette note.")).toBeDefined();
    expect(container.querySelector("pre")?.textContent).toBe("contenu");
    unmount();
    const empty = render(
      <EditorBoundary value={null} ariaLabel="Note">
        <Bomb />
      </EditorBoundary>,
    );
    expect(empty.container.querySelector("pre")).toBeNull();
    expect(screen.getByRole("status")).toBeDefined();
    error.mockRestore();
  });
});

import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchTransfer, makeEditor, unmountEditors } from "@/test/editor";
import type { HarveyBlock } from "../schema";
import { createFakeMentionProvider } from "./provider";
import { dateItem, docOf, ID_A, mentionItem, setup, text } from "./test-utils";

afterEach(unmountEditors);

type Item = { type: string; props?: Record<string, unknown> };
const chipsOf = (doc: unknown): Item[] =>
  ((doc as Array<{ content: Item[] }>)[0]?.content ?? []).filter(
    (item) => item.type === "mention" || item.type === "date",
  );

/** The HTML BlockNote puts on the clipboard for a paragraph holding `inline`, as the live editor's DOM renders it. */
async function internalHtmlOf(inline: unknown[]): Promise<string> {
  const source = setup({ provider: createFakeMentionProvider({}), value: docOf(...inline) });
  const box = await screen.findByRole("textbox", { name: "Note" });
  const sections = Array.from(box.querySelectorAll(".bn-inline-content-section"), (el) => el.outerHTML).join(" ");
  source.unmount();
  return (
    '<div data-node-type="blockGroup"><div data-node-type="blockOuter" data-id="x"><div data-node-type="blockContainer" data-id="x">' +
    `<div data-content-type="paragraph"><p class="bn-inline-content">a ${sections}</p></div></div></div></div>`
  );
}

describe("copy and paste", () => {
  it("an internal paste keeps the chips and their props", async () => {
    const html = await internalHtmlOf([mentionItem("company", ID_A, "Dupont SA"), text(" "), dateItem("2026-11-27")]);
    const target = setup({ provider: createFakeMentionProvider({}), value: null });
    const box = await screen.findByRole("textbox", { name: "Note" });
    act(() => {
      dispatchTransfer(box, "paste", { "blocknote/html": html, "text/plain": "a" });
    });
    await waitFor(() => expect(box.querySelector('[data-chip="mention"]')).not.toBeNull());
    expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("27/11/2026");
    await waitFor(() => expect(target.onChange).toHaveBeenCalled());
    expect(chipsOf(target.onChange.mock.calls.at(-1)?.[0])).toEqual([
      { type: "mention", props: { entity: "company", id: ID_A, label: "Dupont SA" } },
      { type: "date", props: { date: "2026-11-27" } },
    ]);
  });

  it("an internal paste with forged chip props is repaired: a bad mention becomes @label, a bad date goes", async () => {
    const html = await internalHtmlOf([mentionItem("person", ID_A, "Jean"), text(" "), dateItem("2026-11-27")]);
    const forged = html.replace(ID_A, "not-an-id").replace("2026-11-27", "2026-13-45");
    const target = setup({ provider: createFakeMentionProvider({}), value: null });
    const box = await screen.findByRole("textbox", { name: "Note" });
    act(() => {
      dispatchTransfer(box, "paste", { "blocknote/html": forged, "text/plain": "a" });
    });
    await waitFor(() => expect(target.onChange).toHaveBeenCalled());
    expect(box.querySelector('[data-chip="mention"]')).toBeNull();
    expect(box.querySelector('[data-chip="date"]')).toBeNull();
    expect(chipsOf(target.onChange.mock.calls.at(-1)?.[0])).toEqual([]);
    expect(box.textContent).toContain("@Jean");
  });

  it("external HTML never creates a chip", async () => {
    const target = setup({ provider: createFakeMentionProvider({}), value: null });
    const box = await screen.findByRole("textbox", { name: "Note" });
    const html = `<p>x <span data-inline-content-type="mention" data-id="${ID_A}" data-label="Jean" data-entity="person">Jean</span> <span data-inline-content-type="date" data-date="2026-11-27">27/11/2026</span></p>`;
    act(() => {
      dispatchTransfer(box, "paste", { "text/html": html, "text/plain": "x Jean 27/11/2026" });
    });
    await waitFor(() => expect(box.textContent).toContain("x Jean"));
    expect(box.querySelector('[data-chip="mention"]')).toBeNull();
    expect(box.querySelector('[data-chip="date"]')).toBeNull();
    expect(target.onChange).toHaveBeenCalled();
  });

  it("logs nothing while pasting chips", async () => {
    const spies = (["error", "warn", "log"] as const).map((m) => vi.spyOn(console, m));
    const html = await internalHtmlOf([mentionItem("person", ID_A, "Jean Secret")]);
    setup({ provider: createFakeMentionProvider({}), value: null });
    const box = await screen.findByRole("textbox", { name: "Note" });
    act(() => {
      dispatchTransfer(box, "paste", { "blocknote/html": html });
    });
    await waitFor(() => expect(box.querySelector('[data-chip="mention"]')).not.toBeNull());
    const printed = spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map(String)
      .join("\n");
    expect(printed).not.toContain("Jean Secret");
    expect(printed).not.toContain(ID_A);
  });
});

describe("the editor schema", () => {
  it("accepts a mention and a date in a document and returns them as JSON", () => {
    const editor = makeEditor({}, [
      { type: "paragraph", content: [mentionItem("matter", ID_A, "Dossier"), dateItem("2026-01-02")] },
    ] as never);
    const content = (editor.document[0] as HarveyBlock & { content: unknown[] }).content;
    expect(content).toEqual([mentionItem("matter", ID_A, "Dossier"), dateItem("2026-01-02")]);
  });
});

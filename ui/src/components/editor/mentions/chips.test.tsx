import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeMentionProvider } from "./provider";
import { dateItem, docOf, ID_A, ID_B, mentionItem, setup, text } from "./test-utils";

const openLink = vi.hoisted(() => vi.fn());
vi.mock("@/lib/open-link", () => ({ openLink }));

beforeEach(() => openLink.mockClear());
afterEach(() => vi.restoreAllMocks());

/** Leaves time for what must not happen; what lands meanwhile (a resolution) is rendered. */
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const chip = (container: HTMLElement, kind = "mention") =>
  container.querySelector<HTMLElement>(`[data-chip="${kind}"]`);

describe("mention chip", () => {
  it("shows the stored snapshot while the resolution is pending, and when the target is unknown", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(text("Voir "), mentionItem("person", ID_A, "Jean Dupont")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toBe("Jean Dupont");
    expect(el.getAttribute("role")).toBe("link");
    expect(el.getAttribute("aria-label")).toBe("Jean Dupont, Personne");
    await pause(30);
    expect(chip(container)?.textContent).toBe("Jean Dupont");
  });

  it("shows the current label, in place, once it is resolved", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({
        resolved: { [`person:${ID_A}`]: { label: "Jean Dupont-Martin", archived: false } },
      }),
      value: docOf(mentionItem("person", ID_A, "Jean Dupont")),
    });
    await waitFor(() => expect(chip(container)?.textContent).toBe("Jean Dupont-Martin"));
    expect(chip(container)?.getAttribute("aria-label")).toBe("Jean Dupont-Martin, Personne");
  });

  it("styles an archived target and says so in its name", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({
        resolved: { [`company:${ID_A}`]: { label: "Dupont SA", archived: true } },
      }),
      value: docOf(mentionItem("company", ID_A, "Dupont SA")),
    });
    await waitFor(() => expect(chip(container)?.getAttribute("data-state")).toBe("archived"));
    expect(chip(container)?.getAttribute("aria-label")).toBe("Dupont SA, Société, archivé");
    expect(chip(container)?.querySelector("svg")?.getAttribute("class")).toContain("lucide-archive");
  });

  it("shows « élément supprimé » for a deleted target, never the old label, and does not open", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({ resolved: { [`matter:${ID_A}`]: "deleted" } }),
      value: docOf(mentionItem("matter", ID_A, "Secret 2019")),
    });
    await waitFor(() => expect(chip(container)?.getAttribute("data-state")).toBe("deleted"));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toBe("élément supprimé");
    expect(container.textContent).not.toContain("Secret 2019");
    expect(el.getAttribute("role")).toBeNull();
    expect(el.querySelector("svg")).toBeNull();
    fireEvent.click(el);
    expect(openLink).not.toHaveBeenCalled();
  });

  it.each([
    ["person", "Personne"],
    ["company", "Société"],
    ["matter", "Dossier"],
  ])("a %s chip is named with its type", async (entity, type) => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(mentionItem(entity, ID_A, "X")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    expect(chip(container)?.getAttribute("aria-label")).toBe(`X, ${type}`);
  });

  it("a click opens harvey://entity/id, in edit and in read-only mode", async () => {
    const edit = setup({ provider: createFakeMentionProvider({}), value: docOf(mentionItem("person", ID_A, "Jean")) });
    await screen.findByRole("textbox", { name: "Note" });
    fireEvent.click(chip(edit.container) as HTMLElement);
    expect(openLink).toHaveBeenLastCalledWith(`harvey://person/${ID_A}`);
    edit.unmount();

    const readOnly = setup({
      provider: createFakeMentionProvider({}),
      readOnly: true,
      value: docOf(mentionItem("matter", ID_B, "Dossier")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    fireEvent.click(chip(readOnly.container) as HTMLElement);
    expect(openLink).toHaveBeenLastCalledWith(`harvey://matter/${ID_B}`);
  });

  it("↩ on the chip opens it", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(mentionItem("person", ID_A, "Jean")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    fireEvent.keyDown(chip(container) as HTMLElement, { key: "Enter" });
    expect(openLink).toHaveBeenCalledWith(`harvey://person/${ID_A}`);
  });

  it("a disabled editor does not open: it is inert and dimmed", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      disabled: true,
      value: docOf(mentionItem("person", ID_A, "Jean")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    expect(container.querySelector(".harvey-editor")?.hasAttribute("inert")).toBe(true);
    expect(container.querySelector(".harvey-editor")?.getAttribute("data-disabled")).not.toBeNull();
  });

  it("falls back to the snapshot when the resolve fails, and logs nothing", async () => {
    const spies = (["error", "warn", "log", "info"] as const).map((m) => vi.spyOn(console, m));
    const { container } = setup({
      provider: createFakeMentionProvider({ failResolve: true }),
      value: docOf(mentionItem("person", ID_A, "Jean Dupont")),
    });
    await pause(50);
    expect(chip(container)?.textContent).toBe("Jean Dupont");
    // BlockNote and React may warn about the environment; nothing may carry the label or the id.
    const printed = spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map(String)
      .join("\n");
    expect(printed).not.toContain("Jean Dupont");
    expect(printed).not.toContain(ID_A);
  });

  it("refetches the person chips when `person` is invalidated", async () => {
    const provider = createFakeMentionProvider({
      resolved: { [`person:${ID_A}`]: { label: "Avant", archived: false } },
    });
    const resolve = vi.spyOn(provider, "resolve");
    const { container, client } = setup({ provider, value: docOf(mentionItem("person", ID_A, "Jean")) });
    await waitFor(() => expect(chip(container)?.textContent).toBe("Avant"));
    expect(resolve).toHaveBeenCalledTimes(1);
    await client.invalidateQueries({ queryKey: ["person"] });
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
  });

  it("N chips make one resolve call", async () => {
    const provider = createFakeMentionProvider({});
    const resolve = vi.spyOn(provider, "resolve");
    setup({
      provider,
      value: docOf(
        mentionItem("person", ID_A, "A"),
        text(" "),
        mentionItem("company", ID_B, "B"),
        text(" "),
        mentionItem("person", ID_A, "A"),
      ),
    });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await pause(30);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]?.[0]).toHaveLength(2);
  });
});

describe("date chip", () => {
  it("shows jj/mm/aaaa and names itself with the long form", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(dateItem("2026-11-27")),
      readOnly: true,
    });
    await screen.findByRole("textbox", { name: "Note" });
    const el = chip(container, "date") as HTMLElement;
    expect(el.textContent).toBe("27/11/2026");
    expect(el.getAttribute("aria-label")).toBe("vendredi 27 novembre 2026");
    expect(el.getAttribute("role")).toBeNull();
  });

  it("is a button that opens the picker in edit mode, and does not in read-only mode", async () => {
    const edit = setup({ provider: createFakeMentionProvider({}), value: docOf(dateItem("2026-11-27")) });
    await screen.findByRole("textbox", { name: "Note" });
    const el = chip(edit.container, "date") as HTMLElement;
    expect(el.getAttribute("role")).toBe("button");
    expect(el.getAttribute("aria-label")).toBe("vendredi 27 novembre 2026, sélecteur de date");
    fireEvent.click(el);
    expect(await screen.findByRole("dialog", { name: "Choisir une date" })).toBeDefined();
    edit.unmount();

    const readOnly = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(dateItem("2026-11-27")),
      readOnly: true,
    });
    await screen.findByRole("textbox", { name: "Note" });
    fireEvent.click(chip(readOnly.container, "date") as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("document round trip", () => {
  it("loads mentions and dates without emitting onChange, and drops nothing valid", async () => {
    const { container, onChange } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(text("a "), mentionItem("person", ID_A, "Jean"), text(" le "), dateItem("2026-11-27")),
    });
    await screen.findByRole("textbox", { name: "Note" });
    expect(chip(container)).not.toBeNull();
    expect(chip(container, "date")).not.toBeNull();
    await pause(30);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("turns an invalid mention into text @label and drops an invalid date", async () => {
    const { container } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(text("x "), mentionItem("person", "not-a-uuid", "Jean"), text(" "), dateItem("2026-02-30")),
    });
    const box = await screen.findByRole("textbox", { name: "Note" });
    expect(chip(container)).toBeNull();
    expect(chip(container, "date")).toBeNull();
    expect(box.textContent).toContain("@Jean");
  });
});

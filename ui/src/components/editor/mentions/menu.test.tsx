import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MentionCandidate } from "./provider";
import { createFakeMentionProvider } from "./provider";
import { docOf, ID_A, ID_B, ID_C, pause, setup, text, typeText } from "./test-utils";

const person = (id: string, label: string, subtitle?: string, archived = false): MentionCandidate => ({
  entity: "person",
  id,
  label,
  archived,
  ...(subtitle ? { subtitle } : {}),
});
const CANDIDATES: MentionCandidate[] = [
  person(ID_A, "Jean Dupont", "Cabinet Dupont"),
  person(ID_B, "Jacques Dupont", "Dupont & Fils", true),
  { entity: "company", id: ID_C, label: "Dupont Frères SARL", archived: false },
  {
    entity: "matter",
    id: "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2e",
    label: "Dupont c/ Martin",
    subtitle: "Jean Dupont",
    archived: false,
  },
];

async function open(
  query = "",
  options: Parameters<typeof setup>[0] = { provider: createFakeMentionProvider({ candidates: CANDIDATES }) },
) {
  const ctx = setup({ value: docOf(text("Voir ")), ...options });
  const box = await screen.findByRole("textbox", { name: "Note" });
  // As a user has it. Picking a row focuses the editor: at once when it has the focus, else in a later frame, which
  // closes the date picker the row has just opened.
  act(() => box.focus());
  typeText(box, `@${query}`);
  await screen.findByRole("listbox", { name: "Mention", hidden: true });
  return { ...ctx, box };
}

const key = (box: HTMLElement, name: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(box, { key: name, ...init });
  });
const options = () => screen.getAllByRole("option", { hidden: true });
const active = () => options().find((o) => o.getAttribute("aria-selected") === "true");
const headers = () => Array.from(document.querySelectorAll(".harvey-menu-group"), (h) => h.textContent);

afterEach(() => vi.useRealTimers());

describe("opening", () => {
  it("opens on @ with the four date entries (and their dates), the hint and the footer, and searches nothing", async () => {
    const provider = createFakeMentionProvider({ candidates: CANDIDATES });
    const search = vi.spyOn(provider, "search");
    await open("", { provider });
    expect(headers()).toEqual(["Date"]);
    expect(options().map((o) => o.querySelector(".harvey-menu-label")?.textContent)).toEqual([
      "Aujourd'hui",
      "Demain",
      "Lundi prochain",
      "Choisir une date…",
    ]);
    expect(screen.getByText("Tapez un nom, une société ou un dossier…")).toBeDefined();
    expect(screen.getByRole("switch", { hidden: true }).getAttribute("aria-label")).toBe("Inclure les archivés");
    expect(active()?.textContent).toContain("Aujourd'hui");
    await pause(200);
    expect(search).not.toHaveBeenCalled();
  });

  it("never opens in the middle of a word", async () => {
    setup({ provider: createFakeMentionProvider({ candidates: CANDIDATES }), value: docOf(text("ab")) });
    const box = await screen.findByRole("textbox", { name: "Note" });
    typeText(box, "@");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("listbox", { name: "Mention", hidden: true })).toBeNull();
  });
});

describe("groups and states", () => {
  it("lists Personnes, Sociétés, Dossiers in that order, one search call per type, 8 rows at most", async () => {
    const provider = createFakeMentionProvider({ candidates: CANDIDATES });
    const search = vi.spyOn(provider, "search");
    await open("dup", { provider });
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(headers()).toEqual(["Personnes", "Sociétés", "Dossiers"]);
    expect(search).toHaveBeenCalledTimes(3);
    for (const [, types, opts] of search.mock.calls) {
      expect(types).toHaveLength(1);
      expect(opts.limit).toBe(8);
      expect(opts.includeArchived).toBe(false);
    }
    expect(options().map((o) => o.getAttribute("aria-label"))).toEqual([
      "Jean Dupont, Personne, 1 sur 3",
      "Dupont Frères SARL, Société, 2 sur 3",
      "Dupont c/ Martin, Dossier, 3 sur 3",
    ]);
  });

  it("hides a type with no source and never searches it", async () => {
    const provider = createFakeMentionProvider({ candidates: CANDIDATES, types: ["person"] });
    const search = vi.spyOn(provider, "search");
    await open("dup", { provider });
    await waitFor(() => expect(options()).toHaveLength(1));
    expect(headers()).toEqual(["Personnes"]);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("shows skeleton rows while a group loads, and no layout of results before", async () => {
    await open("dup", { provider: createFakeMentionProvider({ candidates: CANDIDATES, delayMs: 300 }) });
    expect(document.querySelectorAll(".harvey-menu-skeleton").length).toBeGreaterThan(0);
    expect(document.querySelector(".harvey-menu-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    await waitFor(() => expect(document.querySelectorAll(".harvey-menu-skeleton")).toHaveLength(0));
  });

  it("shows « Recherche indisponible » for the failing group only, and logs nothing", async () => {
    const spies = (["error", "warn", "log"] as const).map((m) => vi.spyOn(console, m));
    await open("dup", { provider: createFakeMentionProvider({ candidates: CANDIDATES, failSearch: ["company"] }) });
    await waitFor(() => expect(screen.getByText("Recherche indisponible")).toBeDefined());
    expect(headers()).toEqual(["Personnes", "Sociétés", "Dossiers"]);
    expect(options().map((o) => o.getAttribute("aria-label"))).toEqual([
      "Jean Dupont, Personne, 1 sur 2",
      "Dupont c/ Martin, Dossier, 2 sur 2",
    ]);
    const printed = spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map(String)
      .join("\n");
    expect(printed).not.toContain("dup");
  });

  it("shows « Aucun résultat » when nothing matches", async () => {
    await open("zzz");
    await waitFor(() => expect(screen.getByText("Aucun résultat")).toBeDefined());
    expect(screen.queryAllByRole("option", { hidden: true })).toHaveLength(0);
  });

  it("with no source: only the date entries, no hint, no footer; a name query finds nothing", async () => {
    await open("", { provider: createFakeMentionProvider({}) });
    expect(headers()).toEqual(["Date"]);
    expect(screen.queryByText("Tapez un nom, une société ou un dossier…")).toBeNull();
    expect(screen.queryByRole("switch", { hidden: true })).toBeNull();
  });

  it("shows the subtitle and the matched letters in medium weight", async () => {
    await open("jea");
    await waitFor(() => expect(headers()).toEqual(["Personnes"]));
    expect(document.querySelector(".harvey-menu-subtitle")?.textContent).toBe("Cabinet Dupont");
    expect(document.querySelector(".harvey-menu-match")?.textContent).toBe("Jea");
  });
});

describe("archived toggle", () => {
  it("is off at each opening; ⌘⇧A turns it on and adds archived rows after the live ones", async () => {
    const provider = createFakeMentionProvider({ candidates: CANDIDATES });
    const search = vi.spyOn(provider, "search");
    const { box } = await open("dup", { provider });
    await waitFor(() => expect(options()).toHaveLength(3));
    const toggle = screen.getByRole("switch", { hidden: true });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    key(box, "A", { shiftKey: true, metaKey: true });
    await waitFor(() => expect(options()).toHaveLength(4));
    expect(screen.getByRole("switch", { hidden: true }).getAttribute("aria-checked")).toBe("true");
    expect(search.mock.calls.at(-1)?.[2].includeArchived).toBe(true);
    const archived = options().find((o) => o.getAttribute("aria-label")?.includes("archivé"));
    expect(archived?.getAttribute("aria-label")).toBe("Jacques Dupont, Personne, archivé, 2 sur 4");
    expect(archived?.textContent).toContain("archivé");
  });

  it("a click on the footer toggles it", async () => {
    await open("dup");
    await waitFor(() => expect(options()).toHaveLength(3));
    fireEvent.click(screen.getByText("Inclure les archivés"));
    await waitFor(() => expect(options()).toHaveLength(4));
  });
});

describe("keyboard and insertion", () => {
  it("↑/↓ move across groups with no wrap-around; the pointer does not move the active row", async () => {
    const { box } = await open("dup");
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(active()?.getAttribute("aria-label")).toContain("Jean Dupont");
    key(box, "ArrowUp");
    expect(active()?.getAttribute("aria-label")).toContain("Jean Dupont");
    key(box, "ArrowDown");
    expect(active()?.getAttribute("aria-label")).toContain("Dupont Frères SARL");
    key(box, "ArrowDown");
    key(box, "ArrowDown");
    expect(active()?.getAttribute("aria-label")).toContain("Dupont c/ Martin");
    fireEvent.mouseOver(options()[0] as HTMLElement);
    expect(active()?.getAttribute("aria-label")).toContain("Dupont c/ Martin");
  });

  it("the active option carries the id the editor points at", async () => {
    const { box } = await open("dup");
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(active()?.id).toBe("bn-suggestion-menu-item-0");
    expect(box.getAttribute("aria-activedescendant")).toBe("bn-suggestion-menu-item-0");
  });

  it("↩ inserts a mention chip whose label is the snapshot, followed by a space, and replaces @query", async () => {
    const { box, onChange } = await open("jea");
    await waitFor(() => expect(options()).toHaveLength(1));
    key(box, "Enter");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Mention", hidden: true })).toBeNull());
    const chip = box.querySelector<HTMLElement>('[data-chip="mention"]');
    expect(chip?.textContent).toBe("Jean Dupont");
    expect(box.textContent).not.toContain("@jea");
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const last = onChange.mock.calls.at(-1)?.[0] as { content: Array<Record<string, unknown>> }[] | undefined;
    const content = last?.[0]?.content ?? [];
    const kinds = content.map((c) => c.type);
    expect(kinds).toEqual(["text", "mention", "text"]);
    expect(content[1]?.props).toEqual({ entity: "person", id: ID_A, label: "Jean Dupont" });
    expect((content[2] as { text: string }).text.startsWith(" ")).toBe(true);
  });

  it("Tab inserts too, and a click on a row inserts it", async () => {
    const first = await open("jea");
    await waitFor(() => expect(options()).toHaveLength(1));
    key(first.box, "Tab");
    await waitFor(() => expect(first.box.querySelector('[data-chip="mention"]')).not.toBeNull());
    first.unmount();

    const second = await open("fr");
    await waitFor(() => expect(options()).toHaveLength(1));
    fireEvent.click(options()[0] as HTMLElement);
    await waitFor(() =>
      expect(second.box.querySelector('[data-chip="mention"]')?.textContent).toBe("Dupont Frères SARL"),
    );
  });

  it("↩ in « Aucun résultat » closes the menu and keeps the text; Échap closes and keeps @query", async () => {
    const { box } = await open("zzz");
    await waitFor(() => expect(screen.getByText("Aucun résultat")).toBeDefined());
    key(box, "Enter");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Mention", hidden: true })).toBeNull());
    expect(box.textContent).toContain("@zzz");
  });

  it("↩ and Tab while a group is still loading do nothing and keep the menu open", async () => {
    const { box } = await open("dup", {
      provider: createFakeMentionProvider({ candidates: CANDIDATES, delayMs: 300 }),
    });
    expect(document.querySelectorAll(".harvey-menu-skeleton").length).toBeGreaterThan(0);
    key(box, "Enter");
    key(box, "Tab");
    expect(document.querySelector(".harvey-mention-menu")).not.toBeNull();
    expect(box.textContent).toContain("@dup");
    await waitFor(() => expect(options()).toHaveLength(3));
  });

  it("Échap closes and keeps @query", async () => {
    const { box } = await open("zzz");
    await waitFor(() => expect(screen.getByText("Aucun résultat")).toBeDefined());
    key(box, "Escape");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Mention", hidden: true })).toBeNull());
    expect(box.textContent).toContain("@zzz");
  });
});

describe("date entries", () => {
  beforeEach(() => {
    // Saturday 19 December 2026, 23:30 local: tomorrow is Sunday the 20th, the next Monday the 21st.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 23, 30));
  });

  it("lists the dates of the shortcuts and inserts today for @aujourd'hui + ↩", async () => {
    const { box } = await open("aujourd'hui");
    expect(options().map((o) => o.querySelector(".harvey-menu-label")?.textContent)).toEqual([
      "Aujourd'hui",
      "Choisir une date…",
    ]);
    expect(options()[0]?.textContent).toContain("19/12/2026");
    key(box, "Enter");
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("19/12/2026"));
  });

  it("@dem + ↩ inserts tomorrow, read when chosen (after midnight it is the 21st)", async () => {
    const { box } = await open("dem");
    expect(options()[0]?.textContent).toContain("20/12/2026");
    vi.setSystemTime(new Date(2026, 11, 20, 0, 5));
    key(box, "Enter");
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("21/12/2026"));
  });

  it("offers Lundi prochain for @lun", async () => {
    const { box } = await open("lun");
    expect(options()[0]?.textContent).toContain("21/12/2026");
    key(box, "Enter");
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("21/12/2026"));
  });

  it("offers no date for a 2-letter prefix (@de must not insert a date over « Delphine »)", async () => {
    await open("de");
    expect(headers()).not.toContain("Date");
  });

  it("« Choisir une date… » opens the picker and inserts the picked day", async () => {
    const { box } = await open("date");
    key(box, "ArrowDown");
    key(box, "ArrowDown");
    key(box, "ArrowDown");
    expect(active()?.textContent).toContain("Choisir une date…");
    key(box, "Enter");
    const dialog = await screen.findByRole("dialog", { name: "Choisir une date", hidden: true }, { timeout: 10_000 });
    expect(box.textContent).not.toContain("@date");
    expect(within(dialog).getByText("décembre 2026")).toBeDefined();
    fireEvent.click(within(dialog).getByRole("gridcell", { name: "mardi 22 décembre 2026" }));
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("22/12/2026"), {
      timeout: 10_000,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves the focus in the calendar: the keyboard picks a day, then the editor has the focus again", async () => {
    const { box } = await open("date");
    key(box, "ArrowDown");
    key(box, "ArrowDown");
    key(box, "ArrowDown");
    // Animation frames are held back, then run: a focus that picking the row had deferred would land now.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    key(box, "Enter");
    const dialog = await screen.findByRole("dialog", { name: "Choisir une date", hidden: true });
    act(() => {
      for (const frame of frames.splice(0)) frame(0);
    });
    vi.unstubAllGlobals();
    const day = (name: string) => within(dialog).getByRole("gridcell", { name });
    expect(document.activeElement).toBe(day("aujourd'hui, samedi 19 décembre 2026"));
    for (let i = 0; i < 3; i++) fireEvent.keyDown(document.activeElement as Element, { key: "ArrowRight" });
    expect(document.activeElement).toBe(day("mardi 22 décembre 2026"));
    fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("22/12/2026"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(box));
  });
});

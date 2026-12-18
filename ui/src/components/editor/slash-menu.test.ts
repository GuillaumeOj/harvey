import { afterEach, describe, expect, it, vi } from "vitest";
import { caretInFirstBlock, makeEditor, unmountEditors } from "@/test/editor";
import {
  buildSlashMenuItems,
  filterSlashMenuItems,
  getSlashMenuItems,
  MARKDOWN_HINTS,
  normaliseSearch,
  SLASH_MENU_KEYS,
} from "./slash-menu";

afterEach(unmountEditors);

describe("slash menu items", () => {
  it("are exactly the 13 items of the spec, in order, with French labels and the design's groups", () => {
    const items = getSlashMenuItems(makeEditor());
    expect(items.map((item) => item.key)).toEqual([...SLASH_MENU_KEYS]);
    expect(items.map((item) => item.title)).toEqual([
      "Texte",
      "Titre 1",
      "Titre 2",
      "Titre 3",
      "Liste à puces",
      "Liste numérotée",
      "Liste de tâches",
      "Liste dépliable",
      "Citation",
      "Encadré",
      "Code",
      "Tableau",
      "Séparateur",
    ]);
    expect(items.map((item) => item.group)).toEqual([
      ...Array(4).fill("Texte"),
      ...Array(4).fill("Listes"),
      ...Array(5).fill("Blocs"),
    ]);
  });

  it("have no emoji, media or toggle-heading item, and no keyboard badge", () => {
    const items = getSlashMenuItems(makeEditor());
    const keys = items.map((item) => item.key as string);
    for (const removed of ["emoji", "image", "video", "audio", "file", "toggle_heading", "heading_4"]) {
      expect(keys).not.toContain(removed);
    }
    expect(items.some((item) => "badge" in item)).toBe(false);
  });

  it("carry the Markdown hint only where BlockNote has the input rule", () => {
    const items = getSlashMenuItems(makeEditor());
    const hints = Object.fromEntries(items.map((item) => [item.key, item.hint]));
    expect(hints).toEqual({
      paragraph: undefined,
      heading: "#",
      heading_2: "##",
      heading_3: "###",
      bullet_list: "-",
      numbered_list: "1.",
      check_list: "[]",
      toggle_list: undefined,
      quote: ">",
      callout: undefined,
      code_block: "```",
      table: undefined,
      divider: "---",
    });
    expect(Object.keys(MARKDOWN_HINTS)).toHaveLength(9);
  });

  it("the callout item replaces an empty block with an info callout; a heading item makes a heading", () => {
    const editor = makeEditor();
    caretInFirstBlock(editor);
    const items = getSlashMenuItems(editor);
    items.find((item) => item.key === "callout")?.onItemClick();
    expect(editor.document[0]).toMatchObject({ type: "callout", props: { variant: "info" } });
    const other = makeEditor();
    caretInFirstBlock(other);
    getSlashMenuItems(other)
      .find((item) => item.key === "heading_2")
      ?.onItemClick();
    expect(other.document[0]).toMatchObject({ type: "heading", props: { level: 2 } });
  });

  it("buildSlashMenuItems skips keys BlockNote did not provide and keeps the callout", () => {
    const insert = vi.fn();
    const items = buildSlashMenuItems(
      [
        { key: "quote", title: "Citation", onItemClick: () => {}, group: "Blocs", badge: "⌘⌥Q" },
        { key: "emoji", title: "Émoji", onItemClick: () => {} },
        { key: "paragraph", title: "Texte", onItemClick: () => {} },
      ],
      insert,
    );
    expect(items.map((item) => item.key)).toEqual(["paragraph", "quote", "callout"]);
    expect(items[0]?.group).toBe("");
    items[2]?.onItemClick();
    expect(insert).toHaveBeenCalledOnce();
  });
});

describe("filtering", () => {
  const items = () => getSlashMenuItems(makeEditor());
  const titles = (query: string) => filterSlashMenuItems(items(), query).map((item) => item.title);

  it("ignores accents and case: « liste a puce » finds « Liste à puces »", () => {
    expect(titles("liste a puce")).toEqual(["Liste à puces"]);
    expect(titles("LISTE À PUCES")).toEqual(["Liste à puces"]);
    expect(titles("separateur")).toEqual(["Séparateur"]);
    expect(titles("encadre")).toEqual(["Encadré"]);
  });

  it("matches labels and aliases, keeps the menu order, and returns everything for an empty query", () => {
    expect(titles("tit")).toEqual(["Titre 1", "Titre 2", "Titre 3"]);
    expect(titles("h2")).toEqual(["Titre 2"]);
    expect(titles("todo")).toEqual(["Liste de tâches"]);
    expect(titles("liste")).toEqual(["Liste à puces", "Liste numérotée", "Liste de tâches", "Liste dépliable"]);
    expect(titles("   ")).toHaveLength(13);
    expect(titles("zzz")).toEqual([]);
  });

  it("normaliseSearch folds accents, case and spaces", () => {
    expect(normaliseSearch("  Liste  À\tpuces ")).toBe("liste a puces");
    expect(filterSlashMenuItems([{ title: "Élément" }], "elem")).toHaveLength(1);
  });
});

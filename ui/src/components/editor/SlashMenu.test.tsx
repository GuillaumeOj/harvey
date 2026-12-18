import type { DefaultSuggestionItem } from "@blocknote/core/extensions";
import { BlockNoteContext, type DefaultReactSuggestionItem, getDefaultReactSlashMenuItems } from "@blocknote/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { ANNOUNCE_EVENT } from "./blocks/callout";
import { SlashMenu, withCalloutIcon } from "./SlashMenu";
import { isInsideEditor } from "./shortcut-scope";
import { filterSlashMenuItems, getSlashMenuItems } from "./slash-menu";

afterEach(unmountEditors);

function setup(query = "", selectedIndex: number | undefined = 0) {
  const editor = makeEditor();
  const items = withCalloutIcon(
    filterSlashMenuItems(
      getSlashMenuItems(editor, getDefaultReactSlashMenuItems(editor) as DefaultSuggestionItem[]),
      query,
    ),
  );
  const onItemClick = vi.fn();
  const heard: string[] = [];
  editor.prosemirrorView?.dom.addEventListener(ANNOUNCE_EVENT, (event) =>
    heard.push((event as CustomEvent<{ message: string }>).detail.message),
  );
  const ui = (index: number | undefined) => (
    <BlockNoteContext.Provider value={{ editor } as never}>
      <SlashMenu
        items={items as unknown as DefaultReactSuggestionItem[]}
        loadingState="loaded"
        selectedIndex={index}
        onItemClick={onItemClick}
      />
    </BlockNoteContext.Provider>
  );
  const view = render(ui(selectedIndex));
  return {
    ...view,
    editor,
    items,
    onItemClick,
    heard,
    select: (index: number | undefined) => view.rerender(ui(index)),
  };
}

describe("SlashMenu", () => {
  it("lists the 13 items in three groups with their Markdown hints and icons", () => {
    const { container } = setup();
    expect(screen.getAllByRole("option")).toHaveLength(13);
    expect(Array.from(container.querySelectorAll(".harvey-menu-group"), (g) => g.textContent)).toEqual([
      "Texte",
      "Listes",
      "Blocs",
    ]);
    const row = (title: string) => screen.getByText(title).closest("[role=option]") as HTMLElement;
    expect(row("Titre 2").querySelector(".harvey-menu-hint")?.textContent).toBe("##");
    expect(row("Séparateur").querySelector(".harvey-menu-hint")?.textContent).toBe("---");
    expect(row("Encadré").querySelector(".harvey-menu-hint")).toBeNull();
    expect(row("Encadré").querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("listbox", { name: "Commandes" })).toBeDefined();
    expect(isInsideEditor(screen.getAllByRole("option")[0] ?? null)).toBe(true);
  });

  it("marks the active option, points the editor at it, and clears that on unmount", () => {
    const { editor, select, unmount } = setup("", 2);
    const options = screen.getAllByRole("option");
    expect(options[2]?.getAttribute("aria-selected")).toBe("true");
    expect(options[0]?.getAttribute("aria-selected")).toBe("false");
    const dom = editor.prosemirrorView?.dom as HTMLElement;
    expect(dom.getAttribute("aria-activedescendant")).toBe(options[2]?.id);
    select(5);
    expect(dom.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[5]?.id);
    unmount();
    expect(dom.hasAttribute("aria-activedescendant")).toBe(false);
    expect(dom.hasAttribute("aria-controls")).toBe(false);
  });

  it("clicking an option inserts it without taking the focus from the editor", () => {
    const { onItemClick, items } = setup();
    const row = screen.getByText("Citation").closest("[role=option]") as HTMLElement;
    const down = fireEvent.mouseDown(row);
    expect(down).toBe(false);
    fireEvent.click(row);
    expect(onItemClick).toHaveBeenCalledWith(items.find((item) => item.title === "Citation"));
  });

  it("filtered: groups with no hit disappear; no result shows « Aucun résultat » and announces it", () => {
    const { container, heard } = setup("tit");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Titre 1#", "Titre 2##", "Titre 3###"]);
    expect(Array.from(container.querySelectorAll(".harvey-menu-group"), (g) => g.textContent)).toEqual(["Texte"]);
    expect(heard).toEqual([]);
    cleanup();
    unmountEditors();
    const none = setup("zzz", undefined);
    expect(none.container.querySelector(".harvey-menu-empty")?.textContent).toBe("Aucun résultat");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(none.heard).toEqual(["Aucun résultat"]);
  });
});

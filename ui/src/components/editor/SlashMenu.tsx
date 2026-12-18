/**
 * The `/` menu (ux-notes §3, ui-notes « Menus »): grouped rows (icon tile, label, Markdown hint), « Aucun résultat »
 * when nothing matches, active row by keyboard or hover. Focus stays in the editor: the list is a `listbox` and the
 * editable region points at the active option with `aria-activedescendant`, which is what a screen reader reads.
 */

import type { DefaultReactSuggestionItem, SuggestionMenuProps } from "@blocknote/react";
import { useBlockNoteEditor } from "@blocknote/react";
import { Info } from "lucide-react";
import { type JSX, useEffect, useId, useRef } from "react";
import { ANNOUNCE_EVENT } from "./blocks/callout";
import { harveyFr } from "./locale/fr";
import type { HarveySlashMenuItem } from "./slash-menu";

export type SlashMenuItem = HarveySlashMenuItem & { icon?: JSX.Element };

/** The callout has no BlockNote icon: the one of its default variant. */
export function withCalloutIcon(items: SlashMenuItem[]): SlashMenuItem[] {
  return items.map((item) =>
    item.key === "callout" ? { ...item, icon: <Info size={16} aria-hidden="true" /> } : item,
  );
}

/** BlockNote hands the items over typed as its default suggestion items: they are ours (`getItems`). */
export function SlashMenu({
  items: given,
  selectedIndex,
  onItemClick,
}: SuggestionMenuProps<DefaultReactSuggestionItem>) {
  const items = given as unknown as SlashMenuItem[];
  const editor = useBlockNoteEditor();
  const base = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const optionId = (index: number) => `${base}-option-${index}`;
  const activeId = selectedIndex === undefined || items.length === 0 ? undefined : optionId(selectedIndex);

  // The editable region keeps the focus: it points at the active option and at the list.
  useEffect(() => {
    const dom = editor.prosemirrorView?.dom;
    if (!dom) return;
    dom.setAttribute("aria-controls", `${base}-list`);
    dom.setAttribute("aria-expanded", "true");
    if (activeId) dom.setAttribute("aria-activedescendant", activeId);
    else dom.removeAttribute("aria-activedescendant");
    return () => {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-expanded");
      dom.removeAttribute("aria-activedescendant");
    };
  }, [editor, base, activeId]);

  // The active row stays in view (the list scrolls after 340 px).
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  // « Aucun résultat » is announced, once per empty state.
  const empty = items.length === 0;
  useEffect(() => {
    if (!empty) return;
    editor.prosemirrorView?.dom.dispatchEvent(
      new CustomEvent(ANNOUNCE_EVENT, { bubbles: true, detail: { message: harveyFr.announcements.noResults } }),
    );
  }, [editor, empty]);

  let lastGroup: string | undefined;
  return (
    <div className="harvey-menu harvey-slash-menu" data-harvey-editor="">
      <div
        ref={listRef}
        id={`${base}-list`}
        role="listbox"
        aria-label={harveyFr.slashMenu.label}
        className="harvey-menu-list"
      >
        {empty && <div className="harvey-menu-empty">{harveyFr.announcements.noResults}</div>}
        {items.map((item, index) => {
          const header = item.group && item.group !== lastGroup ? item.group : undefined;
          lastGroup = item.group;
          return (
            <div key={item.key} role="presentation">
              {header && (
                <div className="harvey-menu-group" role="presentation">
                  {header}
                </div>
              )}
              {/* Pointer-only mousedown: keeps the editor focused; the option itself is not tabbable. */}
              <div
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedIndex}
                className="harvey-menu-row"
                data-active={index === selectedIndex || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onItemClick?.(item as unknown as DefaultReactSuggestionItem)}
                onKeyDown={() => {}}
              >
                <span className="harvey-menu-icon" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="harvey-menu-label">{item.title}</span>
                {item.hint && <span className="harvey-menu-hint">{item.hint}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

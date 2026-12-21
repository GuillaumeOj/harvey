/**
 * The `@` menu (spec §3.9, ux-notes §1–4, ui-notes « Mention menu »). `MentionMenuView` renders a `MenuModel`;
 * `MentionSuggestionMenu` is the `suggestionMenuComponent` of BlockNote's `SuggestionMenuController` for the trigger
 * `@`: it reads the query from the suggestion extension, searches through the provider (one call per type, debounced,
 * per-group states), owns the keyboard (arrows with no wrap-around, ↩ / Tab insert, ⌘⇧A toggles the archived) and inserts
 * the chip. BlockNote's own item list is a one-item placeholder that only keeps its menu open. Focus never leaves the text.
 */

import { SuggestionMenu } from "@blocknote/core/extensions";
import { useBlockNoteEditor, useEditorDOMElement, useExtension, useExtensionState } from "@blocknote/react";
import { Archive, Calendar, CalendarClock, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Keycap } from "@/app/shell/Keycap";
import { Switch } from "@/components/ui/switch";
import { harveyFr } from "../locale/fr";
import type { HarveyEditor } from "../schema";
import { editorScopeProps } from "../shortcut-scope";
import { announce } from "./announce";
import { useDatePicker } from "./DatePickerContext";
import { longDateLabel } from "./dates";
import { ENTITY_ICONS } from "./entity-icons";
import { useMentionProvider } from "./MentionProviderScope";
import {
  activeKey,
  buildMenu,
  type CandidateRow,
  DATE_ENTRY_LABELS,
  type DateRow,
  dateOfEntry,
  type MenuGroup,
  type MenuModel,
  moveActive,
  type SelectableRow,
} from "./menu-logic";
import { normalise } from "./normalise";
import { createSearchController } from "./search";

const t = harveyFr.mentions;
/** BlockNote points `aria-activedescendant` at this id (its first item); the active option takes it. */
export const ACTIVE_OPTION_ID = "bn-suggestion-menu-item-0";

/** The one item BlockNote's list holds: a non-empty list keeps its « no items » auto-close from firing. */
export const MENTION_MENU_PLACEHOLDER = { title: "@", onItemClick: () => {} };

/** The caret's rectangle (zero-width, the line's height): where the picker hangs when it opens from the menu. */
function caretRect(view: HarveyEditor["prosemirrorView"], head: number): DOMRect {
  const edge = (() => {
    try {
      return view?.coordsAtPos(head);
    } catch {
      return undefined;
    }
  })();
  const left = edge?.left ?? 0;
  const top = edge?.top ?? 0;
  const height = (edge?.bottom ?? 0) - top;
  return { x: left, y: top, left, top, right: left, bottom: top + height, width: 0, height, toJSON: () => ({}) };
}

/** `label` with the part that matches `query` in medium weight (no colour, no fill). */
function Highlighted({ label, query }: { label: string; query: string }) {
  const q = normalise(query).trim();
  const folded = normalise(label);
  const at = q === "" || folded.length !== label.length ? -1 : folded.indexOf(q);
  if (at < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, at)}
      <span className="harvey-menu-match">{label.slice(at, at + q.length)}</span>
      {label.slice(at + q.length)}
    </>
  );
}

type ViewProps = {
  model: MenuModel;
  query: string;
  activeKey: string | null;
  includeArchived: boolean;
  onPick: (row: SelectableRow) => void;
  onToggleArchived: () => void;
  now?: Date;
};

export function MentionMenuView({
  model,
  query,
  activeKey: active,
  includeArchived,
  onPick,
  onToggleArchived,
  now,
}: ViewProps) {
  const base = useId();
  const total = model.selectable.length;
  const position = (row: SelectableRow) => model.selectable.indexOf(row) + 1;

  const dateRow = (row: DateRow) => {
    const long = row.entry === "pick" ? null : longDateLabel(dateOfEntry(row.entry, now));
    return (
      <div
        key={row.key}
        id={row.key === active ? ACTIVE_OPTION_ID : `${base}-${row.key}`}
        role="option"
        tabIndex={-1}
        aria-selected={row.key === active}
        aria-label={t.dateOption(row.label, long, position(row), total)}
        aria-posinset={position(row)}
        aria-setsize={total}
        className="harvey-menu-row"
        data-active={row.key === active || undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onPick(row)}
        onKeyDown={() => {}}
      >
        <span className="harvey-mention-icon" aria-hidden="true">
          {row.entry === "pick" ? (
            <CalendarClock size={16} strokeWidth={1.5} />
          ) : (
            <Calendar size={16} strokeWidth={1.5} />
          )}
        </span>
        <span className="harvey-menu-label">{DATE_ENTRY_LABELS[row.entry]}</span>
        {row.hint && <span className="harvey-menu-trailing">{row.hint}</span>}
      </div>
    );
  };

  const candidateRow = (row: CandidateRow) => {
    const { candidate } = row;
    const Icon = ENTITY_ICONS[candidate.entity];
    return (
      <div
        key={row.key}
        id={row.key === active ? ACTIVE_OPTION_ID : `${base}-${row.key}`}
        role="option"
        tabIndex={-1}
        aria-selected={row.key === active}
        aria-label={t.option(candidate.label, t.types[candidate.entity], candidate.archived, position(row), total)}
        aria-description={candidate.subtitle}
        aria-posinset={position(row)}
        aria-setsize={total}
        className="harvey-menu-row"
        data-active={row.key === active || undefined}
        data-archived={candidate.archived || undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onPick(row)}
        onKeyDown={() => {}}
      >
        <span className="harvey-mention-icon" aria-hidden="true">
          <Icon size={16} strokeWidth={1.5} />
        </span>
        <span className="harvey-menu-label">
          <Highlighted label={candidate.label} query={query} />
        </span>
        {candidate.subtitle && <span className="harvey-menu-subtitle">{candidate.subtitle}</span>}
        {candidate.archived && (
          <span className="harvey-menu-trailing">
            <Archive size={16} strokeWidth={1.5} aria-hidden="true" />
            {t.archivedWord}
          </span>
        )}
      </div>
    );
  };

  const groupBody = (group: MenuGroup) => {
    if (group.status === "loading") {
      return [0, 1].map((i) => (
        <div key={i} className="harvey-menu-skeleton" aria-hidden="true">
          <span className="harvey-menu-skeleton-block" />
          <span className="harvey-menu-skeleton-bar" />
        </div>
      ));
    }
    if (group.status === "error") {
      return (
        <div className="harvey-menu-message">
          <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
          {t.unavailable}
        </div>
      );
    }
    return group.rows.map((row) => (row.kind === "date" ? dateRow(row) : candidateRow(row)));
  };

  return (
    <div className="harvey-menu harvey-mention-menu" {...editorScopeProps}>
      <div id={`${base}-list`} role="listbox" aria-label={t.menuLabel} className="harvey-menu-list">
        {model.groups.map((group) => (
          // biome-ignore lint/a11y/useSemanticElements: a <fieldset> would add form semantics inside a listbox
          <div key={group.id} role="group" aria-labelledby={`${base}-${group.id}-title`}>
            <div id={`${base}-${group.id}-title`} className="harvey-menu-group" role="presentation">
              {group.title}
            </div>
            {groupBody(group)}
          </div>
        ))}
        {model.hint && <div className="harvey-menu-message">{t.hint}</div>}
        {model.empty && <div className="harvey-menu-message">{t.noResult}</div>}
      </div>
      {model.footer && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard toggles through ⌘⇧A; the switch inside is the accessible control
        // biome-ignore lint/a11y/noStaticElementInteractions: the whole 40 px row is the click target of the switch
        <div
          className="harvey-menu-footer"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            // A click on the switch toggles through its own handler.
            if (!(event.target as Element).closest('[role="switch"]')) onToggleArchived();
          }}
        >
          <Switch
            checked={includeArchived}
            tabIndex={-1}
            aria-label={t.includeArchived}
            onCheckedChange={onToggleArchived}
          />
          <span className="harvey-menu-label">{t.includeArchived}</span>
          <Keycap>{t.archivedToggleHint}</Keycap>
        </div>
      )}
    </div>
  );
}

/** Settled = no group is still loading. */
const settled = (model: MenuModel) => model.groups.every((group) => group.status !== "loading");

export function MentionSuggestionMenu() {
  const editor = useBlockNoteEditor() as unknown as HarveyEditor;
  const provider = useMentionProvider();
  const picker = useDatePicker();
  const suggestion = useExtension(SuggestionMenu);
  const query = useExtensionState(SuggestionMenu, { selector: (state) => state?.query ?? "" });
  const element = useEditorDOMElement();

  // One controller per opening of the menu: the archived toggle starts off each time.
  const controller = useMemo(() => createSearchController(provider), [provider]);
  useEffect(() => () => controller.dispose(), [controller]);
  const search = useSyncExternalStore(controller.subscribe, controller.getState);
  useEffect(() => controller.setQuery(query), [controller, query]);

  const model = useMemo(
    () => buildMenu({ query, types: provider.types, groups: search.groups }),
    [query, provider, search.groups],
  );

  const [moved, setMoved] = useState<{ key: string | null }>({ key: null });
  // The query changed: the first row is active again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the query is the trigger
  useEffect(() => setMoved({ key: null }), [query]);
  const active = activeKey(model, moved.key, moved.key !== null);

  const insert = useCallback(
    (content: unknown[], message: string) => {
      editor.insertInlineContent([...content, " "] as never);
      announce(editor, message);
    },
    [editor],
  );

  const pick = useCallback(
    (row: SelectableRow) => {
      suggestion.closeMenu();
      suggestion.clearQuery();
      if (row.kind === "candidate") {
        const { entity, id, label } = row.candidate;
        insert([{ type: "mention", props: { entity, id, label } }], t.announce.mentionInserted(label));
        return;
      }
      const insertDate = (date: string) =>
        insert([{ type: "date", props: { date } }], t.announce.dateInserted(longDateLabel(date as never)));
      if (row.entry !== "pick") return insertDate(dateOfEntry(row.entry));
      const view = editor.prosemirrorView;
      const head = view?.state.selection.head ?? 0;
      picker.open({
        anchor: () => caretRect(view, head),
        date: null,
        onPick: insertDate,
        restoreFocus: () => editor.focus(),
      });
    },
    [editor, insert, picker, suggestion],
  );

  // The keyboard. Registered on the same element as BlockNote's own handler, and earlier (a child's effect runs first),
  // so what it handles never reaches that handler or ProseMirror.
  const latest = useRef({ model, active, pick });
  latest.current = { model, active, pick };
  useEffect(() => {
    if (!element) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const { model: current, active: key, pick: choose } = latest.current;
      const take = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && current.selectable.length > 0) {
        take();
        const next = moveActive(current, key, event.key === "ArrowDown" ? 1 : -1);
        if (next !== null) setMoved({ key: next });
      } else if (event.key === " " && current.empty) {
        // A space after a query that found nothing: it was not a mention, the menu leaves the text alone.
        suggestion.closeMenu();
      } else if ((event.key === "Enter" || event.key === "Tab") && !event.isComposing) {
        take();
        const row = current.selectable.find((candidate) => candidate.key === key);
        if (row) choose(row);
        // Still searching: the key does nothing and the menu stays, the result the user waits for must not be dropped.
        // No result or an error: the menu steps aside with the text kept; the next ↩ is the note's.
        else if (current.groups.every((group) => group.status !== "loading")) suggestion.closeMenu();
      } else if (
        event.key.toLowerCase() === "a" &&
        event.shiftKey &&
        (event.metaKey || event.ctrlKey) &&
        // No source, no footer, no archived entries to toggle: the shortcut must not announce a change nobody sees.
        current.footer
      ) {
        take();
        controller.setIncludeArchived(!controller.getState().includeArchived);
        announce(editor, controller.getState().includeArchived ? t.announce.archivedOn : t.announce.archivedOff);
      }
    };
    element.addEventListener("keydown", onKeyDown, true);
    return () => element.removeEventListener("keydown", onKeyDown, true);
  }, [element, controller, editor, suggestion]);

  // The active option carries the id BlockNote's wrapper already points `aria-activedescendant` at; keep it in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `active` is the trigger
  useEffect(() => document.getElementById(ACTIVE_OPTION_ID)?.scrollIntoView?.({ block: "nearest" }), [active]);

  // Announcements: once the menu has something to say (never on every keystroke), the first time as « Mention, N ».
  const lastMessage = useRef("");
  const opened = useRef(false);
  useEffect(() => {
    if (!settled(model)) return;
    const failing = model.groups.find((group) => group.status === "error");
    const count = model.selectable.length;
    const message = model.empty
      ? t.noResult
      : failing
        ? t.announce.unavailable(failing.title)
        : opened.current
          ? t.announce.results(count)
          : t.announce.open(count);
    const timer = setTimeout(() => {
      opened.current = true;
      if (message === lastMessage.current) return;
      lastMessage.current = message;
      announce(editor, message);
    }, 400);
    return () => clearTimeout(timer);
  }, [model, editor]);

  return (
    <MentionMenuView
      model={model}
      query={query}
      activeKey={active}
      includeArchived={search.includeArchived}
      onPick={pick}
      onToggleArchived={() => controller.setIncludeArchived(!search.includeArchived)}
    />
  );
}

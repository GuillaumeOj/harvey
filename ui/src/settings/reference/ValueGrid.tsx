// biome-ignore-all lint/a11y/useSemanticElements: an ARIA grid of divs, not a <table>: rows are flex boxes that a pick-up reorders visually (ux §7.1).
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has one tab stop (roving tabIndex); cells hold the controls.
import { PlusIcon } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RefColor, RefList, RefValue_Serialize as RefValue } from "@/bindings";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { type MessageKey, t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAnnounce } from "../context";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "../SettingRow";
import { AddRow } from "./AddRow";
import { DeleteDialog } from "./DeleteDialog";
import { codeProblem, labelProblem, listName, REF_LISTS, type RefErrorTarget, refErrorTarget } from "./model";
import {
  AUTO_SCROLL_EDGE_PX,
  AUTO_SCROLL_STEP_PX,
  DRAG_THRESHOLD_PX,
  landingIndex,
  moveTo,
  sameMembers,
} from "./reorder";
import { useRefMutations } from "./useRefMutations";
import { CELL_CLASS, type Cell, cellsOf, type RowActions, type RowEditing, type Saved, ValueRow } from "./ValueRow";

export type Notice = "reorder_mismatch" | "not_found";

interface Focus {
  id: string;
  cell: Cell;
}

interface Editing extends RowEditing {
  id: string;
}

interface Drag {
  id: string;
  mode: "keyboard" | "pointer";
  /** The order shown while the row is held; dropped as is. */
  order: string[];
  origin: number;
  /** Pointer: the row's offset from where it was picked up. */
  lift: number;
  /** Pointer: the drop indicator's offset from the top of the rows. */
  indicator: number | null;
}

type PendingFocus = Focus | "add" | null;

const PAGE_ROWS = 8;

export interface ValueGridProps {
  list: RefList;
  values: readonly RefValue[];
  compact: boolean;
  /** 200 % text: the controls on one line, the label under them (implies `compact`). */
  stacked?: boolean;
  maintenance: boolean;
  markMaintenance: () => void;
  onNotice: (notice: Notice | null) => void;
}

/**
 * The values of a list as a `role="grid"` with one tab stop (ux §7.1), and everything that edits them: inline label
 * and code, colour, ★, activation, delete, reorder by keyboard and pointer, and the add row under it.
 */
export function ValueGrid({
  list,
  values,
  compact,
  stacked = false,
  maintenance,
  markMaintenance,
  onNotice,
}: ValueGridProps) {
  const announce = useAnnounce();
  const mutations = useRefMutations(list);
  const uid = useId();
  const codeHelpId = `${uid}-code-help`;
  const gridRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const name = listName(list);
  const cells = cellsOf(list, compact, stacked);

  const [focus, setFocus] = useState<Focus | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const [saved, setSaved] = useState<Record<string, Saved>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, { message: string; snapshot: string }>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDragState] = useState<Drag | null>(null);
  const [deleting, setDeleting] = useState<RefValue | null>(null);
  const [adding, setAdding] = useState(false);

  const editingRef = useRef(editing);
  const dragRef = useRef(drag);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const pendingFocus = useRef<PendingFocus>(null);
  const savedTimers = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  const pointerCleanup = useRef<(() => void) | null>(null);

  const setEditing = (next: Editing | null) => {
    editingRef.current = next;
    setEditingState(next);
  };
  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  const ids = values.map((v) => v.id);
  const byId = new Map(values.map((v) => [v.id, v]));
  // The tab stop: the last focused cell while its row exists, else the first row's handle (ux §7.1).
  const stop: Focus | null =
    focus && byId.has(focus.id) && cells.includes(focus.cell)
      ? focus
      : values[0]
        ? { id: values[0].id, cell: "handle" }
        : null;

  const focusCell = useCallback((target: PendingFocus) => {
    pendingFocus.current = target;
    if (target && target !== "add") setFocus(target);
  }, []);

  /** Moves the DOM focus to the pending target if it is rendered; true when it did. */
  const applyFocus = useCallback((): boolean => {
    const target = pendingFocus.current;
    if (!target) return false;
    const node =
      target === "add"
        ? addButtonRef.current
        : gridRef.current?.querySelector<HTMLElement>(`[data-row-id="${target.id}"][data-cell="${target.cell}"]`);
    if (!node) return false;
    pendingFocus.current = null;
    node.focus();
    return true;
  }, []);

  // After an edit closes or a row moves, once the cell to focus is rendered. After a delete the dialog's closing
  // moves it (`restoreFocus`), or the dialog would put it back on the removed trash.
  const afterDialog = useRef(false);
  useLayoutEffect(() => {
    if (!afterDialog.current) applyFocus();
  });

  // An open field commits before the section or the list goes away (ux §7.2): ⌘⇧] / ⌘⇧[ unmount it with no blur.
  const mutationsRef = useRef(mutations);
  mutationsRef.current = mutations;
  useEffect(
    () => () => {
      for (const timers of savedTimers.current.values()) for (const timer of timers) clearTimeout(timer);
      pointerCleanup.current?.();
      const open = editingRef.current;
      const value = open && !open.saving ? valuesRef.current.find((v) => v.id === open.id) : undefined;
      if (!open || !value) return;
      const text = open.field === "label" ? open.draft.trim() : open.draft;
      const original = open.field === "label" ? value.label : (value.code ?? "");
      const problem = open.field === "label" ? labelProblem(text) : codeProblem(text, valuesRef.current, value.id);
      if (text === original || problem) return;
      mutationsRef.current
        .update(value.id, open.field === "label" ? { label: text } : { code: text })
        .catch(() => undefined);
    },
    [],
  );

  const showSaved = (id: string) => {
    for (const timer of savedTimers.current.get(id) ?? []) clearTimeout(timer);
    const clear = (next: Saved | null) =>
      setSaved((s) => {
        const copy = { ...s };
        if (next) copy[id] = next;
        else delete copy[id];
        return copy;
      });
    clear("shown");
    savedTimers.current.set(id, [
      setTimeout(() => clear("fading"), SAVED_VISIBLE_MS),
      setTimeout(() => clear(null), SAVED_VISIBLE_MS + SAVED_FADE_MS),
    ]);
  };

  const setRowError = (value: RefValue, message: string | null) =>
    setRowErrors((errors) => {
      const copy = { ...errors };
      if (message) copy[value.id] = { message, snapshot: JSON.stringify(value) };
      else delete copy[value.id];
      return copy;
    });

  const markBusy = (id: string, on: boolean) =>
    setBusy((set) => {
      const copy = new Set(set);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });

  /** A write that failed for the row: the notice, the banner, or the message under the row (api-contract.md). */
  const placeFailure = (value: RefValue | null, target: RefErrorTarget) => {
    if (target.place === "maintenance") markMaintenance();
    else if (target.place === "notice") onNotice(target.notice);
    else if (value) setRowError(value, target.message);
  };

  /** One write of a row: inert while pending, the row's error cleared first, the notice cleared on success. */
  const run = <T,>(value: RefValue, call: () => Promise<T>, onDone: (result: T) => void) => {
    setRowError(value, null);
    markBusy(value.id, true);
    call().then(
      (result) => {
        markBusy(value.id, false);
        onNotice(null);
        onDone(result);
      },
      (err: unknown) => {
        markBusy(value.id, false);
        placeFailure(value, refErrorTarget(err));
      },
    );
  };

  // ── Reorder ──────────────────────────────────────────────────────────────────────────────────────────────────────

  const position = (order: readonly string[], id: string) => order.indexOf(id) + 1;

  const cancelDrag = (announceIt: boolean) => {
    const current = dragRef.current;
    if (!current) return;
    pointerCleanup.current?.();
    setDrag(null);
    const value = byId.get(current.id);
    if (announceIt && value)
      announce(t("ref.reorder.cancel", { label: value.label, n: current.origin + 1, total: current.order.length }));
  };

  const drop = (current: Drag) => {
    pointerCleanup.current?.();
    setDrag(null);
    const value = byId.get(current.id);
    if (!value) return;
    const index = current.order.indexOf(current.id);
    if (current.mode === "keyboard") focusCell({ id: current.id, cell: "handle" });
    if (index === current.origin) {
      if (current.mode === "keyboard")
        announce(t("ref.reorder.cancel", { label: value.label, n: index + 1, total: current.order.length }));
      return;
    }
    announce(t("ref.reorder.drop", { list: name, label: value.label, n: index + 1, total: current.order.length }));
    setRowError(value, null);
    mutations.reorder(current.order).then(
      () => onNotice(null),
      (err: unknown) => {
        const target = refErrorTarget(err);
        announce(t("ref.reorder.failed"));
        placeFailure(value, target);
      },
    );
  };

  // A refetch while a row is held never moves it; a value added or removed meanwhile cancels the pick-up.
  useEffect(() => {
    const current = dragRef.current;
    if (
      current &&
      !sameMembers(
        current.order,
        values.map((v) => v.id),
      )
    ) {
      cancelDrag(false);
      onNotice("reorder_mismatch");
    }
  });

  const handleKeyDown = (value: RefValue, event: KeyboardEvent<HTMLButtonElement>) => {
    const current = dragRef.current;
    const key = event.key;
    if (!current) {
      if (key !== " " && key !== "Enter") return;
      event.preventDefault();
      if (maintenance) return;
      const order = valuesRef.current.map((v) => v.id);
      const origin = order.indexOf(value.id);
      setRowError(value, null);
      setDrag({ id: value.id, mode: "keyboard", order, origin, lift: 0, indicator: null });
      announce(t("ref.reorder.pickup", { label: value.label, n: origin + 1, total: order.length }));
      return;
    }
    if (current.id !== value.id || current.mode !== "keyboard") return;
    if (key === "Tab") return cancelDrag(true);
    event.preventDefault();
    event.stopPropagation();
    if (key === " " || key === "Enter") return drop(current);
    if (key === "Escape") return cancelDrag(true);
    const index = current.order.indexOf(value.id);
    const target =
      key === "ArrowUp"
        ? index - 1
        : key === "ArrowDown"
          ? index + 1
          : key === "Home"
            ? 0
            : key === "End"
              ? current.order.length - 1
              : null;
    if (target === null) return;
    const order = moveTo(current.order, value.id, target);
    if (order.indexOf(value.id) === index) return;
    setDrag({ ...current, order });
    announce(
      t("ref.reorder.move", { list: name, label: value.label, n: position(order, value.id), total: order.length }),
    );
    requestAnimationFrame(() =>
      gridRef.current?.querySelector(`[data-value-row="${value.id}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };

  const handleBlur = (value: RefValue) => {
    const current = dragRef.current;
    // D15: leaving the handle while a row is held cancels the move.
    if (current?.mode === "keyboard" && current.id === value.id) cancelDrag(true);
  };

  const handlePointerDown = (value: RefValue, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (maintenance || event.button !== 0 || dragRef.current) return;
    const startY = event.clientY;
    const scroller = gridRef.current?.closest("main") ?? null;
    const startScroll = scroller?.scrollTop ?? 0;
    const origin = valuesRef.current.findIndex((v) => v.id === value.id);
    let started = false;
    let latest: Drag | null = null;

    const rowRect = (id: string) =>
      gridRef.current?.querySelector(`[data-value-row="${id}"]`)?.getBoundingClientRect() ?? null;

    const onMove = (ev: PointerEvent) => {
      const lift = ev.clientY - startY + ((scroller?.scrollTop ?? 0) - startScroll);
      if (!started && Math.abs(lift) < DRAG_THRESHOLD_PX) return;
      if (!started) setRowError(value, null);
      started = true;
      const others = valuesRef.current.map((v) => v.id).filter((id) => id !== value.id);
      const rects = others.map((id) => rowRect(id) ?? { top: 0, bottom: 0 });
      const landing = landingIndex(rects, ev.clientY);
      const top = rowsRef.current?.getBoundingClientRect().top ?? 0;
      const edge = landing === 0 ? rects[0]?.top : rects[landing - 1]?.bottom;
      latest = {
        id: value.id,
        mode: "pointer",
        order: moveTo(others, value.id, landing),
        origin,
        lift,
        indicator: edge === undefined ? null : edge - top,
      };
      setDrag(latest);
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        if (ev.clientY < box.top + AUTO_SCROLL_EDGE_PX) scroller.scrollTop -= AUTO_SCROLL_STEP_PX;
        else if (ev.clientY > box.bottom - AUTO_SCROLL_EDGE_PX) scroller.scrollTop += AUTO_SCROLL_STEP_PX;
      }
    };
    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (!started || !latest) return;
      const box = gridRef.current?.getBoundingClientRect();
      const inside =
        !box ||
        (ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom);
      if (inside) drop(latest);
      else setDrag(null);
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      cleanup();
      if (started) setDrag(null);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.userSelect = "";
      pointerCleanup.current = null;
    };
    pointerCleanup.current?.();
    pointerCleanup.current = cleanup;
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
  };

  // ── Inline edits ─────────────────────────────────────────────────────────────────────────────────────────────────

  const neighbour = (id: string, cell: Cell, step: 1 | -1): Focus | null => {
    const next = cells[cells.indexOf(cell) + step];
    return next ? { id, cell: next } : null;
  };

  const commitEdit: RowActions["commitEdit"] = (via) => {
    const current = editingRef.current;
    if (!current || current.saving) return;
    const value = byId.get(current.id);
    if (!value) return setEditing(null);
    const field = current.field;
    const text = field === "label" ? current.draft.trim() : current.draft;
    const original = field === "label" ? value.label : (value.code ?? "");
    const after: Focus | null =
      via === "tab-next"
        ? neighbour(value.id, field, 1)
        : via === "tab-previous"
          ? neighbour(value.id, field, -1)
          : via === "enter"
            ? { id: value.id, cell: field }
            : null;
    const close = () => {
      setEditing(null);
      if (after) focusCell(after);
      else if (via === "tab-next") focusCell("add");
    };
    if (text === original) return close();
    const problem: MessageKey | null = field === "label" ? labelProblem(text) : codeProblem(text, values, value.id);
    if (problem) return setEditing({ ...current, error: t(problem) });
    const saving: Editing = { ...current, error: null, saving: true };
    setEditing(saving);
    // A blur save may answer after another field was opened (a click on another label): only this edit is closed.
    const stillOpen = () => editingRef.current === saving;
    mutations.update(value.id, field === "label" ? { label: text } : { code: text }).then(
      (updated) => {
        if (stillOpen()) close();
        showSaved(updated.id);
        onNotice(null);
        announce(t("settings.saved_announce", { label: updated.label }));
      },
      (err: unknown) => {
        const target = refErrorTarget(err);
        if (target.place === "field" || target.place === "row") {
          if (stillOpen()) setEditing({ ...current, error: target.message, saving: false });
          else setRowError(value, target.message);
          return;
        }
        if (stillOpen()) setEditing(null);
        placeFailure(value, target);
      },
    );
  };

  // ── Actions of a row ─────────────────────────────────────────────────────────────────────────────────────────────

  const actions: RowActions = {
    startEdit: (value, field) => {
      if (maintenance) return;
      setRowError(value, null);
      setEditing({
        id: value.id,
        field,
        draft: field === "label" ? value.label : (value.code ?? ""),
        error: null,
        saving: false,
      });
    },
    changeDraft: (text) => {
      const current = editingRef.current;
      if (!current) return;
      setEditing({ ...current, draft: current.field === "code" ? text.toUpperCase() : text, error: null });
    },
    commitEdit,
    cancelEdit: () => {
      const current = editingRef.current;
      setEditing(null);
      if (current) focusCell({ id: current.id, cell: current.field });
    },
    pickColor: (value, color: RefColor) =>
      run(
        value,
        () => mutations.update(value.id, { color }),
        (updated) => {
          showSaved(updated.id);
          announce(t("settings.saved_announce", { label: updated.label }));
        },
      ),
    makeDefault: (value) =>
      run(
        value,
        () => mutations.update(value.id, { is_default: true }),
        () => announce(t("ref.announce.default", { label: value.label, list: name })),
      ),
    setActive: (value, active) =>
      run(
        value,
        () => mutations.setActive(value.id, active),
        () => announce(t(active ? "ref.announce.reactivated" : "ref.announce.deactivated", { label: value.label })),
      ),
    askDelete: (value) => {
      setRowError(value, null);
      setDeleting(value);
    },
    handleKeyDown,
    handlePointerDown,
    handleBlur,
    dismissError: (value) => setRowError(value, null),
  };

  // ── Maintenance: nothing stays half-done (ux §5.11) ──────────────────────────────────────────────────────────────

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when maintenance starts only.
  useEffect(() => {
    if (!maintenance) return;
    setAdding(false);
    setEditing(null);
    cancelDrag(false);
  }, [maintenance]);

  // ── Grid keyboard (ux §7.1) ──────────────────────────────────────────────────────────────────────────────────────

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Keys from an open popover or menu reach here through the React tree only: they belong to it.
    if (!gridRef.current?.contains(target) || target.tagName === "INPUT" || dragRef.current) return;
    const id = target.dataset.rowId;
    const cell = target.dataset.cell as Cell | undefined;
    if (!id || !cell) return;
    const row = ids.indexOf(id);
    const col = cells.indexOf(cell);
    let next: Focus | null = null;
    const at = (r: number) => ids[Math.min(Math.max(r, 0), ids.length - 1)];
    const meta = event.metaKey;
    switch (event.key) {
      case "ArrowDown":
        next = { id: at(meta ? ids.length - 1 : row + 1) as string, cell };
        break;
      case "ArrowUp":
        next = { id: at(meta ? 0 : row - 1) as string, cell };
        break;
      case "PageDown":
        next = { id: at(row + PAGE_ROWS) as string, cell };
        break;
      case "PageUp":
        next = { id: at(row - PAGE_ROWS) as string, cell };
        break;
      case "ArrowRight":
        next = { id, cell: cells[Math.min(col + 1, cells.length - 1)] as Cell };
        break;
      case "ArrowLeft":
        next = { id, cell: cells[Math.max(col - 1, 0)] as Cell };
        break;
      case "Home":
        next = { id, cell: cells[0] as Cell };
        break;
      case "End":
        next = { id, cell: cells[cells.length - 1] as Cell };
        break;
      default:
        return;
    }
    event.preventDefault();
    focusCell(next);
  };

  const onGridFocus = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const id = target.dataset.rowId;
    const cell = target.dataset.cell as Cell | undefined;
    if (id && cell && (focus?.id !== id || focus.cell !== cell)) setFocus({ id, cell });
  };

  // ── Render ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const def = REF_LISTS[list];
  const rowErrorOf = (value: RefValue) => {
    const error = rowErrors[value.id];
    // A refetch that changed the value removes its error (ux §5.8).
    return error && error.snapshot === JSON.stringify(value) ? error.message : null;
  };
  const order = drag?.mode === "keyboard" ? drag.order : null;
  const deletingIndex = deleting ? ids.indexOf(deleting.id) : -1;

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-(--rayon-grand) border border-border bg-card">
        <div
          ref={gridRef}
          role="grid"
          aria-label={t("ref.grid.label", { list: name })}
          aria-rowcount={values.length + 1}
          tabIndex={-1}
          onKeyDown={onGridKeyDown}
          onFocus={onGridFocus}
          className="outline-none"
        >
          <HeaderRow list={list} cells={cells} compact={compact} />
          <div ref={rowsRef} className="relative flex flex-col">
            {values.map((value, index) => {
              const held = drag?.id === value.id;
              return (
                <ValueRow
                  key={value.id}
                  value={value}
                  values={values}
                  list={list}
                  index={order ? order.indexOf(value.id) : index}
                  compact={compact}
                  stacked={stacked}
                  maintenance={maintenance}
                  tabStop={stop?.id === value.id ? stop.cell : null}
                  editing={editing?.id === value.id ? editing : null}
                  saved={saved[value.id] ?? null}
                  error={rowErrorOf(value)}
                  busy={busy.has(value.id)}
                  picked={held}
                  lift={held && drag?.mode === "pointer" ? drag.lift : null}
                  order={order ? order.indexOf(value.id) : undefined}
                  actions={actions}
                  codeHelpId={codeHelpId}
                />
              );
            })}
            {drag?.mode === "pointer" && drag.indicator !== null && (
              <div
                aria-hidden="true"
                data-drop-indicator
                style={{ top: drag.indicator - 1 }}
                className="pointer-events-none absolute right-1.5 left-1.5 z-20 h-0.5 bg-primary before:absolute before:-top-0.5 before:-left-0.5 before:size-1.5 before:rounded-full before:bg-primary"
              />
            )}
          </div>
        </div>
        {def.code === "editable" && (
          <span id={codeHelpId} className="sr-only">
            {t("ref.code.help")}
          </span>
        )}
        {adding && !maintenance && (
          <AddRow
            list={list}
            values={values}
            compact={compact}
            onAdd={mutations.create}
            onAdded={(created) => {
              showSaved(created.id);
              onNotice(null);
              // The new value is last; its `position` is not its rank (a delete leaves a gap in the positions).
              const shown = valuesRef.current;
              const total = shown.some((v) => v.id === created.id) ? shown.length : shown.length + 1;
              announce(t("ref.announce.added", { label: created.label, list: name, n: total, total }));
              requestAnimationFrame(() =>
                gridRef.current
                  ?.querySelector(`[data-value-row="${created.id}"]`)
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }}
            onCancel={() => {
              setAdding(false);
              focusCell("add");
            }}
            onElsewhere={(target) => placeFailure(null, target)}
          />
        )}
      </div>
      {!adding && (
        <Button
          ref={addButtonRef}
          variant="outline"
          className={cn(SECONDARY_BUTTON, "self-start")}
          aria-disabled={maintenance || undefined}
          aria-describedby={maintenance ? `${uid}-add-m` : undefined}
          onClick={() => !maintenance && setAdding(true)}
        >
          <PlusIcon aria-hidden="true" />
          {t("ref.add.button")}
        </Button>
      )}
      {maintenance && (
        <span id={`${uid}-add-m`} className="sr-only">
          {t("ref.disabled.maintenance")}
        </span>
      )}
      <DeleteDialog
        value={deleting}
        listName={name}
        onClose={() => setDeleting(null)}
        onDelete={async (value) => {
          await mutations.remove(value.id);
          onNotice(null);
          announce(t("ref.announce.deleted", { label: value.label, list: name }));
          const next = values[deletingIndex + 1] ?? values[deletingIndex - 1];
          if (next) {
            afterDialog.current = true;
            focusCell({ id: next.id, cell: "label" });
          }
        }}
        onDeactivate={(value) => actions.setActive(value, false)}
        onElsewhere={(target) => placeFailure(null, target)}
        restoreFocus={() => {
          afterDialog.current = false;
          return applyFocus();
        }}
      />
    </div>
  );
}

/** The column headers (ux §2): visible in the full layout, read by screen readers in both. */
function HeaderRow({ list, cells, compact }: { list: RefList; cells: Cell[]; compact: boolean }) {
  const def = REF_LISTS[list];
  const header: Record<Cell, MessageKey> = {
    handle: "ref.col.handle",
    color: "ref.col.color",
    label: "ref.col.label",
    semantic: "ref.col.semantic",
    code: "ref.col.code",
    default: "ref.col.default",
    active: "ref.col.active",
    delete: "ref.col.actions",
    menu: "ref.col.actions",
  };
  // Only these headers have visible text (design/README.md, departure 6).
  const visible: Partial<Record<Cell, true>> = { label: true, semantic: true, code: true, active: true };
  const shown = compact ? cells : cells.filter((c) => c !== "code" || def.code !== null);
  return (
    <div
      role="row"
      aria-rowindex={1}
      className={cn(
        "etiquette flex h-8 items-center gap-1 border-b border-border px-2 text-muted-foreground",
        compact && "sr-only",
      )}
    >
      {shown.map((cell) => (
        <div
          key={cell}
          role="columnheader"
          className={cn(CELL_CLASS[cell], cell === "label" && "px-1", !visible[cell] && "[&>span]:sr-only")}
        >
          <span>{t(header[cell])}</span>
        </div>
      ))}
    </div>
  );
}

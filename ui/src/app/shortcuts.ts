import { type RefObject, useEffect, useRef } from "react";
import type { MessageKey } from "@/i18n";
import { events, listenWhileActive } from "@/lib/ipc";
import { NAV_IDS, type NavId } from "./nav";

/**
 * Keyboard shortcuts of the shell (spec decisions 6-8, `design/shell-ux.md` §4). One registry of chords; components
 * register handlers by id and scope; keystrokes and native-menu events land in the same `dispatchShortcut`.
 *
 * - `global`: always on. `page`: registered by the mounted route, wins over `global` for the same id, gone when the
 *   route unmounts. `modal`: wins while a modal is open, and registering one counts as a modal being open.
 * - While a modal is open, page and global handlers are suspended: the chord is swallowed. Only `settings` stays on.
 * - In an editable target only chords with `allowInEditable` fire; the keystroke is still `preventDefault`ed so
 *   WebKit does not hand it to the native menu.
 */

export type ShortcutScope = "global" | "page" | "modal";
export type ShortcutId =
  | "search"
  | "new"
  | "timer_toggle"
  | "settings"
  | "toasts"
  | "filter"
  | "toggle_sidebar"
  | "shortcuts_help"
  | "focus_mode"
  | `go.${NavId}`;
export type ShortcutGroup = "general" | "create_time" | "page" | "navigation";

export interface ShortcutDef {
  id: ShortcutId;
  /** `Mod` is ⌘; `Ctrl`, `Shift`, `Alt` are literal. The last part is the key: `Mod+K`, `Ctrl+Mod+S`, `Mod+1`. */
  chord: string;
  labelKey: MessageKey;
  allowInEditable?: boolean;
  /** Help-sheet group, titled `shortcuts.group.<group>`. */
  group: ShortcutGroup;
}

const go = (id: NavId, index: number): ShortcutDef => ({
  id: `go.${id}`,
  chord: `Mod+${index + 1}`,
  labelKey: "shortcuts.go",
  group: "navigation",
});

/** The defaults, in help-sheet order. */
export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: "search", chord: "Mod+K", labelKey: "shortcuts.search", allowInEditable: true, group: "general" },
  { id: "settings", chord: "Mod+,", labelKey: "shortcuts.settings", allowInEditable: true, group: "general" },
  { id: "toasts", chord: "Alt+Mod+T", labelKey: "shortcuts.toasts", allowInEditable: true, group: "general" },
  { id: "shortcuts_help", chord: "Mod+/", labelKey: "shortcuts.shortcuts_help", group: "general" },
  { id: "new", chord: "Mod+N", labelKey: "shortcuts.new", group: "create_time" },
  { id: "timer_toggle", chord: "Mod+T", labelKey: "shortcuts.timer_toggle", group: "create_time" },
  { id: "filter", chord: "Mod+F", labelKey: "shortcuts.filter", group: "page" },
  // Editor focus mode (#53): registered by each mounted `FocusMode`, toggles from inside the editor too.
  {
    id: "focus_mode",
    chord: "Shift+Mod+Enter",
    labelKey: "shortcuts.focus_mode",
    allowInEditable: true,
    group: "page",
  },
  { id: "toggle_sidebar", chord: "Ctrl+Mod+S", labelKey: "shortcuts.toggle_sidebar", group: "navigation" },
  ...NAV_IDS.map(go),
];

const BY_ID = new Map(SHORTCUTS.map((def) => [def.id, def]));

/** Ids whose global handler still runs while a modal is open. */
const OPEN_IN_MODAL: ReadonlySet<ShortcutId> = new Set<ShortcutId>(["settings", "toasts"]);

/** A menu event this soon after the keyboard dispatch of the same id is the same keystroke twice. */
const DOUBLE_FIRE_MS = 100;

// ---- Chords ---------------------------------------------------------------------------------------------------

interface ParsedChord {
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

function parseChord(chord: string): ParsedChord {
  const parts = chord.split("+");
  // A chord whose key is "+" would split into an empty last part; none exists, so the last part is the key.
  const key = (parts.pop() ?? "").toLowerCase();
  return {
    meta: parts.includes("Mod"),
    ctrl: parts.includes("Ctrl"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
    key,
  };
}

const PARSED = SHORTCUTS.map((def) => ({ def, chord: parseChord(def.chord) }));

const IS_LETTER = /^\p{L}$/u;
const IS_DIGIT = /^\d$/;

/**
 * Modifiers match exactly, except `Shift` on a chord whose key is not a letter: on AZERTY (the cabinet's layout) `/`
 * is typed with Shift and the digits of `⌘1…⌘9` come out as `&é"'(-è_ç` unshifted, so a strict check would never fire.
 * A digit chord also matches the physical key (`event.code`) when Shift is not held.
 */
function matches(chord: ParsedChord, event: KeyboardEvent): boolean {
  if (chord.meta !== event.metaKey || chord.ctrl !== event.ctrlKey || chord.alt !== event.altKey) return false;
  if (chord.shift ? !event.shiftKey : event.shiftKey && IS_LETTER.test(chord.key)) return false;
  if (chord.key === event.key.toLowerCase()) return true;
  // ⌥ turns a letter into another character on a Mac (⌥T types "†"): match the physical key.
  if (chord.alt && IS_LETTER.test(chord.key) && event.code === `Key${chord.key.toUpperCase()}`) return true;
  return IS_DIGIT.test(chord.key) && !event.shiftKey && event.code === `Digit${chord.key}`;
}

/** The shortcut a keydown stands for, if any. */
export function shortcutFor(event: KeyboardEvent): ShortcutDef | undefined {
  return PARSED.find(({ chord }) => matches(chord, event))?.def;
}

/** Keys whose macOS notation is a glyph, not the key name. */
const KEY_GLYPHS: Readonly<Record<string, string>> = { enter: "↩" };

/** macOS notation, modifiers in system order: `Ctrl+Mod+S` → « ⌃⌘S », `Shift+Mod+Enter` → « ⇧⌘↩ ». */
export function formatChord(chord: string): string {
  const { meta, ctrl, shift, alt, key } = parseChord(chord);
  const name = KEY_GLYPHS[key] ?? key.toUpperCase();
  return `${ctrl ? "⌃" : ""}${alt ? "⌥" : ""}${shift ? "⇧" : ""}${meta ? "⌘" : ""}${name}`;
}

/** The chord of a shortcut in macOS notation, for tooltips and accessible names. */
export function chordOf(id: ShortcutId): string {
  const def = BY_ID.get(id);
  return def ? formatChord(def.chord) : "";
}

// ---- Registrations --------------------------------------------------------------------------------------------

interface Registration {
  id: ShortcutId;
  scope: ShortcutScope;
  run: () => void;
}

const registrations: Registration[] = [];
let modalDepth = 0;
/** How many of the open modals ask a question (`alertdialog`). */
let confirmationDepth = 0;
/** How many mounted `useSuppressedShortcuts` hold each id: a held id runs no handler, whatever the scope. */
const suppressed = new Map<ShortcutId, number>();
const lastKeyboardDispatch = new Map<ShortcutId, number>();
const modalsClosedListeners = new Set<() => void>();

function changeModalDepth(delta: 1 | -1): void {
  modalDepth += delta;
  if (modalDepth > 0) return;
  // After the commit: one modal replacing another closes the first before it opens the second.
  queueMicrotask(() => {
    if (modalDepth === 0) for (const listener of modalsClosedListeners) listener();
  });
}

export function isModalOpen(): boolean {
  return modalDepth > 0;
}

export function isConfirmationOpen(): boolean {
  return confirmationDepth > 0;
}

/** Calls `listener` each time the last open modal closes; returns the unsubscribe. */
export function onModalsClosed(listener: () => void): () => void {
  modalsClosedListeners.add(listener);
  return () => modalsClosedListeners.delete(listener);
}

function register(entry: Registration): () => void {
  registrations.push(entry);
  if (entry.scope === "modal") changeModalDepth(1);
  return () => {
    const at = registrations.indexOf(entry);
    // Already removed: the modal count must not drop twice.
    if (at < 0) return;
    registrations.splice(at, 1);
    if (entry.scope === "modal") changeModalDepth(-1);
  };
}

/** The most recently registered handler of `id` in `scope`. */
function find(id: ShortcutId, scope: ShortcutScope): Registration | undefined {
  return registrations.findLast((entry) => entry.id === id && entry.scope === scope);
}

function resolve(id: ShortcutId): Registration | undefined {
  if (suppressed.has(id)) return undefined;
  if (modalDepth > 0) return find(id, "modal") ?? (OPEN_IN_MODAL.has(id) ? find(id, "global") : undefined);
  return find(id, "page") ?? find(id, "global");
}

/**
 * Runs the handler of `id` as the keyboard or the native menu would. Returns whether one ran. A menu event is
 * dropped when the keyboard just ran the same shortcut (double-fire guard); a menu dispatch never checks for an
 * editable target.
 */
export function dispatchShortcut(id: ShortcutId, origin: "keyboard" | "menu"): boolean {
  if (origin === "menu") {
    const last = lastKeyboardDispatch.get(id);
    if (last !== undefined && Date.now() - last < DOUBLE_FIRE_MS) return false;
  }
  const handler = resolve(id);
  if (!handler) return false;
  handler.run();
  return true;
}

// ---- Hooks ----------------------------------------------------------------------------------------------------

/** Runs `handler` for shortcut `id` while the component is mounted. The latest `handler` is always the one called. */
export function useShortcutHandler(id: ShortcutId, handler: () => void, scope: ShortcutScope = "global"): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => register({ id, scope, run: () => latest.current() }), [id, scope]);
}

/**
 * Marks a modal as open while `open` is true, for modals that register no `modal` handler of their own. `confirmation`
 * for one that asks a question, which `isConfirmationOpen` then tells.
 */
export function useModalOpen(open: boolean, { confirmation = false } = {}): void {
  useEffect(() => {
    if (!open) return;
    const asks = confirmation ? 1 : 0;
    confirmationDepth += asks;
    changeModalDepth(1);
    return () => {
      confirmationDepth -= asks;
      changeModalDepth(-1);
    };
  }, [open, confirmation]);
}

/**
 * While `active`, the shortcuts `ids` do nothing (keyboard and native menu); their chords stay owned, so WebKit does
 * not pass them on either. Focus mode (#53) holds `go.*` and `toggle_sidebar`, whose handlers act on the inert shell:
 * `useModalOpen` cannot do that, it would also suspend `focus_mode` itself and `⌘K`.
 */
export function useSuppressedShortcuts(ids: readonly ShortcutId[], active = true): void {
  const key = ids.join(" ");
  useEffect(() => {
    if (!active || key === "") return;
    const held = key.split(" ") as ShortcutId[];
    for (const id of held) suppressed.set(id, (suppressed.get(id) ?? 0) + 1);
    return () => {
      for (const id of held) {
        const count = (suppressed.get(id) ?? 1) - 1;
        if (count > 0) suppressed.set(id, count);
        else suppressed.delete(id);
      }
    };
  }, [key, active]);
}

/** `⌘F` target of the mounted page: focuses and selects the field, or runs the page's own handler. */
export function usePageFilter(target: RefObject<HTMLInputElement | null> | (() => void)): void {
  useShortcutHandler(
    "filter",
    () => {
      if (typeof target === "function") return target();
      target.current?.focus();
      target.current?.select();
    },
    "page",
  );
}

/** `⌘N` of the mounted page; without one, the shell opens the « + » menu. */
export function usePageNew(handler: () => void): void {
  useShortcutHandler("new", handler, "page");
}

const EDITABLE_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "range",
  "color",
  "file",
  "image",
]);

/** `input` (text-like), `textarea`, `select` or anything inside a `[contenteditable]` (the editor). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) return true;
  if (target instanceof HTMLInputElement) return !EDITABLE_INPUT_TYPES.has(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  const def = shortcutFor(event);
  if (!def) return;
  // Every chord the registry owns is ours: WebKit must not pass it on to the native menu.
  event.preventDefault();
  // Every owned keystroke arms the double-fire guard, run or swallowed: its menu echo must not run it (again).
  lastKeyboardDispatch.set(def.id, Date.now());
  if (event.repeat || (isEditableTarget(event.target) && !def.allowInEditable)) return;
  dispatchShortcut(def.id, "keyboard");
}

/** `menu_action` from the native menu runs the same registry action as the keystroke. Mounted with the listener. */
export function useMenuActions(): void {
  useEffect(
    () => listenWhileActive(events.menuAction, "menu_action", ({ action }) => dispatchShortcut(action, "menu")),
    [],
  );
}

/** Listens to keydown on `window` while mounted. The app shell calls it once. */
export function useShortcutListener(): void {
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

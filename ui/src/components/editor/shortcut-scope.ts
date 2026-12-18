/**
 * Shortcut scope of the editor (api-contract §3). Every editor root, and every piece of editor UI rendered in a portal
 * outside it (link popover, formatting toolbar, slash, colour and block menus), carries `data-harvey-editor=""`.
 *
 * Contract for the global shortcut layer (#40): the global `⌘K` (search) handler skips an event when
 * `isInsideEditor(event.target)` is true or the event is `defaultPrevented`, whatever phase it listens in. Inside an
 * editor `⌘K` is the link shortcut.
 */

/** The attribute name, for `setAttribute` and for `{...{ [EDITOR_SCOPE_ATTRIBUTE]: "" }}` in JSX. */
export const EDITOR_SCOPE_ATTRIBUTE = "data-harvey-editor";

/** Props to spread on an editor root or an editor portal: `<div {...editorScopeProps}>`. */
export const editorScopeProps = { [EDITOR_SCOPE_ATTRIBUTE]: "" } as const;

const SELECTOR = `[${EDITOR_SCOPE_ATTRIBUTE}]`;

/**
 * `applyThemedRoot` of `BlockNoteView`: BlockNote mounts its floating UI (colour picker, block-type select, drag handle
 * menu, tooltips) in roots outside the editor's DOM, and calls this on each. They get the scope marker, so `⌘K` in them
 * stays in the editor (`isInsideEditor`).
 */
export function markEditorPortal(element: HTMLElement): void {
  element.setAttribute(EDITOR_SCOPE_ATTRIBUTE, "");
}

/** True when `target` is an element (or a node inside one) that belongs to an editor or to one of its portals. */
export function isInsideEditor(target: EventTarget | null): boolean {
  if (!target || typeof (target as Node).nodeType !== "number") return false;
  const node = target as Node;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return element?.closest(SELECTOR) != null;
}

/** True for a keydown of `key` (case-insensitive). Chrome autofill sends keydown events with no `key` at all. */
export function isKey(event: KeyboardEvent, key: string): boolean {
  return typeof event.key === "string" && event.key.toLowerCase() === key;
}

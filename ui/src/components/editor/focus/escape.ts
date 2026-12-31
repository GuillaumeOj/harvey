/**
 * When `Échap` leaves focus mode (spec decision 4, ux-notes §5). One `Échap` does one thing: an IME composition, an
 * open editor overlay (slash or `@` menu, date picker, formatting toolbar, link popover, side-menu or callout menu, a bar tooltip) or a
 * handler that already used the key takes it first; a modal is above the layer and gets it.
 *
 * Read in the capture phase on `window`: BlockNote's own `Escape` binding blurs the editor and prevents the default
 * on every `Escape` it sees, so "not `defaultPrevented`" can only mean "not used before it reached the editor". The
 * overlays are therefore detected by their presence in the document when the key arrives, before they close.
 */

/** Editor overlays and bar tooltips; each closes on `Échap` by itself. */
export const OVERLAY_SELECTOR = [
  ".harvey-menu",
  ".harvey-link-popover",
  "[data-harvey-toolbar]",
  '[role="menu"]',
  '[role="listbox"]',
  // #51: the date picker (`.harvey-picker`, a `role="dialog"` in a Radix popover) and any Radix popover or dialog portal.
  '[role="dialog"]',
  "[data-radix-popper-content-wrapper]",
  '[data-slot="popover-content"]',
  '[data-slot="tooltip-content"]',
].join(", ");

/** True when this keydown should leave the focus mode whose layer is `layer`. */
export function escapeLeavesFocus(event: KeyboardEvent, layer: HTMLElement): boolean {
  // `keyCode` 229: WebKit's keydown during an IME composition, whose `isComposing` can already be false.
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return false;
  const target = event.target;
  if (!(target instanceof Node)) return false;
  // A full-window screen covers the layer (the restore screen, #66): the key is not for it, even from the body.
  if (layer.closest("[inert]") !== null) return false;
  const doc = layer.ownerDocument;
  // After BlockNote's `Escape` blurred the editor the focus is on the body, which is still "in" the layer for the user.
  const inLayer = layer.contains(target) || target === doc.body || target === doc.documentElement;
  if (!inLayer) return false;
  // An overlay inside the inert shell cannot take the key, nor be closed by the user: it must not block the exit.
  return !Array.from(doc.querySelectorAll(OVERLAY_SELECTOR)).some((overlay) => overlay.closest("[inert]") === null);
}

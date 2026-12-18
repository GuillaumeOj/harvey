/**
 * Callout (« Encadré »): Harvey's custom block, not built into BlockNote 0.57 (ADR-006 Block set). Prop `variant`:
 * `info` | `warning` | `success` | `error`; inline content.
 *
 * Plain DOM, not React, so it also renders in a headless editor (the tests and the HTML export). An icon button at
 * the start opens a menu of the four variants (ux-notes §6): `role="menu"` with radio items, `↑`/`↓`/`↩`/`Échap`,
 * focus back on the button. Each variant is icon + tint + border, never colour alone. A change is announced through a
 * bubbling `harvey:announce` event that `RichTextEditor` turns into a live-region message.
 */
import { createBlockSpec } from "@blocknote/core";
import { ReadOnlyExtension } from "@blocknote/core/extensions";
import { harveyFr } from "../locale/fr";

export const CALLOUT_VARIANTS = ["info", "warning", "success", "error"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

export function isCalloutVariant(value: unknown): value is CalloutVariant {
  return typeof value === "string" && (CALLOUT_VARIANTS as readonly string[]).includes(value);
}

/** The class the callout renders with and the paste / internal-HTML parser recognises. */
export const CALLOUT_CLASS = "harvey-callout";

/** Bubbles from the editor DOM with `{ message }`: a short UI message for the live region (never document content). */
export const ANNOUNCE_EVENT = "harvey:announce";

const SVG_NS = "http://www.w3.org/2000/svg";

/** lucide `info`, `triangle-alert`, `circle-check`, `circle-x` (24×24 paths). */
const ICONS: Record<CalloutVariant, string[]> = {
  info: ["M12 16v-4", "M12 8h.01"],
  warning: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"],
  success: ["m9 12 2 2 4-4"],
  error: ["m15 9-6 6", "m9 9 6 6"],
};

function icon(variant: CalloutVariant): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(name, value);
  if (variant !== "warning") {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "10");
    svg.append(circle);
  }
  for (const d of ICONS[variant]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** lucide `check`: the mark of the current variant in the menu (`aria-checked` is the accessible state). */
function check(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    class: `${CALLOUT_CLASS}-check`,
  }))
    svg.setAttribute(name, value);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M20 6 9 17l-5-5");
  svg.append(path);
  return svg;
}

/** The label of a variant, e.g. « Attention ». */
export function variantLabel(variant: CalloutVariant): string {
  return harveyFr.callout.variants[variant];
}

export const createCalloutBlock = createBlockSpec(
  {
    type: "callout",
    propSchema: { variant: { default: "info", values: CALLOUT_VARIANTS } },
    content: "inline",
  },
  {
    render: (block, editor) => {
      const dom = document.createElement("div");
      dom.className = CALLOUT_CLASS;
      dom.dataset.variant = block.props.variant;

      const button = document.createElement("button");
      button.type = "button";
      button.className = `${CALLOUT_CLASS}-icon`;
      button.contentEditable = "false";
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      const setVariantLook = (variant: CalloutVariant) => {
        dom.dataset.variant = variant;
        button.setAttribute("aria-label", harveyFr.callout.typeLabel(variantLabel(variant)));
        button.replaceChildren(icon(variant));
      };
      setVariantLook(block.props.variant);

      const contentDOM = document.createElement("div");
      contentDOM.className = `${CALLOUT_CLASS}-content`;
      dom.append(button, contentDOM);

      let menu: HTMLElement | undefined;
      const close = (refocus: boolean) => {
        if (!menu) return;
        menu.remove();
        menu = undefined;
        button.setAttribute("aria-expanded", "false");
        document.removeEventListener("pointerdown", onOutside, true);
        if (refocus) button.focus();
      };
      const onOutside = (event: Event) => {
        if (!menu?.contains(event.target as Node) && !button.contains(event.target as Node)) close(false);
      };
      const choose = (variant: CalloutVariant) => {
        close(true);
        if (variant === block.props.variant) return;
        // Announce first: the update re-renders the block, and this DOM leaves the document with it.
        dom.dispatchEvent(
          new CustomEvent(ANNOUNCE_EVENT, {
            bubbles: true,
            detail: { message: harveyFr.callout.changed(variantLabel(variant)) },
          }),
        );
        editor.updateBlock(block, { props: { variant } });
        // The update drew a new block: the button that had the focus left the document with the old one. Put the focus
        // on the new button, so a keyboard user stays on the callout instead of falling back to the page.
        const blockId = block.id;
        const next = Array.from(editor.prosemirrorView?.dom.querySelectorAll<HTMLElement>("[data-id]") ?? []).find(
          (el) => el.getAttribute("data-id") === blockId && el.querySelector(`.${CALLOUT_CLASS}-icon`),
        );
        next?.querySelector<HTMLElement>(`.${CALLOUT_CLASS}-icon`)?.focus();
      };
      const open = () => {
        if (menu || !editor.isEditable) return;
        const list = document.createElement("div");
        list.className = `${CALLOUT_CLASS}-menu`;
        list.setAttribute("role", "menu");
        list.setAttribute("aria-label", harveyFr.callout.menuLabel);
        const items = CALLOUT_VARIANTS.map((variant) => {
          const item = document.createElement("button");
          item.type = "button";
          item.className = `${CALLOUT_CLASS}-menu-item`;
          item.dataset.variant = variant;
          item.setAttribute("role", "menuitemradio");
          item.setAttribute("aria-checked", String(variant === block.props.variant));
          item.tabIndex = -1;
          const label = document.createElement("span");
          label.textContent = variantLabel(variant);
          item.append(icon(variant), label, check());
          item.addEventListener("click", () => choose(variant));
          return item;
        });
        const header = document.createElement("div");
        header.className = `${CALLOUT_CLASS}-menu-group`;
        header.setAttribute("role", "presentation");
        header.textContent = harveyFr.callout.menuLabel;
        list.append(header, ...items);
        list.addEventListener("keydown", (event) => {
          const current = items.indexOf(document.activeElement as HTMLButtonElement);
          const move = (index: number) => {
            event.preventDefault();
            items[Math.max(0, Math.min(items.length - 1, index))]?.focus();
          };
          if (event.key === "ArrowDown") move(current + 1);
          else if (event.key === "ArrowUp") move(current - 1);
          else if (event.key === "Home") move(0);
          else if (event.key === "End") move(items.length - 1);
          else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
          } else if (event.key === "Tab") close(false);
        });
        menu = list;
        dom.append(list);
        button.setAttribute("aria-expanded", "true");
        document.addEventListener("pointerdown", onOutside, true);
        (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
      };
      button.addEventListener("click", () => (menu ? close(true) : open()));
      button.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          open();
        }
      });
      const syncEditable = () => {
        button.toggleAttribute("disabled", !editor.isEditable);
        if (!editor.isEditable) close(false);
      };
      syncEditable();
      // An editability change does not re-render the block: follow it, so the button is never left (dis)abled.
      const stopSyncing = editor.getExtension(ReadOnlyExtension)?.store.subscribe(syncEditable);

      // The icon button and its menu are UI, not content. ProseMirror must not handle their events (↩ on a menu item
      // would split the block instead of choosing), nor redraw the block when they change (the open menu would go).
      // `renderFrame` would give both for free, but its frame also wraps the child blocks, which the callout box must
      // not hold. `view` is a variable because `render`'s return type does not declare the two hooks.
      const view = {
        dom,
        contentDOM,
        stopEvent: ({ target }: Event) =>
          target instanceof Node && (button.contains(target) || Boolean(menu?.contains(target))),
        ignoreMutation: (mutation: { type: string; target: Node }) =>
          mutation.type !== "selection" && !contentDOM.contains(mutation.target),
        destroy: () => {
          stopSyncing?.();
          close(false);
        },
      };
      return view;
    },
    parse: (element) => {
      if (!element.classList.contains(CALLOUT_CLASS)) return undefined;
      const variant = element.dataset.variant;
      return { variant: isCalloutVariant(variant) ? variant : "info" };
    },
  },
);

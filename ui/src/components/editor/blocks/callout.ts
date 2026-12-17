/**
 * Callout (« Encadré »): Harvey's custom block, not built into BlockNote 0.57 (ADR-006 Block set). Prop `variant`:
 * `info` | `warning` | `success` | `error`; inline content.
 *
 * This is the minimal, framework-free render of the core task (it also renders in a headless editor, which the tests
 * and the HTML export use). The variant picker and the visuals of the design come with `RichTextEditor`.
 */
import { createBlockSpec } from "@blocknote/core";

export const CALLOUT_VARIANTS = ["info", "warning", "success", "error"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

export function isCalloutVariant(value: unknown): value is CalloutVariant {
  return typeof value === "string" && (CALLOUT_VARIANTS as readonly string[]).includes(value);
}

/** The class the callout renders with and the paste / internal-HTML parser recognises. */
export const CALLOUT_CLASS = "harvey-callout";

export const createCalloutBlock = createBlockSpec(
  {
    type: "callout",
    propSchema: { variant: { default: "info", values: CALLOUT_VARIANTS } },
    content: "inline",
  },
  {
    render: (block) => {
      const dom = document.createElement("div");
      dom.className = CALLOUT_CLASS;
      dom.dataset.variant = block.props.variant;
      const contentDOM = document.createElement("div");
      contentDOM.className = `${CALLOUT_CLASS}-content`;
      dom.append(contentDOM);
      return { dom, contentDOM };
    },
    parse: (element) => {
      if (!element.classList.contains(CALLOUT_CLASS)) return undefined;
      const variant = element.dataset.variant;
      return { variant: isCalloutVariant(variant) ? variant : "info" };
    },
  },
);

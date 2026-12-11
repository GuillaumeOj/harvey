import { createReactBlockSpec } from "@blocknote/react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

export const CALLOUT_VARIANTS = ["info", "warning", "success", "error"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

export const CALLOUT_LABELS: Record<CalloutVariant, string> = {
  info: "Information",
  warning: "Attention",
  success: "Succès",
  error: "Erreur",
};

const ICONS = { info: Info, warning: TriangleAlert, success: CircleCheck, error: CircleAlert } as const;

/** Custom block (not built into BlockNote 0.57): an encadré with a status variant, inline content. */
export const createCalloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { variant: { default: "info", values: CALLOUT_VARIANTS } },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const variant = block.props.variant;
      const Icon = ICONS[variant];
      const next = CALLOUT_VARIANTS[(CALLOUT_VARIANTS.indexOf(variant) + 1) % CALLOUT_VARIANTS.length] ?? "info";
      return (
        <div className="harvey-callout" data-variant={variant}>
          <button
            type="button"
            contentEditable={false}
            className="harvey-callout-icon"
            title={`${CALLOUT_LABELS[variant]} — cliquer pour passer à « ${CALLOUT_LABELS[next]} »`}
            aria-label={`Encadré ${CALLOUT_LABELS[variant]}, changer le type`}
            onClick={() => {
              if (editor.isEditable) editor.updateBlock(block, { props: { variant: next } });
            }}
          >
            <Icon aria-hidden="true" />
          </button>
          <div className="harvey-callout-content" ref={contentRef} />
        </div>
      );
    },
    parse: (element) => {
      if (!element.classList.contains("harvey-callout")) return undefined;
      const variant = element.dataset.variant as CalloutVariant | undefined;
      return { variant: variant && CALLOUT_VARIANTS.includes(variant) ? variant : "info" };
    },
  },
);

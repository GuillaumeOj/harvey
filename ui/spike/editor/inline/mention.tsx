import { createReactInlineContentSpec } from "@blocknote/react";

/** `mention` inline content (spec §2.6, #51): `{ entity, id, label }`, rendered as a non-editable `@Label` chip. */
export const mentionInline = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      entity: { default: "person", values: ["person", "company", "matter"] },
      id: { default: "" },
      label: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <span className="harvey-chip" data-entity={inlineContent.props.entity} data-id={inlineContent.props.id}>
        @{inlineContent.props.label}
      </span>
    ),
  },
);

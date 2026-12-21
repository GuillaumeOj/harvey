/**
 * The `mention` and `date` inline content specs (spec §3.8): atoms with no inside content, mirroring
 * `ui/src/lib/richtext/document.ts` (`mention { entity, id, label }`, `date { date }`). React specs, so the chips can
 * read the resolution cache and the picker; copy/paste inside Harvey keeps them through the `data-*` props
 * (`attributes.ts`), external HTML never creates one.
 */
import { createReactInlineContentSpec } from "@blocknote/react";
import { DateChip } from "./DateChip";
import { MentionChip } from "./MentionChip";
import type { MentionEntity } from "./provider";

export const MENTION_ENTITIES: readonly MentionEntity[] = ["person", "company", "matter"];

export const mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      entity: { default: "person", values: MENTION_ENTITIES },
      id: { default: "" },
      label: { default: "" },
    },
    content: "none",
  } as const,
  {
    render: ({ inlineContent, editor, getPos }) => (
      <MentionChip
        entity={inlineContent.props.entity as MentionEntity}
        id={inlineContent.props.id}
        label={inlineContent.props.label}
        editor={editor as never}
        getPos={getPos as () => number | undefined}
      />
    ),
  },
);

export const date = createReactInlineContentSpec(
  { type: "date", propSchema: { date: { default: "" } }, content: "none" } as const,
  {
    render: ({ inlineContent, editor, getPos, updateInlineContent }) => (
      <DateChip
        date={inlineContent.props.date}
        editor={editor as never}
        getPos={getPos as () => number | undefined}
        onChange={(next) => updateInlineContent({ type: "date", props: { date: next } })}
      />
    ),
  },
);

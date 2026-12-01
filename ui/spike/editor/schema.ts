import { codeBlockOptions } from "@blocknote/code-block";
import {
  BlockNoteSchema,
  createCodeBlockSpec,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { createCalloutBlock } from "./blocks/callout";
import { dateInline } from "./inline/date";
import { mentionInline } from "./inline/mention";

/** Harvey's schema has no media or file block (#49): they are left out, so no menu, paste or drop can create one. */
export const REMOVED_BLOCK_TYPES = ["image", "video", "audio", "file", "pageBreak"] as const;

const { image: _image, video: _video, audio: _audio, file: _file, ...builtIn } = defaultBlockSpecs;

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...builtIn,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    codeBlock: createCodeBlockSpec({ ...codeBlockOptions, defaultLanguage: "text" }),
    callout: createCalloutBlock(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: mentionInline, date: dateInline },
  styleSpecs: defaultStyleSpecs,
});

export type HarveySchema = typeof schema;
export type HarveyEditor = typeof schema.BlockNoteEditor;
export type HarveyBlock = typeof schema.Block;

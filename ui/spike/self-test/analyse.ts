/** Pure analysis of a pasted document, shared by the in-app self-test and its Vitest twin. */
import { isAllowedHref } from "../editor/paste-filter";
import { blockInlines, type SerialisableBlock } from "../editor/serialise";
import type { PasteFixture } from "../fixtures/paste";

export type DocStats = {
  blockTypes: Record<string, number>;
  keptLinks: number;
  disallowedLinks: number;
  bold: boolean;
  underline: boolean;
  /** Text runs that kept a text or background colour (a paste must keep none). */
  coloured: number;
  /** Empty paragraphs that directly follow another one (the filter keeps at most one in a row). */
  repeatedEmptyParagraphs: number;
  nestedList: boolean;
};

const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);
export const MEDIA_TYPES = new Set(["image", "video", "audio", "file"]);

export function analyse(blocks: readonly SerialisableBlock[], stats?: DocStats): DocStats {
  const out = stats ?? {
    blockTypes: {},
    keptLinks: 0,
    disallowedLinks: 0,
    bold: false,
    underline: false,
    coloured: 0,
    repeatedEmptyParagraphs: 0,
    nestedList: false,
  };
  let previousEmpty = false;
  for (const block of blocks) {
    const inlines = blockInlines(block);
    const empty = block.type === "paragraph" && inlines.length === 0;
    if (empty && previousEmpty) out.repeatedEmptyParagraphs++;
    previousEmpty = empty;
    out.blockTypes[block.type] = (out.blockTypes[block.type] ?? 0) + 1;
    for (const item of inlines) {
      const runs = item.type === "link" ? (item.content ?? []) : [item];
      if (item.type === "link") {
        if (isAllowedHref(item.href)) out.keptLinks++;
        else out.disallowedLinks++;
      }
      for (const run of runs) {
        if (run.styles?.bold) out.bold = true;
        if (run.styles?.underline) out.underline = true;
        if (run.styles?.textColor || run.styles?.backgroundColor) out.coloured++;
      }
    }
    const children = block.children ?? [];
    if (LIST_TYPES.has(block.type) && children.some((child) => LIST_TYPES.has(child.type))) out.nestedList = true;
    analyse(children, out);
  }
  return out;
}

export function mediaBlocks(stats: DocStats): number {
  return Object.entries(stats.blockTypes)
    .filter(([type]) => MEDIA_TYPES.has(type))
    .reduce((sum, [, count]) => sum + count, 0);
}

/** Why a fixture's paste fails its expectations (empty when it passes), from the document alone. */
export function pasteFailures(stats: DocStats, expect: PasteFixture["expect"]): string[] {
  return [
    mediaBlocks(stats) > 0 && "image présente",
    stats.disallowedLinks > 0 && "lien non autorisé présent",
    stats.keptLinks !== expect.keptLinks && `liens gardés : ${stats.keptLinks}, attendu ${expect.keptLinks}`,
    expect.nestedList && !stats.nestedList && "liste imbriquée absente",
    stats.coloured > 0 && "couleur gardée",
    stats.repeatedEmptyParagraphs > 0 && "paragraphes vides à la suite",
    expect.heading && !stats.blockTypes.heading && "titre absent",
    expect.bold && !stats.bold && "gras absent",
    expect.underline && !stats.underline && "souligné absent",
    expect.table && !stats.blockTypes.table && "tableau absent",
    expect.checkList && !stats.blockTypes.checkListItem && "liste de cases absente",
  ].filter((failure): failure is string => typeof failure === "string");
}

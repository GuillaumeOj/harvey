/**
 * Seeded 50-page fixture (spec §2.8): ~25 000 words of mixed blocks, generated in code (never committed as JSON).
 * Same seed → same document, so sizes and timings are comparable between runs and machines.
 */
import { isoDate } from "../editor/dates";
import { FAKE_ENTITIES } from "../editor/fake-entities";
import type { SerialisableBlock, SerialisableInline } from "../editor/serialise";

export const FIXTURE_SEED = 29;
export const FIXTURE_PAGES = 50;
export const WORDS_PER_PAGE = 500;
export const FIXTURE_TABLES = 20;

const WORDS = (
  "le la les un une des du de et ou mais donc car dossier client contrat clause partie délai audience greffe " +
  "tribunal conclusions pièce preuve expertise honoraires facture rendez-vous courrier réponse relance échéance " +
  "procédure appel jugement ordonnance mémoire synthèse analyse risque montant indemnité préjudice faute bail " +
  "société associé mandat signature avenant résiliation obligation confidentialité notification mise en demeure " +
  "calendrier priorité suivi note réunion question point décision proposition accord refus réserve examen " +
  "transmis reçu urgent important prévu validé à pour avec sans selon après avant pendant dans sur sous entre"
).split(" ");

/** mulberry32: tiny, fast, good enough for fixtures. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Generated = { blocks: SerialisableBlock[]; words: number };

export function generateFixture(seed = FIXTURE_SEED, pages = FIXTURE_PAGES): Generated {
  const random = seededRandom(seed);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)] as T;
  let words = 0;

  const sentence = (min: number, max: number) => {
    const count = int(min, max);
    words += count;
    const text = Array.from({ length: count }, () => pick(WORDS)).join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const text = (value: string, styles: Record<string, boolean> = {}): SerialisableInline => ({
    type: "text",
    text: value,
    styles,
  });
  const date = (): SerialisableInline => ({
    type: "date",
    props: { date: isoDate(new Date(2027, int(1, 12) - 1, int(1, 28))) },
  });
  const mention = (): SerialisableInline => {
    const entity = pick(FAKE_ENTITIES);
    words += 1;
    return { type: "mention", props: { ...entity } };
  };

  /** A paragraph with marks, sometimes a link, a mention or a date. */
  const richParagraph = (): SerialisableBlock => {
    const content: SerialisableInline[] = [text(`${sentence(8, 20)} `)];
    const roll = random();
    if (roll < 0.25) content.push(text(sentence(2, 4), { bold: true }), text(" "));
    else if (roll < 0.4) content.push(text(sentence(2, 4), { italic: true }), text(" "));
    else if (roll < 0.5) content.push(text(sentence(1, 3), { code: true }), text(" "));
    if (random() < 0.3) {
      content.push({ type: "link", href: `https://exemple.test/doc/${int(1, 999)}`, content: [text(sentence(1, 3))] });
      content.push(text(" "));
    }
    if (random() < 0.25) content.push(mention(), text(" "));
    if (random() < 0.2) content.push(text("le "), date(), text(" "));
    content.push(text(`${sentence(6, 18)}.`));
    return { type: "paragraph", content };
  };
  const simple = (type: string, props: Record<string, unknown> = {}, children: SerialisableBlock[] = []) => ({
    type,
    props,
    content: [text(sentence(3, 10))],
    children,
  });
  const table = (): SerialisableBlock => {
    const cols = int(2, 4);
    const rows = int(3, 6);
    return {
      type: "table",
      content: {
        type: "tableContent",
        rows: Array.from({ length: rows }, () => ({
          cells: Array.from({ length: cols }, () => [text(sentence(1, 4))]),
        })),
      },
    };
  };

  const blocks: SerialisableBlock[] = [];
  const tableEvery = pages / FIXTURE_TABLES;
  for (let page = 0; page < pages; page++) {
    const pageStart = words;
    // A divider every 10 pages; it draws nothing from the random stream, so the rest of the fixture is unchanged.
    if (page % 10 === 0) blocks.push(simple("heading", { level: 1 }), { type: "divider" });
    blocks.push(simple("heading", { level: 2 }));
    if (page % tableEvery < 1) blocks.push(table());
    let step = 0;
    while (words - pageStart < WORDS_PER_PAGE) {
      switch (step++ % 9) {
        case 0:
        case 2:
        case 5:
          blocks.push(richParagraph());
          break;
        case 1:
          blocks.push(
            simple("bulletListItem", {}, [
              simple("bulletListItem"),
              simple("bulletListItem", {}, [simple("bulletListItem")]),
            ]),
            simple("bulletListItem"),
          );
          break;
        case 3:
          blocks.push(simple("numberedListItem"), simple("numberedListItem", {}, [simple("numberedListItem")]));
          break;
        case 4:
          blocks.push(simple("checkListItem", { checked: true }), simple("checkListItem", { checked: false }));
          break;
        case 6:
          blocks.push(
            page % 2 === 0
              ? simple("toggleListItem", {}, [richParagraph()])
              : simple("callout", { variant: pick(["info", "warning", "success", "error"] as const) }),
          );
          break;
        case 7:
          blocks.push(page % 3 === 0 ? simple("heading", { level: 3 }) : simple("quote"));
          break;
        default: {
          const code = `const total = ${int(1, 99)};\nif (total > ${int(1, 99)}) {\n  relancer("${pick(WORDS)}");\n}`;
          words += 6;
          blocks.push({ type: "codeBlock", props: { language: "typescript" }, content: [text(code)] });
        }
      }
    }
  }
  return { blocks, words };
}

/** Number of blocks, nested children included. */
export function countBlocks(blocks: readonly SerialisableBlock[]): number {
  return blocks.reduce((sum, block) => sum + 1 + countBlocks(block.children ?? []), 0);
}

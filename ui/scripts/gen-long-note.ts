/**
 * Regenerates `ui/tests/fixtures/long-note-50p.json` (rich-text feature, decision 10): BlockNote 0.57.0's own
 * `editor.document` for the spike's seeded 50-page document (seed 29, ~25 000 words), with the spike schema.
 * The Rust tests (`harvey-core`) validate and benchmark that file; #53 reuses it.
 *
 * Run: `bun run --cwd ui gen:long-note` (the path is resolved from this file, so any working directory works). A Vitest check (`tests/long-note.test.ts`) fails when the committed file
 * is stale. Excluded from coverage like the spike folder (dev tooling, never shipped).
 *
 * Block ids are random v4 UUIDs in BlockNote: they are replaced by ids drawn from a seeded random, so two runs give
 * identical bytes. Every other field stays exactly as the editor writes it.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BlockNoteEditor } from "@blocknote/core";
import { schema } from "../spike/editor/schema";
import { FIXTURE_SEED, generateFixture, seededRandom } from "../spike/fixtures/generate";

export const LONG_NOTE_PATH = resolve(import.meta.dirname, "../tests/fixtures/long-note-50p.json");

type Node = { id?: string; children?: Node[] };

/** UUID v4 text form from three draws of the seeded random. */
function uuidV4(random: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = "89ab"[Math.floor(random() * 4)] as string;
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** Overwrites every block id (nested children included), in document order, with a unique seeded v4 UUID. */
function reassignIds(blocks: Node[], random: () => number, seen = new Set<string>()): void {
  for (const block of blocks) {
    let id = uuidV4(random);
    while (seen.has(id)) id = uuidV4(random);
    seen.add(id);
    block.id = id;
    reassignIds(block.children ?? [], random, seen);
  }
}

/** The fixture's compact JSON, trailing newline included. */
export function buildLongNoteJson(): string {
  const { blocks } = generateFixture();
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never });
  const document = structuredClone(editor.document) as Node[];
  // A separate stream, so the ids never shift the generated content.
  reassignIds(document, seededRandom(FIXTURE_SEED ^ 0x5eed1d));
  return `${JSON.stringify(document)}\n`;
}

if (import.meta.main) {
  const json = buildLongNoteJson();
  writeFileSync(LONG_NOTE_PATH, json);
  console.log(`${LONG_NOTE_PATH}: ${Buffer.byteLength(json)} bytes`);
}

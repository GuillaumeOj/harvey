import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { schema } from "../editor/schema";
import { SAMPLE_DOCUMENT } from "./sample";

// docs/adr/evidence/006-blocknote/json-sample.json is BlockNote's document for SAMPLE_DOCUMENT (spec §2.7).
// Regenerate with: UPDATE_JSON_SAMPLE=1 bun run --cwd ui test spike/fixtures/json-sample.test.ts
const SAMPLE_PATH = resolve(process.cwd(), "../docs/adr/evidence/006-blocknote/json-sample.json");

/** Block ids are random UUIDs (unstable field): compared by shape only. */
const withoutIds = (json: string) => json.replace(/"id":\s*"[0-9a-f-]{36}"/g, '"id":"<uuid>"');

function sampleJson(): string {
  const editor = BlockNoteEditor.create({
    schema,
    // Fixtures are typed structurally; BlockNote validates them against the schema.
    initialContent: SAMPLE_DOCUMENT as never,
  });
  return `${JSON.stringify(editor.document, null, 2)}\n`;
}

describe("json-sample.json", () => {
  it("is BlockNote's JSON for the sample document (ids aside)", () => {
    const json = sampleJson();
    if (process.env.UPDATE_JSON_SAMPLE || !existsSync(SAMPLE_PATH)) writeFileSync(SAMPLE_PATH, json);
    expect(withoutIds(readFileSync(SAMPLE_PATH, "utf8"))).toBe(withoutIds(json));
  });

  it("covers every block type and the mention and date inline content", () => {
    const json = sampleJson();
    for (const type of Object.keys(schema.blockSpecs)) expect(json).toContain(`"type": "${type}"`);
    for (const type of ["link", "mention", "date"]) expect(json).toContain(`"type": "${type}"`);
  });

  it("serialises with the same key order every time", () => {
    expect(withoutIds(sampleJson())).toBe(withoutIds(sampleJson()));
  });
});

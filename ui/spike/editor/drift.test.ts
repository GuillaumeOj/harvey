import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type Colour,
  type Document,
  ALLOWED_LINK_SCHEMES as GENERATED_SCHEMES,
  type TableCell,
  type TableContent,
} from "@/lib/richtext/document";
import { ALLOWED_LINK_SCHEMES } from "./paste-filter";
import type { HarveyEditor } from "./schema";

/**
 * Drift check between the editor and the Rust model (api-contract §5).
 *
 * The type assertions run in `tsc -p spike` (`bun run typecheck`, part of `lint-ui`): a mismatch is a compile error.
 * Vitest only runs the runtime assertions. Never loosen `src/lib/richtext/document.ts` by hand: the fix belongs
 * in harvey-core (see the Rust model's `richtext` module).
 */

/**
 * BlockNote's *static* types are looser than what its editor emits, in two documented places; this narrows them
 * to the emitted values so that every other difference still fails the check:
 *  - colour props and styles (`backgroundColor`, `textColor`) are typed `string`; the editor only emits palette names
 *    (the model validates them at runtime);
 *  - `columnWidths` is typed `(number | undefined)[]`; the editor emits `null` for an unresized column;
 *  - a row's `cells` is typed as bare inline content or table cells; the editor always emits table cells;
 *  - the props `isToggleable` (heading), `colspan` and `rowspan` (table cell) are typed optional; the editor always fills them in.
 */
type AlwaysEmitted = "isToggleable" | "colspan" | "rowspan";
type AsEmitted<T> = T extends readonly (infer U)[]
  ? AsEmitted<U>[]
  : T extends object
    ? {
        [K in keyof T as K extends AlwaysEmitted ? never : K]: K extends "backgroundColor" | "textColor"
          ? undefined extends T[K]
            ? Colour | undefined
            : Colour
          : K extends "columnWidths"
            ? (number | null)[]
            : K extends "cells"
              ? AsEmitted<Extract<T[K], readonly { type: "tableCell" }[]>>
              : AsEmitted<T[K]>;
      } & { [K in keyof T as K extends AlwaysEmitted ? K : never]-?: Exclude<T[K], undefined> }
    : T;

type EditorDocument = HarveyEditor["document"];
type EditorBlock = EditorDocument[number];
type EditorTable = Extract<EditorBlock, { type: "table" }>;
type EditorCell = Extract<EditorTable["content"]["rows"][number]["cells"][number], { type: "tableCell" }>;

describe("editor ↔ harvey-core drift", () => {
  it("the editor document is assignable to the generated Document", () => {
    expectTypeOf<AsEmitted<EditorDocument>>().toExtend<Document>();
    // A plain assignment as well: its error message names the property that drifted.
    const assign = (doc: AsEmitted<EditorDocument>): Document => doc;
    expect(assign).toBeTypeOf("function");
  });

  it("every table property the editor can emit is known to the model", () => {
    // Assignability allows extra properties, so a field added by BlockNote (headerRows, headerCols) needs its own check.
    expectTypeOf<keyof EditorTable["content"]>().toExtend<keyof TableContent>();
    expectTypeOf<keyof EditorCell["props"]>().toExtend<keyof TableCell["props"]>();
  });

  it("the paste filter allows exactly the generated link schemes", () => {
    expect([...ALLOWED_LINK_SCHEMES]).toEqual([...GENERATED_SCHEMES]);
  });
});

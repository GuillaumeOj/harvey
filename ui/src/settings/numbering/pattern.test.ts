import { describe, expect, it } from "vitest";
import { clampWidth, onlySeq, readPattern, spokenPattern } from "./pattern";

describe("readPattern", () => {
  it("reads the tokens and the text between them, with the place of the number", () => {
    expect(readPattern("D-{YYYY}{YY}{MM}/{SEQ:4}{AREA}{CLIENT}")).toEqual([
      { kind: "text", text: "D-" },
      { kind: "year" },
      { kind: "short_year" },
      { kind: "month" },
      { kind: "text", text: "/" },
      { kind: "seq", width: 4, from: 17, to: 24 },
      { kind: "area" },
      { kind: "client" },
    ]);
    expect(readPattern("")).toEqual([]);
  });

  it("reads {{ as a brace, so that the token after it is text", () => {
    expect(readPattern("{{YYYY}")).toEqual([{ kind: "text", text: "{YYYY}" }]);
    expect(readPattern("{{{YYYY}")).toEqual([{ kind: "text", text: "{" }, { kind: "year" }]);
    expect(readPattern("{{SEQ:3}{SEQ:2}")).toEqual([
      { kind: "text", text: "{SEQ:3}" },
      { kind: "seq", width: 2, from: 8, to: 15 },
    ]);
  });

  it("keeps an unknown or unclosed token as text", () => {
    for (const text of ["{yyyy}", "{SEQ}", "{SEQ:}", "{SEQ:x}", "{YYYY", "a}b", "{}"]) {
      expect(readPattern(text)).toEqual([{ kind: "text", text }]);
    }
    expect(readPattern("{YY{MM}")).toEqual([{ kind: "text", text: "{YY" }, { kind: "month" }]);
  });
});

describe("onlySeq", () => {
  it("finds the number only when there is exactly one", () => {
    expect(onlySeq(readPattern("{YYYY}"))).toBeNull();
    expect(onlySeq(readPattern("{SEQ:12}"))).toMatchObject({ width: 12 });
    expect(onlySeq(readPattern("{SEQ:3}{SEQ:4}"))).toBeNull();
  });
});

it("clamps a width to 1-8", () => {
  expect([0, 1, 5, 8, 12].map(clampWidth)).toEqual([1, 1, 5, 8, 8]);
});

describe("spokenPattern", () => {
  const spoken = (pattern: string) => spokenPattern(readPattern(pattern))?.replaceAll("\u00a0", " ");

  it("names the tokens and the separators", () => {
    expect(spoken("{YYYY}-{SEQ:4}")).toBe("Le modèle contient : année, tiret, numéro sur 4 chiffres.");
    expect(spoken("Dos. {YY}/{MM} {AREA}{CLIENT}{SEQ:1}")).toBe(
      "Le modèle contient : Dos, point, espace, année sur deux chiffres, barre oblique, mois, espace, code du domaine, code client, numéro sur 1 chiffre.",
    );
  });

  it("says nothing of an empty pattern", () => {
    expect(spoken("")).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/test/firm";
import { changedPatch, display, fieldsToSave, isFirmField, normalize, patchOf, reformat, valuesOf } from "./fields";

const N = "\u00a0";

describe("normalize", () => {
  it.each([
    ["siren", " 732 829\u00a0320\u202f", "732829320"],
    ["siret", "732\t829 320 00074", "73282932000074"],
    ["vat_number", "fr44 732 829 320", "FR44732829320"],
    ["name", "  Cabinet\nMartin\r\n& Associés ", "Cabinet Martin & Associés"],
    ["city", "  Paris  ", "Paris"],
    ["bar", "   ", ""],
  ] as const)("%s %j → %j", (field, text, expected) => {
    expect(normalize(field, text)).toBe(expected);
  });
});

describe("display", () => {
  it("groups valid identifiers with no-break spaces", () => {
    expect(display("siren", "732829320")).toBe(`732${N}829${N}320`);
    expect(display("siret", "73282932000074")).toBe(`732${N}829${N}320${N}00074`);
    expect(display("vat_number", "FR44732829320")).toBe(`FR44${N}732${N}829${N}320`);
  });

  it("shows anything else as it is, and null as empty", () => {
    expect(display("siren", "12345")).toBe("12345");
    expect(display("vat_number", "DE123")).toBe("DE123");
    expect(display("name", "Cabinet")).toBe("Cabinet");
    expect(display("city", null)).toBe("");
  });

  it("re-formats a typed identifier, and leaves other text alone", () => {
    expect(reformat("siren", "732829320")).toBe(`732${N}829${N}320`);
    expect(reformat("city", " Paris ")).toBe(" Paris ");
  });
});

describe("patches", () => {
  const profile = { ...EMPTY_PROFILE, siren: "732829320", siret: "73282932000074", name: "Cabinet" };

  it("saves an identifier with every dirty identifier, another field alone", () => {
    const values = { ...valuesOf(profile), siren: "552 081 317", vat_number: "FR03 552 081 317", name: "Autre" };
    expect(fieldsToSave("siret", values, profile)).toEqual(["siren", "vat_number"]);
    expect(fieldsToSave("name", values, profile)).toEqual(["name"]);
    expect(fieldsToSave("city", values, profile)).toEqual([]);
  });

  it('sends normalized text, "" to clear', () => {
    const values = { ...valuesOf(profile), siren: "552 081 317", name: "" };
    expect(patchOf(["siren", "name"], values)).toEqual({ siren: "552081317", name: "" });
    expect(changedPatch(values, profile)).toEqual({ name: "", siren: "552081317" });
  });

  it("knows its fields", () => {
    expect(isFirmField("siret")).toBe(true);
    expect(isFirmField("country")).toBe(false);
  });
});

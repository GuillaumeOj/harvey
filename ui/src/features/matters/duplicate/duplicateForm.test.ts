import { describe, expect, it } from "vitest";
import { areaTag, matter } from "@/test/matters";
import { duplicateInput, duplicateTitle, duplicateValues } from "./duplicateForm";

describe("the copied title", () => {
  it("adds « (copie) », also to a title that has it", () => {
    expect(duplicateTitle("Divorce")).toEqual({ title: "Divorce (copie)", cut: false });
    expect(duplicateTitle("Divorce (copie)").title).toBe("Divorce (copie) (copie)");
  });

  it("keeps a title that just fits", () => {
    const fits = "a".repeat(192);
    expect(duplicateTitle(fits)).toEqual({ title: `${fits} (copie)`, cut: false });
  });

  it("cuts a longer one to 200 in all, the end kept", () => {
    const { title, cut } = duplicateTitle("a".repeat(193));
    expect(cut).toBe(true);
    expect(title).toBe(`${"a".repeat(191)}… (copie)`);
    expect(title).toHaveLength(200);
  });

  it("leaves no space before the ellipsis and no half of a surrogate pair", () => {
    expect(duplicateTitle(`${"a".repeat(190)} ${"b".repeat(20)}`).title).toBe(`${"a".repeat(190)}… (copie)`);
    expect(duplicateTitle(`${"a".repeat(190)}😀${"b".repeat(20)}`).title).toBe(`${"a".repeat(190)}… (copie)`);
  });
});

describe("the prefill", () => {
  it("takes the client and the area of the matter, and ticks the parties", () => {
    expect(duplicateValues(matter({ practice_area: areaTag("family") }))).toEqual({
      title: "Divorce Martin (copie)",
      client_id: { id: "k1", name: "Camille Martin", stage: "client", kind: "person" },
      practice_area_id: "family",
      reference: { mode: "automatic" },
      copy_parties: true,
    });
  });

  it("leaves out an archived client and a deactivated area", () => {
    const source = matter({ practice_area: { ...areaTag("old"), active: false } });
    source.client = { ...source.client, archived_at: "2026-01-01T00:00:00.000Z" };
    expect(duplicateValues(source)).toMatchObject({ client_id: null, practice_area_id: "" });
  });

  it("sends a trimmed title, no blank area and never the fee agreement", () => {
    const values = duplicateValues(matter());
    const client = values.client_id as NonNullable<typeof values.client_id>;
    expect(duplicateInput({ ...values, title: " Bail ", client_id: client, copy_parties: false })).toEqual({
      title: "Bail",
      client_id: "k1",
      copy_parties: false,
    });
  });
});

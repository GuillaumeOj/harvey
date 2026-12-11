import { describe, expect, it } from "vitest";
import { isIsoDate } from "./dates";
import { formatDate } from "./serialise";

describe("isIsoDate", () => {
  it("accepts calendar dates, leap days included", () => {
    for (const value of [
      "2027-03-12",
      "2028-02-29",
      "2000-02-29",
      "1999-12-31",
      "0050-06-01",
      "0000-02-29",
      "0004-02-29",
    ]) {
      expect(isIsoDate(value), value).toBe(true);
    }
  });

  it("refuses the wrong shape and dates that do not exist", () => {
    for (const value of [
      "",
      "12/03/2027",
      "2027-3-12",
      "2027-02-30",
      "2027-02-29",
      "1900-02-29",
      "0100-02-29",
      "2027-13-01",
      "2027-00-10",
      "2027-04-31",
      "2027-01-00",
    ]) {
      expect(isIsoDate(value), value).toBe(false);
    }
  });

  it("formatDate leaves an impossible date as it is", () => {
    expect(formatDate("2027-03-12")).toBe("12/03/2027");
    expect(formatDate("2027-02-30")).toBe("2027-02-30");
  });
});

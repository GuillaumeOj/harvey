import { describe, expect, it } from "vitest";
import { contactHref } from "./contactHref";

describe("contactHref", () => {
  it.each([
    ["06 12 34 56 78", "tel:0612345678"],
    ["+33 (0)6 12 34 56 78", "tel:+33612345678"],
    ["+33 6.12.34.56.78", "tel:+33612345678"],
    ["0033 (0)6 12 34 56 78", "tel:0033612345678"],
    ["(0)6 12 34 56 78", "tel:0612345678"],
    ["01 44 55 66 77 poste 12", "tel:0144556677"],
    ["01 44 55 66 77, 12", "tel:0144556677"],
    ["01 44 55 66 77 #12", "tel:0144556677"],
    ["Tél. : 01 44 55 66 77", "tel:0144556677"],
    ["06 12 34 56 78 / 01 44 55 66 77", "tel:0612345678"],
    ["06/12/34/56/78", "tel:0612345678"],
    ["+", null],
    ["poste", null],
  ])("dials « %s » as %s", (value, href) => {
    expect(contactHref({ kind: "phone", value })).toBe(href);
  });

  it.each([
    ["h.aubry@exemple.fr", "mailto:h.aubry@exemple.fr"],
    ["a b?c&d@exemple.fr", "mailto:a%20b%3Fc%26d@exemple.fr"],
    ["exemple.fr", null],
    ["@exemple.fr", null],
    ["h.aubry@cabinet-été.exemple.fr", "mailto:h.aubry@cabinet-été.exemple.fr"],
    // The server takes these: as a link they would add a recipient.
    ["h.aubry@exemple.fr?bcc=autre%40exemple.org", null],
    ["h.aubry@exemple.fr%2Cautre%40exemple.org", null],
  ])("writes to « %s » at %s", (value, href) => {
    expect(contactHref({ kind: "email", value })).toBe(href);
  });

  it("has no link for the other kinds, nor for an empty value", () => {
    expect(contactHref({ kind: "other", value: "@helene" })).toBeNull();
    expect(contactHref({ kind: "address", value: null })).toBeNull();
    expect(contactHref({ kind: "email", value: null })).toBeNull();
  });
});

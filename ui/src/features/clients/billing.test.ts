import { expect, it } from "vitest";
import { clientRecord } from "@/test/clients";
import { company, contactPoint, person } from "@/test/contacts";
import { fallbacksOf } from "./billing";

const address = (id: string, city: string, fields = {}) =>
  contactPoint(id, { kind: "address", value: null, city, country: "FR", ...fields });
const own = { line1: null, line2: null, postal_code: null, city: "Lyon", country: "FR" };
const client = clientRecord({ billing_address: own, billing_siren: "732829320", billing_vat_number: "FR1" });

it("behind the client's own values, says what the contact has", () => {
  expect(fallbacksOf(client, undefined)).toMatchObject({ address: undefined, siren: undefined, vatNumber: undefined });
  expect(fallbacksOf(client, person())).toMatchObject({ address: null, siren: null, vatNumber: null });
  const firm = company({ siren: "552081317", vat_number: "FR23552081317" });
  expect(fallbacksOf(client, firm)).toMatchObject({ siren: "552081317", vatNumber: "FR23552081317" });
});

it("takes the primary address, else the head office of a company, else the first one", () => {
  const cityOf = (contact: Parameters<typeof fallbacksOf>[1]) => fallbacksOf(client, contact).address?.city;
  const list = [address("a", "Brest"), address("b", "Nantes", { label: "Siège social" })];
  expect(cityOf(company({ contact_points: list }))).toBe("Nantes");
  expect(cityOf(person({ contact_points: list }))).toBe("Brest");
  const primary = [...list, address("c", "Rennes", { is_primary: true })];
  expect(cityOf(company({ contact_points: primary }))).toBe("Rennes");
});

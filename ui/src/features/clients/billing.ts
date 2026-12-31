/** The billing profile of a client: its own values, and those of its contact where it has none (spec #59 decision 28). */
import type { BillingAddress_Serialize, ClientPatch_Deserialize } from "@/bindings";
import { compactIdentifier, formatIdentifier } from "@/lib/identifiers";
import { billingAddressOf } from "../contacts/contactPoints";
import { FRANCE } from "../contacts/detail/points/countries";
import { addressLines } from "../contacts/detail/points/pointText";
import type { Client, Company, Person } from "../contacts/keys";

export type BillingAddress = BillingAddress_Serialize;

/** « 12 rue des Lilas, 44000 Nantes » */
export const addressText = ({ line1, line2, ...rest }: BillingAddress): string =>
  addressLines({ ...rest, address_line1: line1, address_line2: line2 }).join(", ");

/** SIREN and VAT number are required in France, where an unknown address is taken to be. */
const inFrance = (address: { country: string | null } | null | undefined) => (address?.country ?? FRANCE) === FRANCE;

/** Whether the numbers show: a consumer has none, unless some are stored that an invoice would carry (ux D10). */
export const showsNumbers = (professional: boolean, { billing_siren, billing_vat_number }: Client): boolean =>
  professional || billing_siren !== null || billing_vat_number !== null;

/** A professional client in France without its SIREN or its VAT number: the company has lost it since. */
export const isIncomplete = ({ stage, is_professional, billing }: Client): boolean =>
  stage === "client" &&
  is_professional &&
  inFrance(billing.address) &&
  (billing.siren === null || billing.vat_number === null);

/** What an empty field takes from the contact: `null` for nothing, `undefined` while the contact is not read. */
export interface Fallbacks {
  name: string;
  address: BillingAddress | null | undefined;
  siren: string | null | undefined;
  vatNumber: string | null | undefined;
}

/** A value the client has not of its own is resolved by the server; behind an own one, the contact is needed. */
export function fallbacksOf(client: Client, contact: Person | Company | undefined): Fallbacks {
  const { billing } = client;
  const company = contact && "siren" in contact ? contact : null;
  const behind = <T>(own: unknown, resolved: T, ofContact: () => T): T | undefined =>
    own === null ? resolved : contact && ofContact();
  return {
    name: client.contact.display_name,
    address: behind(client.billing_address, billing.address, () => {
      const point = billingAddressOf(contact?.contact_points ?? [], company !== null);
      if (!point) return null;
      const { address_line1, address_line2, postal_code, city, country } = point;
      return { line1: address_line1, line2: address_line2, postal_code, city, country };
    }),
    siren: behind(client.billing_siren, billing.siren, () => company?.siren ?? null),
    vatNumber: behind(client.billing_vat_number, billing.vat_number, () => company?.vat_number ?? null),
  };
}

// ---- The form -----------------------------------------------------------------------------------------------------

/** Named as the fields the server puts its errors on. */
export type BillingValues = {
  is_professional: "professional" | "consumer";
  billing_name: string;
  billing_address: { line1: string; line2: string; postal_code: string; city: string; country: string };
  billing_siren: string;
  billing_vat_number: string;
};

export function billingValues(client: Client): BillingValues {
  const { line1, line2, postal_code, city, country } = client.billing_address ?? {};
  return {
    is_professional: client.is_professional ? "professional" : "consumer",
    billing_name: client.billing_name ?? "",
    billing_address: {
      line1: line1 ?? "",
      line2: line2 ?? "",
      postal_code: postal_code ?? "",
      city: city ?? "",
      country: country ?? FRANCE,
    },
    billing_siren: formatIdentifier("siren", client.billing_siren ?? ""),
    billing_vat_number: formatIdentifier("vat_number", client.billing_vat_number ?? ""),
  };
}

/** Whether the profile of two versions of a record is the same: a change of anything else is no conflict here. */
export const sameProfile = (a: Client, b: Client): boolean =>
  JSON.stringify(billingValues(a)) === JSON.stringify(billingValues(b));

/** Whether the server will ask for both numbers. `client`: the record is a client, or is about to be. */
export function requiresNumbers(
  values: Pick<BillingValues, "is_professional" | "billing_address">,
  fallbacks: Fallbacks,
  client: boolean,
): boolean {
  const { country, ...lines } = values.billing_address;
  // A country alone is no address: the client follows its contact.
  const own = Object.values(lines).some((line) => line.trim() !== "");
  return client && values.is_professional === "professional" && inFrance(own ? { country } : fallbacks.address);
}

/** What is sent: `""` follows the contact. The numbers are left out while they do not show. */
export function billingPatch(values: BillingValues, numbers: boolean): ClientPatch_Deserialize {
  return {
    is_professional: values.is_professional === "professional",
    billing_name: values.billing_name.trim(),
    billing_address: values.billing_address,
    ...(numbers && {
      billing_siren: compactIdentifier("siren", values.billing_siren),
      billing_vat_number: compactIdentifier("vat_number", values.billing_vat_number),
    }),
  };
}

/** The words of a contact point: by kind, and how one reads. */
import type { ContactPointKind } from "@/bindings";
import { type MessageKey, t } from "@/i18n";
import type { ContactPoint } from "../../contactPoints";
import { countryName, FRANCE } from "./countries";

/** The groups, in their order (ux D4). */
export const KINDS = ["email", "phone", "address", "other"] as const satisfies readonly ContactPointKind[];

/** The name of one point of a kind, and of its group. */
export const KIND: Record<ContactPointKind, { one: MessageKey; group: MessageKey }> = {
  email: { one: "contacts.point.kind.email", group: "contacts.point.kind.email" },
  phone: { one: "contacts.point.kind.phone", group: "contacts.point.kind.phone" },
  address: { one: "contacts.point.kind.address", group: "contacts.point.group.address" },
  other: { one: "contacts.point.kind_other", group: "contacts.point.group_other" },
};

/** An address on up to 4 lines, without the country when it is France. */
export function addressLines(
  point: Pick<ContactPoint, "address_line1" | "address_line2" | "postal_code" | "city" | "country">,
): string[] {
  const { address_line1, address_line2, postal_code, city, country } = point;
  return [
    address_line1,
    address_line2,
    [postal_code, city].filter(Boolean).join(" "),
    country && country !== FRANCE && countryName(country),
  ].filter((line): line is string => Boolean(line));
}

export const valueText = (point: ContactPoint): string =>
  point.kind === "address" ? addressLines(point).join(", ") : (point.value ?? "");

export const primaryText = (kind: ContactPointKind): string =>
  t(kind === "address" ? "contacts.point.primary.address" : "contacts.point.primary");

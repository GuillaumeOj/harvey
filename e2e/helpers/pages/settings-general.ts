// Réglages › Général. The settings window is the current one (`settings-window.ts`).

import { label } from "./labels.ts";
import type { FirmProfile } from "./onboarding.ts";
import { fieldValue } from "./ui.ts";

/** The firm profile as the fields show it. The SIREN without the spaces that group its digits. */
export async function shownFirmProfile(): Promise<FirmProfile> {
  return {
    name: await fieldValue(label("firm.field.name")),
    addressLine1: await fieldValue(label("firm.field.address_line1")),
    postalCode: await fieldValue(label("firm.field.postal_code")),
    city: await fieldValue(label("firm.field.city")),
    siren: (await fieldValue(label("firm.field.siren"))).replace(/\s/gu, ""),
    bar: await fieldValue(label("firm.field.bar")),
  };
}

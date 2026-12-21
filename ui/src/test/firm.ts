import type { FirmProfile_Serialize as FirmProfile } from "@/bindings";

/** The profile of a fresh install: every optional field empty (migration 0003). */
export const EMPTY_PROFILE: FirmProfile = {
  id: "firm",
  name: null,
  address_line1: null,
  address_line2: null,
  postal_code: null,
  city: null,
  country: "FR",
  siren: null,
  siret: null,
  vat_number: null,
  bar: null,
  vat_regime: "cash",
  mediator: null,
  payment_terms: null,
  late_rate_bp: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

/** The filled profile of general-ux.md §6.2 (SIREN, SIRET and VAT number valid and consistent). */
export const FILLED_PROFILE: FirmProfile = {
  ...EMPTY_PROFILE,
  name: "Cabinet Martin & Associés",
  bar: "Paris",
  address_line1: "12 rue des Archives",
  postal_code: "75003",
  city: "Paris",
  siren: "732829320",
  siret: "73282932000074",
  vat_number: "FR44732829320",
  updated_at: "2026-12-01T10:00:00.000Z",
};

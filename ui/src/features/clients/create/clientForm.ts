/** The form of « Nouveau client » and « Nouveau prospect » (clients-ux.md §11): its values, its rules, what it sends. */
import { z } from "zod";
import type { ClientCreate_Deserialize, ClientStage } from "@/bindings";
import { appErrorOf } from "@/lib/errors";
import { todayLocalDate } from "@/lib/format";
import { compactIdentifier } from "@/lib/identifiers";
import { IpcError } from "@/lib/ipc";
import { type ContactPointInput, headOfficeOf } from "../../contacts/contactPoints";
import { type CompanyValues, companyInput, companySchema, EMPTY_COMPANY } from "../../contacts/create/NewCompanyModal";
import { EMPTY_PERSON, type PersonValues, personInput, personSchema } from "../../contacts/create/NewPersonModal";
import { onFormField } from "../../contacts/create/submit";
import { FRANCE } from "../../contacts/detail/points/countries";
import type { Company, ContactEntity, Person } from "../../contacts/keys";

/** A contact as the search or the page that opens the modal gives it. */
export type ContactChoice = { kind: ContactEntity; id: string; name: string };

/** « Non renseigné » in a list: a select cannot hold an empty value. */
export const NONE = "none";

const base = z.object({
  /** Where the contact comes from: searched, chosen, or created with the record. */
  mode: z.enum(["search", "chosen", "new_person", "new_company"]),
  /** Named as the field the server puts « no contact » on. */
  person_id: z.custom<ContactChoice | null>(),
  // Checked below, only when they are what is created.
  new_person: z.custom<PersonValues>(),
  new_company: z.custom<CompanyValues>(),
  source_id: z.string(),
  first_contact_date: z.string().nullable(),
  expected_area_id: z.string(),
  /** Empty until the user picks: it follows the contact. */
  is_professional: z.enum(["", "professional", "consumer"]),
  billing_siren: z.string(),
  billing_vat_number: z.string(),
});
export type ClientValues = z.infer<typeof base>;

export function initialValues(contact: ContactChoice | null): ClientValues {
  return {
    mode: contact ? "chosen" : "search",
    person_id: contact,
    new_person: EMPTY_PERSON,
    new_company: EMPTY_COMPANY,
    source_id: NONE,
    first_contact_date: todayLocalDate(),
    expected_area_id: NONE,
    is_professional: "",
    billing_siren: "",
    billing_vat_number: "",
  };
}

export type TypeValues = Pick<ClientValues, "mode" | "person_id" | "is_professional">;

/** The type shown while the user has picked none: a company is a professional, a person a consumer. */
export const defaultType = ({ mode, person_id }: Omit<TypeValues, "is_professional">) =>
  mode === "new_company" || person_id?.kind === "company" ? "professional" : "consumer";

export const isProfessional = (values: TypeValues): boolean =>
  (values.is_professional || defaultType(values)) === "professional";

/** What the chosen contact brings to the billing profile. */
export interface ContactBilling {
  siren: string | null;
  vatNumber: string | null;
  /** Its billing address is outside France: neither number is required. */
  foreign: boolean;
}

/** As the server resolves it: the primary address, else a company's head office, else the first one. */
export function contactBilling(record: Person | Company): ContactBilling {
  const isCompany = "siren" in record;
  const addresses = record.contact_points.filter((point) => point.kind === "address");
  const address =
    addresses.find((point) => point.is_primary) ?? (isCompany ? headOfficeOf(addresses) : undefined) ?? addresses[0];
  const country = address?.country ?? FRANCE;
  return {
    siren: isCompany ? record.siren : null,
    vatNumber: isCompany ? record.vat_number : null,
    foreign: country !== FRANCE,
  };
}

/**
 * The rules checked before anything is sent; the server has them all. `billing` is `undefined` while the chosen
 * contact is not read: the server then says what is missing.
 */
export function clientSchema(stage: ClientStage, billing: ContactBilling | undefined) {
  return base.superRefine((values, context) => {
    const issue = (path: PropertyKey[], message: string) => context.addIssue({ code: "custom", path, message });
    const { mode } = values;
    if (mode === "search") issue(["person_id"], "validation.client.contact_required");
    if (mode === "new_person" || mode === "new_company") {
      const contact =
        mode === "new_person" ? personSchema.safeParse(values.new_person) : companySchema.safeParse(values.new_company);
      for (const { path, message } of contact.error?.issues ?? []) issue([mode, ...path], message);
    }

    const known = mode === "chosen" ? billing : mode !== "search" && { siren: null, vatNumber: null, foreign: false };
    if (stage !== "client" || !isProfessional(values) || !known || known.foreign) return;
    const [siren, sirenPath] =
      mode === "new_company"
        ? [values.new_company.siren, ["new_company", "siren"]]
        : [values.billing_siren, ["billing_siren"]];
    if (!known.siren && siren.trim() === "") issue(sirenPath, "validation.client.professional_requires_siren");
    if (!known.vatNumber && values.billing_vat_number.trim() === "") {
      issue(["billing_vat_number"], "validation.client.professional_requires_vat");
    }
  });
}

function contactInput(values: ClientValues): Partial<ClientCreate_Deserialize> {
  // Parsed again for the trimmed texts.
  if (values.mode === "new_person") return { new_person: personInput(personSchema.parse(values.new_person)) };
  if (values.mode === "new_company") return { new_company: companyInput(companySchema.parse(values.new_company)) };
  const contact = values.person_id;
  if (!contact) return {};
  return contact.kind === "person" ? { person_id: contact.id } : { company_id: contact.id };
}

/** What `client_create` gets: the fields of the stage, the empty ones left out. */
export function clientInput(stage: ClientStage, values: ClientValues): ClientCreate_Deserialize {
  const input: ClientCreate_Deserialize = {
    stage,
    ...contactInput(values),
    ...(values.expected_area_id !== NONE && { expected_area_id: values.expected_area_id }),
  };
  if (stage === "prospect") {
    return {
      ...input,
      ...(values.source_id !== NONE && { source_id: values.source_id }),
      // Left out, it would be today: `""` says none.
      first_contact_date: values.first_contact_date ?? "",
    };
  }
  const professional = isProfessional(values);
  // The SIREN of a new company is on the company (decision 21).
  const siren = professional && values.mode !== "new_company" ? compactIdentifier("siren", values.billing_siren) : "";
  const vatNumber = professional ? compactIdentifier("vat_number", values.billing_vat_number) : "";
  return {
    ...input,
    is_professional: professional,
    ...(siren && { billing_siren: siren }),
    ...(vatNumber && { billing_vat_number: vatNumber }),
  };
}

/** Puts a server error on the field that shows what it is about. */
export function onClientField(error: unknown, input: ClientCreate_Deserialize): unknown {
  const appError = appErrorOf(error);
  if (appError?.kind !== "validation") return error;
  for (const name of ["new_person", "new_company"] as const) {
    if (!appError.field.startsWith(`${name}.`)) continue;
    const own = new IpcError({ ...appError, field: appError.field.slice(name.length + 1) });
    const points = (input[name]?.contact_points ?? []) as ContactPointInput[];
    const mapped = appErrorOf(onFormField(own, points));
    return mapped?.kind === "validation" ? new IpcError({ ...mapped, field: `${name}.${mapped.field}` }) : error;
  }
  if (appError.field === "billing_siren" && input.new_company) {
    return new IpcError({ ...appError, field: "new_company.siren" });
  }
  return error;
}

/** The form of the party dialog (matters-ux.md §8): its values, its rules, what it sends. */
import { z } from "zod";
import type { MatterPartyCreate_Deserialize, MatterPartyPatch_Deserialize, PartyKind } from "@/bindings";
import type { EditorDocument } from "@/components/editor/schema";
import type { ContactChoice } from "../../../contacts/ContactPicker";
import { type CompanyValues, companySchema, EMPTY_COMPANY } from "../../../contacts/create/NewCompanyModal";
import { EMPTY_PERSON, type PersonValues, personSchema } from "../../../contacts/create/NewPersonModal";
import { filled } from "../../../contacts/create/submit";
import type { ContactEntity } from "../../../contacts/keys";
import type { MatterParty } from "../../queries";

/** The longest free name, court, chamber and case number. */
export const PARTY_TEXT_MAX = 200;
export const REFERENCES_MAX = 500;

export const KIND_NOUN = {
  person: "contacts.affiliation.field.person",
  company: "contacts.affiliation.field.company",
  free: "matters.party.kind.free",
} as const;

const base = z.object({
  kind: z.enum(["person", "company", "free"]),
  // Each kind keeps its own owner until the dialog closes (D9); named as the fields the server errors are about.
  person_id: z.custom<ContactChoice | null>(),
  company_id: z.custom<ContactChoice | null>(),
  free_name: z.string(),
  /** Whether the person, or the company, is being created with the party. */
  creating_person: z.boolean(),
  creating_company: z.boolean(),
  // Checked below, only when they are what is created.
  new_person: z.custom<PersonValues>(),
  new_company: z.custom<CompanyValues>(),
  role_id: z.string(),
  court: z.string(),
  chamber: z.string(),
  case_number: z.string(),
  other_references: z.string(),
  notes: z.custom<EditorDocument | null>(),
});
export type PartyValues = z.infer<typeof base>;

/** The contact being created, `null` when the owner is searched, chosen or a free name. */
export const creatingOf = ({
  kind,
  creating_person,
  creating_company,
}: Pick<PartyValues, "kind" | "creating_person" | "creating_company">): ContactEntity | null =>
  (kind === "person" && creating_person) || (kind === "company" && creating_company) ? kind : null;

const TEXTS = ["court", "chamber", "case_number", "other_references"] as const;

export const partySchema = base.superRefine((values, context) => {
  const issue = (path: PropertyKey[], message: string) => context.addIssue({ code: "custom", path, message });
  const creating = creatingOf(values);
  if (creating) {
    const contact =
      creating === "person" ? personSchema.safeParse(values.new_person) : companySchema.safeParse(values.new_company);
    for (const { path, message } of contact.error?.issues ?? []) issue([`new_${creating}`, ...path], message);
  } else if (values.kind === "free") {
    if (values.free_name.trim() === "") issue(["free_name"], "form.required");
  } else if (values[`${values.kind}_id`] === null) {
    issue([`${values.kind}_id`], "form.required");
  }
  if (values.role_id === "") issue(["role_id"], "form.required");
  // Checked before anything is sent: a contact must not be created for a party that cannot be saved. Counted as the
  // server does, in characters of the trimmed text.
  for (const name of [...TEXTS, ...(values.kind === "free" ? (["free_name"] as const) : [])]) {
    const max = name === "other_references" ? REFERENCES_MAX : PARTY_TEXT_MAX;
    if ([...values[name].trim()].length > max) issue([name], "validation.party.too_long");
  }
});

const choiceOf = (party: MatterParty | null, kind: ContactEntity): ContactChoice | null => {
  const id = party?.[`${kind}_id`];
  return party && id ? { kind, id, name: party.display_name } : null;
};

export function valuesOf(party: MatterParty | null): PartyValues {
  const kind: PartyKind = party?.kind ?? "person";
  return {
    kind,
    person_id: choiceOf(party, "person"),
    company_id: choiceOf(party, "company"),
    free_name: party?.kind === "free" ? party.display_name : "",
    creating_person: false,
    creating_company: false,
    new_person: EMPTY_PERSON,
    new_company: EMPTY_COMPANY,
    role_id: party?.role.id ?? "",
    court: party?.court ?? "",
    chamber: party?.chamber ?? "",
    case_number: party?.case_number ?? "",
    other_references: party?.other_references ?? "",
    notes: (party?.notes as EditorDocument | null | undefined) ?? null,
  };
}

/** The one owner sent: that of the kind shown. `contact`: the person or company chosen or just created. */
export type SentOwner = { person_id: string } | { company_id: string } | { free_name: string };

export function ownerOf(values: PartyValues, contact: ContactChoice | null): SentOwner {
  if (values.kind === "free") return { free_name: values.free_name.trim() };
  // The schema requires it.
  const { id } = contact as ContactChoice;
  return values.kind === "person" ? { person_id: id } : { company_id: id };
}

/** What `matter_party_add` gets: the empty texts left out. */
const textsOf = (values: PartyValues) => Object.fromEntries(TEXTS.map((name) => [name, values[name].trim()]));

export function partyInput(values: PartyValues, owner: SentOwner): MatterPartyCreate_Deserialize {
  return {
    ...owner,
    role_id: values.role_id,
    ...filled(textsOf(values)),
    ...(values.notes && { notes: values.notes as MatterPartyCreate_Deserialize["notes"] }),
  };
}

/** What `matter_party_update` gets: `""` clears a text, an empty document the notes. */
export function partyPatch(values: PartyValues, owner: SentOwner, opened: MatterParty): MatterPartyPatch_Deserialize {
  return {
    ...owner,
    role_id: values.role_id,
    ...textsOf(values),
    // Left alone when untouched: not every stored document is written back as it was read.
    ...(JSON.stringify(values.notes) !== JSON.stringify(valuesOf(opened).notes) && {
      notes: (values.notes ?? []) as MatterPartyPatch_Deserialize["notes"],
    }),
  };
}

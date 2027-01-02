import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import type { Civility } from "@/bindings";
import { QuickCreateModal, SelectField, TextField, toast } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import type { DuplicateCheckDraft } from "../duplicates";
import { useCreateRecord } from "../writes";
import { filled, onFormField, primaryPoints } from "./submit";
import { useDuplicateAdvice } from "./useDuplicateAdvice";
import { useOpenRecord } from "./useOpenRecord";

export const personSchema = z.object({
  last_name: z.string().trim().min(1, "validation.person.last_name_required"),
  first_name: z.string().trim(),
  civility: z.string().trim(),
  profession: z.string().trim(),
  email: z.string().trim(),
  phone: z.string().trim(),
});
export type PersonValues = z.infer<typeof personSchema>;

const TITLE: MessageKey = "empty.personnes.action";

export const EMPTY_PERSON: PersonValues = {
  last_name: "",
  first_name: "",
  civility: "none",
  profession: "",
  email: "",
  phone: "",
};

/** The input of `person_create`, from the form. */
export function personInput({ last_name, civility, email, phone, ...others }: PersonValues) {
  return {
    ...filled(others),
    last_name,
    ...(civility !== "none" && { civility: civility as Civility }),
    contact_points: primaryPoints({ email, phone }),
  };
}

/** What the duplicate check compares. */
export const personDraft = ({
  last_name,
  first_name,
  email,
  phone,
}: Pick<PersonValues, "last_name" | "first_name" | "email" | "phone">): DuplicateCheckDraft => ({
  kind: "person",
  last_name,
  first_name,
  emails: [email],
  phones: [phone],
});

/**
 * The fields of a new person, the first one focused unless `autoFocus` is off; `prefix`: where they are in the form
 * (`new_person.`).
 */
export function PersonFields({ prefix = "", autoFocus = true }: { prefix?: string; autoFocus?: boolean }) {
  return (
    <>
      <TextField name={`${prefix}last_name`} label={t("contacts.field.name")} required autoFocus={autoFocus} />
      <TextField name={`${prefix}first_name`} label={t("contacts.field.first_name")} />
      <SelectField
        name={`${prefix}civility`}
        label={t("contacts.field.civility")}
        options={[
          // Takes a choice back, as on the record's page.
          { value: "none", label: t("contacts.empty_value") },
          { value: "madame", label: t("contacts.civility.madame") },
          { value: "monsieur", label: t("contacts.civility.monsieur") },
        ]}
      />
      <TextField name={`${prefix}profession`} label={t("contacts.field.profession")} />
      <TextField name={`${prefix}email`} type="email" label={t("contacts.point.kind.email")} />
      <TextField name={`${prefix}phone`} type="tel" label={t("contacts.point.kind.phone")} />
    </>
  );
}

export function NewPersonModal({ onClose }: { onClose: () => void }) {
  const form = useForm<PersonValues>({ resolver: zodResolver(personSchema), defaultValues: EMPTY_PERSON });
  const create = useCreateRecord("person");
  const openRecord = useOpenRecord();

  const submit = async (values: PersonValues) => {
    const input = personInput(values);
    const person = await create(input).catch((error) => {
      throw onFormField(error, input.contact_points);
    });
    toast.success(t("contacts.person.created"));
    return () => openRecord({ entity: "person", id: person.id });
  };

  const [last_name, first_name, email, phone] = useWatch({
    control: form.control,
    name: ["last_name", "first_name", "email", "phone"],
  });
  const { modalProps, panel } = useDuplicateAdvice<PersonValues>(
    personDraft({ last_name, first_name, email, phone }),
    submit,
  );

  return (
    <QuickCreateModal {...modalProps} open title={TITLE} form={form} onOpenChange={(open) => !open && onClose()}>
      <PersonFields />
      {panel}
    </QuickCreateModal>
  );
}

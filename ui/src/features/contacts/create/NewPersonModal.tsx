import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import type { Civility } from "@/bindings";
import { QuickCreateModal, SelectField, TextField, toast } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { useCreateRecord } from "../writes";
import { filled, onFormField, primaryPoints } from "./submit";
import { useDuplicateAdvice } from "./useDuplicateAdvice";
import { useOpenRecord } from "./useOpenRecord";

const schema = z.object({
  last_name: z.string().trim().min(1, "validation.person.last_name_required"),
  first_name: z.string().trim(),
  civility: z.string().trim(),
  profession: z.string().trim(),
  email: z.string().trim(),
  phone: z.string().trim(),
});
type Values = z.infer<typeof schema>;

const TITLE: MessageKey = "empty.personnes.action";

const EMPTY: Values = { last_name: "", first_name: "", civility: "none", profession: "", email: "", phone: "" };

export function NewPersonModal({ onClose }: { onClose: () => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const create = useCreateRecord("person");
  const openRecord = useOpenRecord();

  const submit = async ({ last_name, civility, email, phone, ...others }: Values) => {
    const points = primaryPoints({ email, phone });
    const person = await create({
      ...filled(others),
      last_name,
      ...(civility !== "none" && { civility: civility as Civility }),
      contact_points: points,
    }).catch((error) => {
      throw onFormField(error, points);
    });
    toast.success(t("contacts.person.created"));
    return () => openRecord({ entity: "person", id: person.id });
  };

  const [last_name, first_name, email, phone] = useWatch({
    control: form.control,
    name: ["last_name", "first_name", "email", "phone"],
  });
  const { modalProps, panel } = useDuplicateAdvice<Values>(
    { kind: "person", last_name, first_name, emails: [email], phones: [phone] },
    submit,
  );

  return (
    <QuickCreateModal {...modalProps} open title={TITLE} form={form} onOpenChange={(open) => !open && onClose()}>
      <TextField name="last_name" label={t("contacts.field.name")} required autoFocus />
      <TextField name="first_name" label={t("contacts.field.first_name")} />
      <SelectField
        name="civility"
        label={t("contacts.field.civility")}
        options={[
          // Takes a choice back, as on the record's page.
          { value: "none", label: t("contacts.empty_value") },
          { value: "madame", label: t("contacts.civility.madame") },
          { value: "monsieur", label: t("contacts.civility.monsieur") },
        ]}
      />
      <TextField name="profession" label={t("contacts.field.profession")} />
      <TextField name="email" type="email" label={t("contacts.point.kind.email")} />
      <TextField name="phone" type="tel" label={t("contacts.point.kind.phone")} />
      {panel}
    </QuickCreateModal>
  );
}

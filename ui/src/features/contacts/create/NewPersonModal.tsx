import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { Civility } from "@/bindings";
import { QuickCreateModal, SelectField, TextField, toast } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { useCreateRecord } from "../writes";
import { filled, focusPageHeading, onFormField, primaryPoints } from "./submit";

const schema = z.object({
  last_name: z.string().trim().min(1, "validation.person.last_name_required"),
  first_name: z.string(),
  civility: z.string(),
  profession: z.string(),
  email: z.string(),
  phone: z.string(),
});
type Values = z.infer<typeof schema>;

const TITLE: MessageKey = "empty.personnes.action";

const EMPTY: Values = { last_name: "", first_name: "", civility: "", profession: "", email: "", phone: "" };

export function NewPersonModal({ onClose }: { onClose: () => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const create = useCreateRecord("person");
  const navigate = useNavigate();

  const submit = async ({ last_name, civility, email, phone, ...others }: Values) => {
    const points = primaryPoints({ email, phone });
    const person = await create({
      ...filled(others),
      last_name: last_name.trim(),
      ...(civility !== "" && civility !== "none" && { civility: civility as Civility }),
      contact_points: points,
    }).catch((error) => {
      throw onFormField(error, points);
    });
    toast.success(t("contacts.person.created"));
    await navigate({ to: "/personnes/$id", params: { id: person.id } });
    return focusPageHeading;
  };

  return (
    <QuickCreateModal open title={TITLE} form={form} onSubmit={submit} onOpenChange={(open) => !open && onClose()}>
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
    </QuickCreateModal>
  );
}

import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { Civility } from "@/bindings";
import { QuickCreateModal, SelectField, TextField, toast } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { useCreateRecord } from "../writes";
import { filled, onFormField, primaryPoints } from "./submit";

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

const EMPTY: Values = { last_name: "", first_name: "", civility: "", profession: "", email: "", phone: "" };

export function NewPersonModal({ onClose }: { onClose: () => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const create = useCreateRecord("person");
  const navigate = useNavigate();

  const submit = async ({ last_name, civility, email, phone, ...others }: Values) => {
    const points = primaryPoints({ email, phone });
    const person = await create({
      ...filled(others),
      last_name,
      ...(civility !== "" && civility !== "none" && { civility: civility as Civility }),
      contact_points: points,
    }).catch((error) => {
      throw onFormField(error, points);
    });
    toast.success(t("contacts.person.created"));
    // Once the modal has closed: the page being left may ask first, and the shell focuses the new page's heading.
    return () => void navigate({ to: "/personnes/$id", params: { id: person.id } });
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

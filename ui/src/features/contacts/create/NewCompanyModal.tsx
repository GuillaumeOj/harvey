import { zodResolver } from "@hookform/resolvers/zod";
import { useController, useForm, useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { Combobox, Field, QuickCreateModal, TextField, toast } from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { type MessageKey, t } from "@/i18n";
import { compactIdentifier } from "@/lib/identifiers";
import { LEGAL_FORMS } from "../companyFields";
import { useCreateRecord } from "../writes";
import { filled, onFormField, primaryPoints } from "./submit";
import { useDuplicateAdvice } from "./useDuplicateAdvice";
import { useOpenRecord } from "./useOpenRecord";

const schema = z.object({
  name: z.string().trim().min(1, "validation.company.name_required"),
  legal_form: z.string().trim(),
  siren: z.string().trim(),
  email: z.string().trim(),
  phone: z.string().trim(),
});
type Values = z.infer<typeof schema>;

const TITLE: MessageKey = "empty.societes.action";

const EMPTY: Values = { name: "", legal_form: "", siren: "", email: "", phone: "" };

/** Free text, with the usual legal forms as propositions (decision 14). */
function LegalFormControl() {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "legal_form" });
  return (
    <Combobox
      {...useFieldControl()}
      mode="free"
      ref={field.ref}
      name={field.name}
      value={field.value}
      onValueChange={field.onChange}
      onBlur={field.onBlur}
      suggestions={LEGAL_FORMS}
    />
  );
}

export function NewCompanyModal({ onClose }: { onClose: () => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const create = useCreateRecord("company");
  const openRecord = useOpenRecord();

  const submit = async ({ name, siren, email, phone, ...others }: Values) => {
    const points = primaryPoints({ email, phone });
    const company = await create({
      ...filled({ ...others, siren: compactIdentifier("siren", siren) }),
      name,
      contact_points: points,
    }).catch((error) => {
      throw onFormField(error, points);
    });
    toast.success(t("contacts.company.created"));
    return () => openRecord({ entity: "company", id: company.id });
  };

  const [name, siren, email, phone] = useWatch({ control: form.control, name: ["name", "siren", "email", "phone"] });
  const { modalProps, panel } = useDuplicateAdvice<Values>(
    { kind: "company", name, siren, emails: [email], phones: [phone] },
    submit,
  );

  return (
    <QuickCreateModal {...modalProps} open title={TITLE} form={form} onOpenChange={(open) => !open && onClose()}>
      <TextField name="name" label={t("contacts.field.name")} required autoFocus />
      <Field name="legal_form" label={t("contacts.field.legal_form")}>
        <LegalFormControl />
      </Field>
      <TextField name="siren" label={t("firm.field.siren")} />
      <TextField name="email" type="email" label={t("contacts.point.kind.email")} />
      <TextField name="phone" type="tel" label={t("contacts.point.kind.phone")} />
      {panel}
    </QuickCreateModal>
  );
}

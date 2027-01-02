import { zodResolver } from "@hookform/resolvers/zod";
import { useController, useForm, useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { Combobox, Field, QuickCreateModal, TextField, toast } from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { type MessageKey, t } from "@/i18n";
import { compactIdentifier } from "@/lib/identifiers";
import { LEGAL_FORMS } from "../companyFields";
import type { DuplicateCheckDraft } from "../duplicates";
import { useCreateRecord } from "../writes";
import { filled, onFormField, primaryPoints } from "./submit";
import { useDuplicateAdvice } from "./useDuplicateAdvice";
import { useOpenRecord } from "./useOpenRecord";

export const companySchema = z.object({
  name: z.string().trim().min(1, "validation.company.name_required"),
  legal_form: z.string().trim(),
  siren: z.string().trim(),
  email: z.string().trim(),
  phone: z.string().trim(),
});
export type CompanyValues = z.infer<typeof companySchema>;

const TITLE: MessageKey = "empty.societes.action";

export const EMPTY_COMPANY: CompanyValues = { name: "", legal_form: "", siren: "", email: "", phone: "" };

/** Free text, with the usual legal forms as propositions (decision 14). */
function LegalFormControl({ name }: { name: string }) {
  const { control } = useFormContext();
  const { field } = useController({ control, name });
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

/** The input of `company_create`, from the form. */
export function companyInput({ name, siren, email, phone, ...others }: CompanyValues) {
  return {
    ...filled({ ...others, siren: compactIdentifier("siren", siren) }),
    name,
    contact_points: primaryPoints({ email, phone }),
  };
}

/** What the duplicate check compares. */
export const companyDraft = ({
  name,
  siren,
  email,
  phone,
}: Pick<CompanyValues, "name" | "siren" | "email" | "phone">): DuplicateCheckDraft => ({
  kind: "company",
  name,
  siren,
  emails: [email],
  phones: [phone],
});

/**
 * The fields of a new company, the first one focused unless `autoFocus` is off; `prefix`: where they are in the form
 * (`new_company.`).
 */
export function CompanyFields({
  prefix = "",
  sirenRequired = false,
  autoFocus = true,
}: {
  prefix?: string;
  sirenRequired?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <>
      <TextField name={`${prefix}name`} label={t("contacts.field.name")} required autoFocus={autoFocus} />
      <Field name={`${prefix}legal_form`} label={t("contacts.field.legal_form")}>
        <LegalFormControl name={`${prefix}legal_form`} />
      </Field>
      <TextField name={`${prefix}siren`} label={t("firm.field.siren")} required={sirenRequired} />
      <TextField name={`${prefix}email`} type="email" label={t("contacts.point.kind.email")} />
      <TextField name={`${prefix}phone`} type="tel" label={t("contacts.point.kind.phone")} />
    </>
  );
}

export function NewCompanyModal({ onClose }: { onClose: () => void }) {
  const form = useForm<CompanyValues>({ resolver: zodResolver(companySchema), defaultValues: EMPTY_COMPANY });
  const create = useCreateRecord("company");
  const openRecord = useOpenRecord();

  const submit = async (values: CompanyValues) => {
    const input = companyInput(values);
    const company = await create(input).catch((error) => {
      throw onFormField(error, input.contact_points);
    });
    toast.success(t("contacts.company.created"));
    return () => openRecord({ entity: "company", id: company.id });
  };

  const [name, siren, email, phone] = useWatch({ control: form.control, name: ["name", "siren", "email", "phone"] });
  const { modalProps, panel } = useDuplicateAdvice<CompanyValues>(companyDraft({ name, siren, email, phone }), submit);

  return (
    <QuickCreateModal {...modalProps} open title={TITLE} form={form} onOpenChange={(open) => !open && onClose()}>
      <CompanyFields />
      {panel}
    </QuickCreateModal>
  );
}

/** « Modifier la référence… » (matters-ux.md §9): the reference alone, sent once against the version it rests on. */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useController, useForm, useFormContext } from "react-hook-form";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Field, QuickCreateModal, ShownError, useAnnounce } from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { fieldsIdle } from "../../contacts/autosave/fieldAutosave";
import { isStale } from "../../contacts/errors";
import { detailKey, type Matter, scopeId } from "../../contacts/keys";
import { inRecordScope } from "../../contacts/writes";
import { matterRef, useMatterWrites } from "../writes";

const MAX_LENGTH = 200;
const TITLE = "matters.reference.edit_label";
const schema = z.object({ reference: z.string().trim().min(1, "validation.matter.reference_required") });
type Values = z.infer<typeof schema>;

function ReferenceInput() {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "reference" });
  return (
    <Input
      {...useFieldControl()}
      {...field}
      autoFocus
      autoComplete="off"
      spellCheck={false}
      maxLength={MAX_LENGTH}
      className="mono selection:bg-marque-primaire-teinte-appuye selection:text-foreground"
      // Selected: the usual change is to type another one.
      onFocus={(event) => event.target.select()}
    />
  );
}

interface ReferenceDialogProps {
  matter: Matter;
  /** Where the focus goes back. */
  opener: HTMLElement | null;
  onClose: () => void;
}

export function ReferenceDialog({ matter, opener, onClose }: ReferenceDialogProps) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const { update } = useMatterWrites(matter.id);
  /** The record whose version is sent: a save must not overwrite a reference changed since. */
  const [base, setBase] = useState(matter);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reference: matter.reference } });
  const { isDirty } = form.formState;

  // Another version that leaves the reference alone, or finds the field untouched, is no conflict.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new version only.
  useEffect(() => {
    if (matter === base || (isDirty && matter.reference !== base.reference)) return;
    if (!isDirty) form.reset({ reference: matter.reference });
    setBase(matter);
  }, [matter]);

  const submit = async ({ reference }: Values) => {
    if (reference === base.reference) return;
    // A field just changed may still be saving: its save is no change made elsewhere.
    const ref = matterRef(matter.id);
    await fieldsIdle(scopeId(ref));
    await inRecordScope(client, ref, async () => {});
    const stored = client.getQueryData<Matter>(detailKey(ref));
    const version = stored?.reference === base.reference ? stored.updated_at : base.updated_at;
    const saved = await update({ reference }, version).catch((error) => {
      // The record has been read again: the next « Enregistrer » rests on it, and keeps what was typed.
      const reread = isStale(error) && client.getQueryData<Matter>(detailKey(ref));
      if (reread) setBase(reread);
      const refused = appErrorOf(error);
      if (refused?.kind !== "conflict" || refused.key !== "matter.reference_taken") throw error;
      form.setError("reference", { type: "server", message: "conflict.matter.reference_taken" });
      setTimeout(() => form.setFocus("reference"), 0);
      throw new ShownError();
    });
    if (saved !== null) announce(t("matters.reference.saved"));
  };

  return (
    <QuickCreateModal
      open
      title={TITLE}
      form={form}
      onSubmit={submit}
      onOpenChange={(open) => !open && onClose()}
      submitVerb={{ label: "contacts.point.save", busy: "firm.saving" }}
      {...(opener && { opener })}
    >
      <Field name="reference" label={t("matters.column.reference")} help={t("matters.reference.unique_hint")} required>
        <ReferenceInput />
      </Field>
    </QuickCreateModal>
  );
}

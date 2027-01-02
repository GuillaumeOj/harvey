/** « Nouveau dossier » (spec #73 decisions 10 to 14, matters-ux.md §2). */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { DateField, QuickCreateModal, RefValuePicker, ShownError, TextField, toast } from "@/components/ui-kit";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { useRefList } from "@/lib/reference/useRefList";
import { isReferenceTaken, TITLE_MAX_LENGTH } from "../matterFields";
import { explainCreateMissing, useCreateMatter } from "../writes";
import { ClientField } from "./ClientField";
import {
  type ClientChoice,
  defaultStatus,
  initialValues,
  type MatterValues,
  matterInput,
  matterSchema,
} from "./matterForm";
import { ReferenceBlock } from "./ReferenceBlock";
import { otherReference } from "./reference";
import { useReference } from "./useReference";

const MODAL_TITLE = "empty.dossiers.action";

export interface NewMatterModalProps {
  /** Already chosen when the modal opens (the client page). */
  client?: ClientChoice | undefined;
  onClose: () => void;
}

export function NewMatterModal({ client: initialClient, onClose }: NewMatterModalProps) {
  const create = useCreateMatter();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const statuses = useRefList("matter_status");
  const areas = useRefList("practice_area");
  const form = useForm<MatterValues>({
    resolver: zodResolver(matterSchema),
    defaultValues: initialValues(initialClient ?? null),
  });
  const [client, areaId, statusId, draft] = useWatch({
    control: form.control,
    name: ["client_id", "practice_area_id", "status_id", "reference"],
  });

  // The status the server would take: a default, not an edit, so the form stays pristine.
  const startStatus = defaultStatus(statuses.data ?? [])?.id;
  useEffect(() => {
    if (statusId === "" && startStatus !== undefined) form.resetField("status_id", { defaultValue: startStatus });
  }, [statusId, startStatus, form]);

  const [searchText, setSearchText] = useState("");
  // Once chosen, the search is gone with the focus.
  const chosenId = client?.id;
  /** What was chosen at the last render: the client the modal opens with moves no focus. */
  const previousId = useRef(chosenId);
  useEffect(() => {
    if (chosenId !== undefined && chosenId !== previousId.current) form.setFocus("title");
    previousId.current = chosenId;
  }, [chosenId, form]);

  // ---- Reference ------------------------------------------------------------------------------------------------

  const reference = useReference({
    client,
    areaId,
    draft,
    focus: (name) => form.setFocus(name),
  });

  // ---- Submit ---------------------------------------------------------------------------------------------------

  const submit = async (values: MatterValues) => {
    const chosen = values.client_id as ClientChoice;
    const input = matterInput({ ...values, client_id: chosen });
    // What the block shows now: the preview is read again by the creation's own events.
    const shown = reference.state.automatic;
    const created = await create(input).catch(async (error) => {
      if (reference.refuse(error, chosen.id, values.practice_area_id || null)) throw new ShownError();
      if (isReferenceTaken(error)) {
        form.setError("reference", { type: "server", message: "conflict.matter.reference_taken" });
        // Once the fields are unlocked.
        setTimeout(() => form.setFocus("reference"), 0);
        throw new ShownError();
      }
      const explained = await explainCreateMissing(queryClient, input, error);
      const missing = appErrorOf(explained);
      // A value deleted from its list is not one to keep chosen.
      if (missing?.kind === "validation" && missing.key === "reference_missing") {
        // Not `""` for the status: starting it again on a default would take the error away with it.
        if (missing.field === "practice_area_id") form.setValue("practice_area_id", "");
        else {
          const others = (statuses.data ?? []).filter((value) => value.id !== input.status_id);
          form.setValue("status_id", defaultStatus(others)?.id ?? "");
        }
      }
      throw explained;
    });
    const other = otherReference(values.reference, shown, created.reference);
    toast.success(other === null ? t("matters.created") : t("matters.created.other_reference", { reference: other }));
    // Once the modal has closed: the page being left may ask first, and the shell focuses the new page's heading.
    return () => void navigate({ to: "/dossiers/$id", params: { id: created.id } });
  };

  return (
    <QuickCreateModal
      open
      title={MODAL_TITLE}
      form={form}
      onSubmit={submit}
      onOpenChange={(open) => !open && onClose()}
    >
      <ClientField client={client} text={searchText} onTextChange={setSearchText} />
      <TextField
        name="title"
        label={t("matters.column.title")}
        required
        maxLength={TITLE_MAX_LENGTH}
        autoFocus={initialClient !== undefined}
      />
      {/* Stacked in a narrow window or in large text. */}
      <div className="@container">
        <div className="grid grid-cols-2 items-start gap-3 @max-[24rem]:grid-cols-1">
          <RefValuePicker
            name="practice_area_id"
            label={t("clients.column.area")}
            values={areas.data ?? []}
            clearable
            dot={false}
          />
          <RefValuePicker name="status_id" label={t("clients.field.status")} required values={statuses.data ?? []} />
        </div>
      </div>
      <DateField name="opened_date" label={t("matters.field.opened")} required />
      <ReferenceBlock
        state={reference.state}
        onRetry={reference.retry}
        onOpenClient={(id) => void navigate({ to: "/clients/$id", params: { id } })}
      />
    </QuickCreateModal>
  );
}

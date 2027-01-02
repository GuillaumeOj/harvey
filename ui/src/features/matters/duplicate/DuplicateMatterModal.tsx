/** « Dupliquer le dossier » (spec #75 decisions 11 to 17, duplicate-ux.md). */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import {
  BannerError,
  CheckboxField,
  FormBanner,
  NoteLine,
  QuickCreateModal,
  RefValuePicker,
  ShownError,
  TextField,
  toast,
  useQuickCreateClose,
} from "@/components/ui-kit";
import { t, tn } from "@/i18n";
import { INLINE_LINK } from "@/lib/controlClasses";
import { commands, unwrap } from "@/lib/ipc";
import { refValueKeys, useRefList } from "@/lib/reference/useRefList";
import { isNotFound } from "../../contacts/errors";
import type { Matter } from "../../contacts/keys";
import { ClientField } from "../create/ClientField";
import type { ClientChoice } from "../create/matterForm";
import { ReferenceBlock } from "../create/ReferenceBlock";
import { otherReference } from "../create/reference";
import { useReference } from "../create/useReference";
import { TITLE_MAX_LENGTH } from "../matterFields";
import { useMatterParties } from "../queries";
import { useDuplicateMatter } from "../writes";
import {
  type DuplicateValues,
  duplicateInput,
  duplicateSchema,
  duplicateTitle,
  duplicateValues,
} from "./duplicateForm";

const MODAL_TITLE = "matters.action.duplicate";

/** Why the client of the source is not prefilled, with the way to its page. */
function ArchivedClientNote({ id, name, onOpen }: { id: string; name: string; onOpen: () => void }) {
  const requestClose = useQuickCreateClose();
  return (
    <NoteLine
      id={id}
      action={
        <button type="button" className={INLINE_LINK} onClick={() => requestClose(onOpen)}>
          {t("matters.reference.open_client")}
        </button>
      }
    >
      {t("matters.duplicate.client_archived", { name })}
    </NoteLine>
  );
}

export function DuplicateMatterModal({ matter, onClose }: { matter: Matter; onClose: () => void }) {
  const duplicate = useDuplicateMatter(matter.id);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const areas = useRefList("practice_area");
  const parties = useMatterParties(matter.id);
  // The matter as it was when the modal opened.
  const [initial] = useState(() => ({ values: duplicateValues(matter), cut: duplicateTitle(matter.title).cut }));
  const form = useForm<DuplicateValues>({ resolver: zodResolver(duplicateSchema), defaultValues: initial.values });
  const [title, client, areaId, draft, copyParties] = useWatch({
    control: form.control,
    name: ["title", "client_id", "practice_area_id", "reference", "copy_parties"],
  });
  const reference = useReference({ client, areaId, draft, focus: (name) => form.setFocus(name) });

  const [searchText, setSearchText] = useState("");
  // The search takes the focus once it replaces a client, not as the modal opens: « Intitulé » has it then.
  const [hadClient, setHadClient] = useState(client !== null);
  if (client !== null && !hadClient) setHadClient(true);
  // Once chosen, the search is gone with the focus.
  const chosenId = client?.id;
  const previousId = useRef(chosenId);
  useEffect(() => {
    if (chosenId !== undefined && chosenId !== previousId.current) form.setFocus("practice_area_id");
    previousId.current = chosenId;
  }, [chosenId, form]);

  const openClient = (id: string) => void navigate({ to: "/clients/$id", params: { id } });

  // ---- What the source does not give -------------------------------------------------------------------------------

  const ids = useId();
  const introId = `${ids}-intro`;
  const archivedId = `${ids}-archived`;
  const clientNoteId = `${ids}-client`;
  const areaNoteId = `${ids}-area`;
  const partiesNoteId = `${ids}-parties`;
  const sourceArchived = matter.archived_at !== null;
  const clientNote = matter.client.archived_at !== null && client === null;
  const area = matter.practice_area;
  const areaNote = area !== null && !area.active && areaId === "" ? area.label : null;
  const describedBy = [introId, sourceArchived && archivedId, clientNote && clientNoteId, areaNote && areaNoteId]
    .filter(Boolean)
    .join(" ");
  const otherClient = copyParties && client !== null && client.id !== matter.client.id;
  const count = parties.data?.length;

  // ---- Submit ------------------------------------------------------------------------------------------------------

  /** A field whose record is gone takes the error; the focus goes there once the fields are unlocked. */
  const gone = (name: "client_id" | "practice_area_id") => {
    form.setError(name, { type: "server", message: "error.not_found" });
    setTimeout(() => form.setFocus(name), 0);
    return new ShownError();
  };

  /** `not_found` does not say what is gone: the source, the client, or the practice area. */
  const explainMissing = async (client: string, area: string | undefined, error: unknown): Promise<unknown> => {
    const missing = (read: Promise<unknown>) =>
      read.then(
        () => false,
        (failed) => {
          if (isNotFound(failed)) return true;
          throw failed;
        },
      );
    if (await missing(unwrap(commands.matterGet(matter.id)))) return new BannerError(t("matters.gone.text"));
    if (await missing(unwrap(commands.clientGet(client)))) return gone("client_id");
    if (area) {
      const values = await unwrap(commands.mainRefList("practice_area"));
      if (!values.some((value) => value.id === area)) {
        void queryClient.invalidateQueries({ queryKey: refValueKeys.all });
        form.setValue("practice_area_id", "");
        return gone("practice_area_id");
      }
    }
    return error;
  };

  const submit = async (values: DuplicateValues) => {
    const chosen = values.client_id as ClientChoice;
    const input = duplicateInput({ ...values, client_id: chosen });
    // What the block shows now: the preview is read again by the creation's own events.
    const shown = reference.state.automatic;
    const created = await duplicate(input).catch(async (error) => {
      if (reference.refuse(error, chosen.id, values.practice_area_id || null)) throw new ShownError();
      if (!isNotFound(error)) throw error;
      throw await explainMissing(chosen.id, values.practice_area_id || undefined, error);
    });
    const other = otherReference(values.reference, shown, created.reference);
    toast.success(
      other === null
        ? t("matters.duplicated")
        : // A narrow toast must not wrap inside the reference: a word joiner on each side of its hyphens.
          t("matters.duplicated.other_reference", { reference: other.replaceAll("-", "\u2060-\u2060") }),
    );
    // Once the modal has closed: the shell focuses the new page's heading.
    return () => {
      // The page scrolls in `main`, which the next matter would keep.
      const main = document.querySelector("main");
      if (main) main.scrollTop = 0;
      void navigate({ to: "/dossiers/$id", params: { id: created.id } });
    };
  };

  return (
    <QuickCreateModal
      open
      title={MODAL_TITLE}
      form={form}
      onSubmit={submit}
      onOpenChange={(open) => !open && onClose()}
      submitVerb={{ label: "matters.duplicate.submit", busy: "matters.duplicate.submitting" }}
      describedBy={describedBy}
    >
      <p id={introId} className="corps text-muted-foreground">
        {t("matters.duplicate.intro")}
      </p>
      {sourceArchived && <FormBanner tone="info" id={archivedId} message={t("matters.duplicate.source_archived")} />}
      {/* The first control: the dialog focuses it and selects its text. */}
      <TextField
        name="title"
        label={t("matters.column.title")}
        required
        maxLength={TITLE_MAX_LENGTH}
        {...(initial.cut && title === initial.values.title && { help: t("matters.duplicate.title_cut") })}
      />
      <ClientField
        client={client}
        text={searchText}
        onTextChange={setSearchText}
        autoFocus={hadClient}
        notes={
          clientNote
            ? {
                ids: [clientNoteId],
                content: (
                  <ArchivedClientNote
                    id={clientNoteId}
                    name={matter.client.display_name}
                    onOpen={() => openClient(matter.client.id)}
                  />
                ),
              }
            : undefined
        }
      />
      <RefValuePicker
        name="practice_area_id"
        label={t("clients.column.area")}
        values={areas.data ?? []}
        clearable
        dot={false}
        notes={
          areaNote === null
            ? undefined
            : {
                ids: [areaNoteId],
                content: (
                  <NoteLine id={areaNoteId}>{t("matters.duplicate.area_inactive", { area: areaNote })}</NoteLine>
                ),
              }
        }
      />
      <ReferenceBlock state={reference.state} editable={false} onRetry={reference.retry} onOpenClient={openClient} />
      {count === 0 ? (
        <p className="corps text-muted-foreground">{t("matters.party.empty")}</p>
      ) : (
        <CheckboxField
          name="copy_parties"
          label={
            count === undefined
              ? t("matters.duplicate.copy_parties_unknown")
              : tn("matters.duplicate.copy_parties", count)
          }
          detail={t("matters.duplicate.parties_detail")}
          notes={
            otherClient
              ? {
                  ids: [partiesNoteId],
                  content: <NoteLine id={partiesNoteId}>{t("matters.duplicate.other_client")}</NoteLine>,
                }
              : undefined
          }
        />
      )}
    </QuickCreateModal>
  );
}

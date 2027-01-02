/** « Nouveau client » and « Nouveau prospect » (clients-ux.md §11): the contact, then the record, in one call. */
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Resolver, useForm, useWatch } from "react-hook-form";
import type { ClientLink_Serialize, ClientStage } from "@/bindings";
import { FormBanner, QuickCreateModal, ShownError, toast } from "@/components/ui-kit";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { ChosenContact, ContactSearch, NewContactHeading } from "../../contacts/ContactPicker";
import { CompanyFields, companyDraft } from "../../contacts/create/NewCompanyModal";
import { PersonFields, personDraft } from "../../contacts/create/NewPersonModal";
import { useDuplicateAdvice } from "../../contacts/create/useDuplicateAdvice";
import { isNotFound } from "../../contacts/errors";
import type { ContactEntity } from "../../contacts/keys";
import { useRecord } from "../../contacts/queries";
import { KIND } from "../kind";
import { useCreateClient } from "../writes";
import {
  type ClientValues,
  type ContactBilling,
  type ContactChoice,
  clientInput,
  clientSchema,
  contactBilling,
  initialValues,
  isProfessional,
  onClientField,
} from "./clientForm";
import { ClientFields, ProspectFields } from "./RecordFields";

const STAGES = {
  client: { title: "empty.clients.action", firstField: "expected_area_id" },
  prospect: { title: "empty.prospects.action", firstField: "source_id" },
} as const;

/** « Cette société a déjà une fiche prospect. » and the way to it (§11.3). */
function ExistingRecord({
  id,
  kind,
  record,
  onOpen,
}: {
  id: string;
  kind: ContactEntity;
  record: ClientLink_Serialize;
  onOpen: () => void;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  // The fields it replaces may have held the focus.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) linkRef.current?.focus();
  }, []);
  const exists = t(`clients.create.exists.${kind}.${record.stage}`);
  return (
    <FormBanner
      tone="warning"
      id={id}
      message={record.archived_at === null ? exists : `${exists} ${t("clients.create.exists.archived")}`}
    >
      <Link
        ref={linkRef}
        to="/clients/$id"
        params={{ id: record.id }}
        onClick={onOpen}
        className={cn("corps rounded-(--rayon-petit) text-marque-primaire underline", FOCUS_RING)}
      >
        {t("clients.open_record")}
      </Link>
    </FormBanner>
  );
}

export interface NewClientModalProps {
  stage: ClientStage;
  /** Already chosen when the modal opens. */
  contact?: ContactChoice | undefined;
  onClose: () => void;
}

export function NewClientModal({ stage, contact, onClose }: NewClientModalProps) {
  const { title, firstField } = STAGES[stage];
  const create = useCreateClient();
  const navigate = useNavigate();
  const noticeId = useId();
  const sources = useRefList("prospect_source");
  const areas = useRefList("practice_area");

  // The rules depend on the contact, read once it is chosen.
  const billingRef = useRef<ContactBilling | undefined>(undefined);
  const resolver: Resolver<ClientValues> = (...args) => zodResolver(clientSchema(stage, billingRef.current))(...args);
  const form = useForm<ClientValues>({ resolver, defaultValues: initialValues(contact ?? null) });
  const [mode, chosen, is_professional, newPerson, newCompany] = useWatch({
    control: form.control,
    name: ["mode", "person_id", "is_professional", "new_person", "new_company"],
  });
  const type = { mode, person_id: chosen, is_professional };

  const read = useRecord(chosen?.kind ?? "person", chosen?.id ?? "", { enabled: chosen !== null });
  const record = chosen ? read.data : undefined;
  const existing = record?.client ?? null;
  const billing = record && contactBilling(record);
  billingRef.current = billing;

  // ---- Contact --------------------------------------------------------------------------------------------------

  const [searchText, setSearchText] = useState("");
  /** What was last put in « Nom » of each kind: replaced by a new search text, unless the user changed it. */
  const prefilled = useRef({ person: "", company: "" });

  /** Whom the billing values were typed for: a search in between changes nothing. */
  const billingOwner = useRef(contact?.id);
  const show = (next: ClientValues["mode"], choice: ContactChoice | null) => {
    form.clearErrors();
    if (next !== "search") {
      const owner = choice?.id ?? next;
      if (billingOwner.current !== undefined && billingOwner.current !== owner) {
        for (const name of ["is_professional", "billing_siren", "billing_vat_number"] as const) {
          form.setValue(name, "");
        }
      }
      billingOwner.current = owner;
    }
    form.setValue("person_id", choice, { shouldDirty: true });
    form.setValue("mode", next, { shouldDirty: true });
  };
  const startNew = (kind: ContactEntity) => {
    const name = kind === "person" ? "new_person.last_name" : "new_company.name";
    const text = searchText.trim();
    const current = form.getValues(name);
    if (current === "" || current === prefilled.current[kind]) {
      form.setValue(name, text, { shouldDirty: true });
      prefilled.current[kind] = text;
    }
    show(kind === "person" ? "new_person" : "new_company", null);
  };

  // The search and the fields of a new contact take the focus themselves.
  useEffect(() => {
    if (mode === "chosen") form.setFocus(firstField);
  }, [mode, form, firstField]);

  // ---- Submit ---------------------------------------------------------------------------------------------------

  /** The error to show for a refused creation. */
  const explain = async (error: unknown, input: ReturnType<typeof clientInput>) => {
    const failure = appErrorOf(error);
    if (failure?.kind === "conflict" && failure.key === "client.already_exists" && chosen) {
      // Created elsewhere meanwhile: the contact read again brings the notice.
      const { data } = await read.refetch();
      return data?.client ? new ShownError() : error;
    }
    if (isNotFound(error)) {
      // The error does not say what is gone: a value deleted from its list, else the contact.
      for (const [field, list] of [["source_id", sources] as const, ["expected_area_id", areas] as const]) {
        if (input[field] === undefined) continue;
        const { data } = await list.refetch();
        if (data?.some((value) => value.id === input[field])) continue;
        form.setValue(field, "");
        return new IpcError({ kind: "validation", field, key: "reference_missing" });
      }
    }
    return onClientField(error, input);
  };

  const submit = async (values: ClientValues) => {
    const input = clientInput(stage, values);
    const created = await create(input).catch(async (error) => {
      throw await explain(error, input);
    });
    toast.success(t(`clients.created.${stage}`));
    // Once the modal has closed: the page being left may ask first, and the shell focuses the new page's heading.
    return () => void navigate({ to: "/clients/$id", params: { id: created.id } });
  };

  const isNew = mode === "new_person" || mode === "new_company";
  const draft =
    mode === "new_person" ? personDraft(newPerson) : mode === "new_company" ? companyDraft(newCompany) : null;
  const { modalProps, panel, creating } = useDuplicateAdvice<ClientValues>(draft, submit, {
    onUse: ({ kind, id, display_name }) => show("chosen", { kind, id, name: display_name }),
  });
  /** What is being created stays on screen: no way to another contact meanwhile. */
  const backToSearch = () => !creating && show("search", null);

  return (
    <QuickCreateModal
      {...modalProps}
      open
      title={title}
      form={form}
      onOpenChange={(open) => !open && onClose()}
      // No room for it beside « Créer quand même ».
      submitHint={modalProps.submitLabel === undefined}
      submitDisabled={existing !== null}
      submitDescribedBy={existing ? noticeId : undefined}
    >
      {mode === "search" && (
        <ContactSearch
          name="person_id"
          label={t("clients.create.contact")}
          placeholder={t("clients.create.contact_placeholder")}
          noMatch={t("clients.create.no_contact")}
          text={searchText}
          onTextChange={setSearchText}
          onChoose={(choice) => show("chosen", choice)}
          onCreate={startNew}
        />
      )}
      {chosen && (
        <ChosenContact
          label={t("clients.create.contact")}
          kind={chosen.kind}
          name={chosen.name}
          detail={t(KIND[chosen.kind].label)}
          archived={record?.archived_at != null}
          onChange={backToSearch}
        />
      )}
      {isNew && (
        <>
          <NewContactHeading searchLabel={t("clients.create.search_instead")} onSearch={backToSearch}>
            {t(mode === "new_person" ? "empty.personnes.action" : "empty.societes.action")}
          </NewContactHeading>
          {mode === "new_person" ? (
            <PersonFields prefix="new_person." />
          ) : (
            <CompanyFields prefix="new_company." sirenRequired={stage === "client" && isProfessional(type)} />
          )}
          {panel}
          <hr className="border-surface-separateur" />
        </>
      )}
      {existing && chosen ? (
        <ExistingRecord id={noticeId} kind={chosen.kind} record={existing} onOpen={onClose} />
      ) : stage === "prospect" ? (
        <ProspectFields sources={sources.data} areas={areas.data} />
      ) : (
        <ClientFields areas={areas.data} billing={billing} type={type} />
      )}
    </QuickCreateModal>
  );
}

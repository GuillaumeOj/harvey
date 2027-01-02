/** The one dialog of a party, to add and to edit (matters-ux.md §8). */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useController, useForm, useFormContext, useWatch } from "react-hook-form";
import type { PartyKind } from "@/bindings";
import { RichTextEditor } from "@/components/editor/RichTextEditor";
import {
  Field,
  FormBanner,
  mapAppErrorToForm,
  QuickCreateModal,
  RadioGroupField,
  RefValuePicker,
  ShownError,
  TextareaField,
  TextField,
  useAnnounce,
} from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { appErrorOf, formatAppError } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";
import { useRefList } from "@/lib/reference/useRefList";
import { ChosenContact, type ContactChoice, ContactSearch, NewContactHeading } from "../../../contacts/ContactPicker";
import {
  CompanyFields,
  companyDraft,
  companyInput,
  companySchema,
  EMPTY_COMPANY,
} from "../../../contacts/create/NewCompanyModal";
import {
  EMPTY_PERSON,
  PersonFields,
  personDraft,
  personInput,
  personSchema,
} from "../../../contacts/create/NewPersonModal";
import { onFormField } from "../../../contacts/create/submit";
import { useDuplicateAdvice } from "../../../contacts/create/useDuplicateAdvice";
import { isStale } from "../../../contacts/errors";
import type { ContactEntity } from "../../../contacts/keys";
import { useRecord } from "../../../contacts/queries";
import { useCreateRecord } from "../../../contacts/writes";
import { explainPartyMissing, usePartyWrites } from "../../parties";
import { type MatterParty, partiesKey } from "../../queries";
import {
  creatingOf,
  ownerOf,
  PARTY_TEXT_MAX,
  type PartyValues,
  partyInput,
  partyPatch,
  partySchema,
  REFERENCES_COUNT_FROM,
  REFERENCES_MAX,
  valuesOf,
} from "./partyForm";

const NEW_CONTACT = {
  person: { heading: "empty.personnes.action", search: "matters.party.search_person" },
  company: { heading: "empty.societes.action", search: "matters.party.search_company" },
} as const;

function NotesControl() {
  const { control } = useFormContext<PartyValues>();
  const { field } = useController({ control, name: "notes" });
  const attrs = useFieldControl();
  const describedBy = attrs["aria-describedby"];
  return (
    <RichTextEditor
      variant="compact"
      value={field.value}
      onChange={field.onChange}
      onBlur={field.onBlur}
      ref={field.ref}
      id={attrs.id}
      ariaLabel={t("contacts.group.notes")}
      {...(describedBy && { ariaDescribedBy: describedBy })}
      ariaInvalid={attrs["aria-invalid"] === true}
    />
  );
}

/** The chosen person or company, and « Changer ». */
function Chosen({ choice, onChange }: { choice: ContactChoice; onChange: () => void }) {
  const { control } = useFormContext<PartyValues>();
  // Registered here too: an error of the contact (deleted meanwhile) goes to « Changer ».
  const { field } = useController({ control, name: `${choice.kind}_id` });
  const read = useRecord(choice.kind, choice.id);
  const noun = t(`contacts.affiliation.field.${choice.kind}`);
  return (
    <ChosenContact
      label={noun}
      kind={choice.kind}
      name={choice.name}
      detail={noun}
      archived={read.data != null && read.data.archived_at !== null}
      field={`${choice.kind}_id`}
      buttonRef={field.ref}
      onChange={onChange}
    />
  );
}

/** The dialog opened on a party starts on « Rôle ». A child of the dialog: its fields are there when this runs. */
function FocusRole() {
  const { setFocus } = useFormContext<PartyValues>();
  useEffect(() => setFocus("role_id"), [setFocus]);
  return null;
}

interface PartyDialogProps {
  open: boolean;
  matterId: string;
  /** The party as the dialog opened it; `null` to add one. */
  party: MatterParty | null;
  onClose: () => void;
  /** Once added or saved, and the dialog closed. */
  onDone: (id: string) => void;
}

export function PartyDialog({ open, matterId, party, onClose, onDone }: PartyDialogProps) {
  const client = useQueryClient();
  const writes = usePartyWrites(matterId);
  const createPerson = useCreateRecord("person");
  const createCompany = useCreateRecord("company");
  const announce = useAnnounce();
  const roles = useRefList("party_role").data ?? [];
  /** The version edited; it follows the stored one once a write has been refused. */
  const [base, setBase] = useState(party);
  const [deleted, setDeleted] = useState(false);
  /** A refusal said here and not by the modal's banner, which takes the focus to the submit button. */
  const [notice, setNotice] = useState<string | null>(null);
  const form = useForm<PartyValues>({ resolver: zodResolver(partySchema), defaultValues: valuesOf(party) });
  const values = useWatch({ control: form.control }) as PartyValues;
  const { kind, new_person, new_company } = values;
  const creating = creatingOf(values);
  const contactKind: ContactEntity | null = kind === "free" ? null : kind;
  const chosen = contactKind && values[`${contactKind}_id`];

  const noticeRef = useRef<HTMLDivElement>(null);
  /** At the top of a body that may be scrolled down: brought into view as it appears. */
  const showNotice = () => noticeRef.current?.scrollIntoView({ block: "nearest" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new notice, not each render.
  useLayoutEffect(() => {
    showNotice();
  }, [notice]);

  /** Set by a switch of kind: the focus stays on the radios, whatever the other kind shows. */
  const switched = useRef(false);
  useEffect(
    () =>
      form.subscribe({
        name: "kind",
        formState: { values: true },
        callback: () => {
          switched.current = true;
        },
      }),
    [form],
  );

  // ---- Owner ----------------------------------------------------------------------------------------------------

  const [searchText, setSearchText] = useState({ person: "", company: "" });
  /** What was last put in « Nom » of each kind: replaced by a new search text, unless the user changed it. */
  const prefilled = useRef({ person: "", company: "" });

  const show = (of: ContactEntity, choice: ContactChoice | null, isNew = false) => {
    switched.current = false;
    form.clearErrors();
    form.setValue(`${of}_id`, choice, { shouldDirty: true });
    form.setValue(`creating_${of}`, isNew, { shouldDirty: true });
  };
  /** Once created, a contact leaves nothing behind for the next one. */
  const emptyDraft = (of: ContactEntity) => {
    if (of === "person") form.setValue("new_person", EMPTY_PERSON);
    else form.setValue("new_company", EMPTY_COMPANY);
    prefilled.current[of] = "";
    setSearchText((last) => ({ ...last, [of]: "" }));
  };
  const startNew = (of: ContactEntity) => {
    const name = of === "person" ? "new_person.last_name" : "new_company.name";
    const text = searchText[of].trim();
    const current = form.getValues(name);
    if (current === "" || current === prefilled.current[of]) {
      form.setValue(name, text, { shouldDirty: true });
      prefilled.current[of] = text;
    }
    show(of, null, true);
  };

  // ---- Submit ---------------------------------------------------------------------------------------------------

  const createContact = async (of: ContactEntity, sent: PartyValues): Promise<ContactChoice> => {
    // Parsed again for the trimmed texts.
    const onField = (points: Parameters<typeof onFormField>[1]) => (error: unknown) => {
      const mapped = appErrorOf(onFormField(error, points));
      throw mapped?.kind === "validation" ? new IpcError({ ...mapped, field: `new_${of}.${mapped.field}` }) : error;
    };
    if (of === "person") {
      const input = personInput(personSchema.parse(sent.new_person));
      const { id, first_name, last_name } = await createPerson(input).catch(onField(input.contact_points));
      return { kind: of, id, name: [first_name, last_name].filter(Boolean).join(" ") };
    }
    const input = companyInput(companySchema.parse(sent.new_company));
    const { id, name } = await createCompany(input).catch(onField(input.contact_points));
    return { kind: of, id, name };
  };

  /** The stored version of the party edited, as the list holds it now. */
  const stored = (id: string) =>
    client.getQueryData<MatterParty[]>(partiesKey(matterId))?.find((entry) => entry.id === id);

  const submit = async (sent: PartyValues) => {
    setNotice(null);
    let contact = sent.kind === "free" ? null : sent[`${sent.kind}_id`];
    let created: ContactChoice | null = null;
    const toCreate = creatingOf(sent);
    if (toCreate) {
      created = await createContact(toCreate, sent);
      contact = created;
      // Chosen from now on: a second try creates no second one.
      show(toCreate, created);
      emptyDraft(toCreate);
    }
    const owner = ownerOf(sent, contact);
    let id: string;
    try {
      id = base
        ? (await writes.update(base, partyPatch(sent, owner, base))).id
        : (await writes.add(partyInput(sent, owner))).id;
    } catch (error) {
      let reason = await explainPartyMissing(
        client,
        { matterId, ...(base && { partyId: base.id }), ...owner, role_id: sent.role_id },
        error,
      );
      const fresh = base && isStale(error) ? stored(base.id) : undefined;
      if (base && isStale(error) && !fresh) reason = new IpcError({ kind: "conflict", key: "party.deleted_elsewhere" });
      const failure = appErrorOf(reason);
      if (failure?.kind === "conflict" && failure.key === "party.deleted_elsewhere") setDeleted(true);
      let refusedField = false;
      if (fresh) {
        // Every field shows the stored values again (spec 26); a contact just created stays chosen.
        setBase(fresh);
        form.reset(valuesOf(fresh));
        if (created) {
          form.setValue("kind", created.kind);
          show(created.kind, created);
        }
      } else if (!created) {
        throw reason;
      } else {
        refusedField = mapAppErrorToForm(reason, form);
      }
      const said = formatAppError(reason);
      setNotice(created ? `${t("matters.party.contact_created", { name: created.name })} ${said}` : said);
      // After the unlock. A refused field already has the focus; else the field typed in may have gone with the new
      // contact, whose « Changer » takes it. The focus scrolls: the notice is brought back into view.
      const target = fresh ? "role_id" : created && !refusedField ? (`${created.kind}_id` as const) : null;
      if (target) {
        setTimeout(() => {
          form.setFocus(target);
          showNotice();
        }, 0);
      }
      throw new ShownError();
    }
    announce(t(base ? "matters.party.saved" : "matters.party.added"));
    return () => onDone(id);
  };

  const draft =
    creating === "person" ? personDraft(new_person) : creating === "company" ? companyDraft(new_company) : null;
  const {
    modalProps,
    panel,
    creating: submitting,
  } = useDuplicateAdvice<PartyValues>(draft, submit, {
    onUse: ({ kind: of, id, display_name }) => {
      form.setValue("kind", of, { shouldDirty: true });
      show(of, { kind: of, id, name: display_name });
      // The button that had the focus has gone.
      setTimeout(() => form.setFocus(`${of}_id`), 0);
    },
  });

  return (
    <QuickCreateModal
      {...modalProps}
      open={open}
      title={party ? "matters.party.edit_title" : "matters.party.add"}
      submitVerb={
        party
          ? { label: "contacts.point.save", busy: "contacts.affiliation.saving" }
          : { label: "contacts.affiliation.submit_add", busy: "contacts.affiliation.adding" }
      }
      // No room for it beside « Créer quand même ».
      submitHint={modalProps.submitLabel === undefined}
      submitDisabled={deleted}
      form={form}
      onOpenChange={(next) => !next && onClose()}
    >
      {notice !== null && (
        <div ref={noticeRef}>
          <FormBanner message={notice} />
        </div>
      )}
      <RadioGroupField
        name="kind"
        label={t("matters.party.kind")}
        required
        orientation="horizontal"
        options={(["person", "company", "free"] satisfies PartyKind[]).map((value) => ({
          value,
          label: value === "free" ? t("matters.party.kind.free") : t(`contacts.affiliation.field.${value}`),
        }))}
      />
      {contactKind === null ? (
        <TextField
          name="free_name"
          label={t("contacts.field.name")}
          help={t("matters.party.free_help")}
          maxLength={PARTY_TEXT_MAX}
          required
        />
      ) : creating ? (
        <>
          <NewContactHeading
            searchLabel={t(NEW_CONTACT[creating].search)}
            // What is being created stays on screen: no way to another contact meanwhile.
            onSearch={() => !submitting && show(creating, null)}
          >
            {t(NEW_CONTACT[creating].heading)}
          </NewContactHeading>
          {creating === "person" ? (
            <PersonFields prefix="new_person." autoFocus={!switched.current} />
          ) : (
            <CompanyFields prefix="new_company." autoFocus={!switched.current} />
          )}
          {panel}
          <hr className="border-surface-separateur" />
        </>
      ) : chosen ? (
        <Chosen key={chosen.kind} choice={chosen} onChange={() => show(chosen.kind, null)} />
      ) : (
        <ContactSearch
          key={contactKind}
          name={`${contactKind}_id`}
          label={t(`contacts.affiliation.field.${contactKind}`)}
          placeholder=""
          noMatch={t(`contacts.affiliation.no_${contactKind}`)}
          kinds={[contactKind]}
          autoFocus={!switched.current}
          text={searchText[contactKind]}
          onTextChange={(text) => setSearchText((last) => ({ ...last, [contactKind]: text }))}
          onChoose={(choice) => {
            show(choice.kind, choice);
            // The field typed in has gone: on to the next one. After the list has closed.
            setTimeout(() => form.setFocus("role_id"), 0);
          }}
          onCreate={startNew}
        />
      )}
      <RefValuePicker name="role_id" label={t("contacts.affiliation.field.role")} values={roles} required />
      <TextField name="court" label={t("matters.party.court")} maxLength={PARTY_TEXT_MAX} />
      <TextField name="chamber" label={t("matters.party.chamber")} maxLength={PARTY_TEXT_MAX} />
      <TextField name="case_number" label={t("matters.party.case_number")} maxLength={PARTY_TEXT_MAX} mono />
      <TextareaField
        name="other_references"
        label={t("matters.party.other_references")}
        maxLength={REFERENCES_MAX}
        rows={2}
        countFrom={REFERENCES_COUNT_FROM}
      />
      <Field name="notes" label={t("contacts.group.notes")}>
        <NotesControl />
      </Field>
      {party && <FocusRole />}
    </QuickCreateModal>
  );
}

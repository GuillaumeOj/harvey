/** The client of a new matter (matters-ux.md §2.2): searched among clients and prospects, or chosen. */
import { useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { type FieldBase, useReplaceQuickCreate } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { clientChoice, searchClientChoices } from "../../clients/search";
import { ChosenContact, RecordSearch } from "../../contacts/ContactPicker";
import { useRecord } from "../../contacts/queries";
import type { ClientChoice } from "./matterForm";

/** What a form with this field holds. */
type ClientValues = { client_id: ClientChoice | null };

/** « Nouveau client », in place of this modal. */
function NewClientButton() {
  const replace = useReplaceQuickCreate();
  return (
    <Button
      type="button"
      variant="outline"
      className={`${SECONDARY_BUTTON} self-start`}
      onClick={() => replace("clients.client")}
    >
      {t("empty.clients.action")}
    </Button>
  );
}

interface ChosenProps {
  client: ClientChoice;
  onChange: () => void;
}

function Chosen({ client, onChange }: ChosenProps) {
  const { control } = useFormContext<ClientValues>();
  // Registered here too: an error of the client (archived, deleted) goes to « Changer ».
  const { field } = useController({ control, name: "client_id" });
  const read = useRecord("client", client.id);
  return (
    <ChosenContact
      label={t("clients.stage.client")}
      kind={client.kind}
      name={client.name}
      detail={t(`clients.stage.${client.stage}`)}
      archived={read.data != null && read.data.archived_at !== null}
      feminine={false}
      help={t("matters.new.client_fixed")}
      field="client_id"
      buttonRef={field.ref}
      onChange={onChange}
    />
  );
}

export function ClientField({
  client,
  text,
  onTextChange,
  notes,
}: {
  client: ClientChoice | null;
  /** The typed text: kept while a client is chosen. */
  text: string;
  onTextChange: (text: string) => void;
  /** Lines under the search, gone once a client is chosen. */
  notes?: FieldBase["notes"];
}) {
  const { setValue, clearErrors } = useFormContext<ClientValues>();
  const choose = (next: ClientChoice | null) => {
    clearErrors("client_id");
    setValue("client_id", next, { shouldDirty: true });
  };
  // The search takes the focus once it replaces a client. As a modal opens, the dialog places it.
  const [hadClient, setHadClient] = useState(client !== null);
  if (client !== null && !hadClient) setHadClient(true);
  if (client) return <Chosen client={client} onChange={() => choose(null)} />;
  return (
    <RecordSearch
      name="client_id"
      label={t("clients.stage.client")}
      help={t("matters.new.client_fixed")}
      notes={notes}
      autoFocus={hadClient}
      placeholder={t("matters.new.client_placeholder")}
      text={text}
      onTextChange={onTextChange}
      search={searchClientChoices}
      onChoose={(option) => choose(clientChoice(option))}
      noMatch={t("matters.new.no_client")}
      // With no client at all, « Nouveau client » is the only way on.
      sayBlank
    >
      {(unmatched) => unmatched && <NewClientButton />}
    </RecordSearch>
  );
}

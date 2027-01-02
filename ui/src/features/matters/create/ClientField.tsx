/** The client of « Nouveau dossier » (matters-ux.md §2.2): searched among clients and prospects, or chosen. */
import { useContext, useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { openQuickCreate, useQuickCreateClose } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { QuickCreateReturnTo } from "@/components/ui-kit/quick-create/host";
import { t } from "@/i18n";
import { clientChoice, searchClientChoices } from "../../clients/search";
import { ChosenContact, RecordSearch } from "../../contacts/ContactPicker";
import { useRecord } from "../../contacts/queries";
import type { ClientChoice, MatterValues } from "./matterForm";

/** « Nouveau client », in place of this modal. */
function NewClientButton() {
  const requestClose = useQuickCreateClose();
  const opener = useContext(QuickCreateReturnTo);
  return (
    <Button
      type="button"
      variant="outline"
      className={`${SECONDARY_BUTTON} self-start`}
      onClick={() => requestClose(() => openQuickCreate("clients.client", opener ?? undefined))}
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
  const { control } = useFormContext<MatterValues>();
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
}: {
  client: ClientChoice | null;
  /** The typed text: kept while a client is chosen. */
  text: string;
  onTextChange: (text: string) => void;
}) {
  const { setValue, clearErrors } = useFormContext<MatterValues>();
  /** The text that matched nothing. It outlives the open list, so that the button does not move under a click. */
  const [emptyFor, setEmptyFor] = useState<string | null>(null);
  const choose = (next: ClientChoice | null) => {
    clearErrors("client_id");
    setValue("client_id", next, { shouldDirty: true });
  };
  // A blank field too: with no client at all, « Nouveau client » is the only way on.
  const noMatch = emptyFor === text;
  if (client) return <Chosen client={client} onChange={() => choose(null)} />;
  return (
    <div className="flex flex-col gap-3">
      <RecordSearch
        name="client_id"
        label={t("clients.stage.client")}
        help={t("matters.new.client_fixed")}
        placeholder={t("matters.new.client_placeholder")}
        text={text}
        onTextChange={onTextChange}
        search={searchClientChoices}
        onChoose={(option) => choose(clientChoice(option))}
        // Said under the field: an open list would cover the button.
        emptyText={null}
        onEmpty={setEmptyFor}
      />
      {/* Always there, so that the text is announced when it appears. */}
      <p role="status" className="corps -my-1 text-muted-foreground empty:sr-only">
        {noMatch ? t("matters.new.no_client") : null}
      </p>
      {noMatch && <NewClientButton />}
    </div>
  );
}

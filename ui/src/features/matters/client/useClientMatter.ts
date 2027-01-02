/** « Nouveau dossier » from a client's page: its header, the empty state of the tab and `⌘N` there. */
import { useAnnounce } from "@/components/ui-kit/announce";
import { t } from "@/i18n";
import type { Client } from "../../contacts/keys";
import { openNewMatter } from "../create/register";

export function useClientMatter(record: Client | undefined) {
  const announce = useAnnounce();
  /** Why no matter can be opened for an archived client. */
  const reason = record?.archived_at ? t(`matters.client_tab.${record.stage}_archived`) : null;
  return {
    reason,
    /** Opens the modal with the client chosen, or says why not. */
    open(opener?: HTMLElement) {
      if (!record) return;
      if (reason) return announce(reason);
      const { stage, contact } = record;
      openNewMatter({ id: record.id, name: contact.display_name, stage, kind: contact.kind }, opener);
    },
  };
}

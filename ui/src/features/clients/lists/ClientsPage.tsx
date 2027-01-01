/** « Clients » (clients-ux.md §1). */
import { ContactList } from "../../contacts/lists/ContactList";
import { useListViewState } from "../../contacts/listViewState";
import { useClientListPage } from "./useClientListPage";

export function ClientsPage() {
  const [view, setView] = useListViewState("clients.clients");
  const { columns, list } = useClientListPage("client", view);
  return <ContactList entity="client" columns={columns} {...list} onViewChange={setView} />;
}

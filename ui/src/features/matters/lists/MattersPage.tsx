/** « Dossiers » (matters-ux.md §1). */
import { ContactList } from "../../contacts/lists/ContactList";
import { useListViewState } from "../../contacts/listViewState";
import { useMatterListPage } from "./useMatterListPage";

export function MattersPage() {
  const [view, setView] = useListViewState("matters.matters");
  const list = useMatterListPage(view);
  return <ContactList entity="matter" {...list} view={view} onViewChange={setView} />;
}

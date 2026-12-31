/** « Prospects »: the table or the kanban (clients-ux.md §1 and §2). */
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { Kanban, Table2 } from "lucide-react";
import { type ComponentType, useLayoutEffect, useState } from "react";
import type { ProspectsView } from "@/bindings";
import { type Segment, SegmentedControl, toastError } from "@/components/ui-kit";
import { t } from "@/i18n";
import { useRefList } from "@/lib/reference/useRefList";
import { useSetting, useUpdateSetting } from "@/lib/settings";
import { ContactList, type ContactListProps } from "../../contacts/lists/ContactList";
import { useListViewState } from "../../contacts/listViewState";
import type { ClientRow } from "../queries";
import { isOffered, useClientListPage } from "./useClientListPage";

/** What the kanban gets: the same records and the same search as the table. */
export type ProspectBoardProps = Omit<
  ContactListProps<ClientRow>,
  "entity" | "columns" | "actions" | "body" | "tableKey"
>;

function ViewSwitch({ view, onChange }: { view: ProspectsView; onChange: (view: ProspectsView) => void }) {
  const segments: Segment<ProspectsView>[] = [
    { value: "table", label: t("clients.view.table"), icon: Table2 },
    { value: "board", label: t("clients.view.board"), icon: Kanban },
  ];
  return <SegmentedControl label={t("clients.view.label")} value={view} segments={segments} onChange={onChange} />;
}

/**
 * `/prospects?statut={id}` (decision 9): the filters become that status alone, once per history entry, so that going
 * back finds what the user changed since. `linked`: the address holds a status of the list, which asks for the table.
 */
function useStatusLink(view: ReturnType<typeof useListViewState>[0], setView: ReturnType<typeof useListViewState>[1]) {
  const { statut } = useSearch({ from: "/prospects" });
  // `null` once another page is asked for: this one still shows until it is there.
  const entry = useLocation({
    select: ({ pathname, state, href }) => (pathname === "/prospects" ? (state.__TSR_key ?? href) : null),
  });
  const statuses = useRefList("prospect_status").data;
  const linked =
    statut !== undefined && statuses?.some((value) => value.id === statut && isOffered(value, "prospect")) === true;
  const applied = view.link === entry;
  // Until the list is read, whether the status exists is not known.
  const waiting = entry !== null && statut !== undefined && !applied && (linked || statuses === undefined);
  useLayoutEffect(() => {
    if (!waiting || !linked) return;
    setView({ search: "", filters: { status: [statut] }, showArchived: false, link: entry });
  }, [waiting, linked, statut, entry, setView]);
  return { statut, linked, waiting };
}

/** Without a `Board` there is only the table, and no switch. */
export function ProspectsPage({ Board }: { Board?: ComponentType<ProspectBoardProps> }) {
  const [view, setView] = useListViewState("clients.prospects");
  const link = useStatusLink(view, setView);
  const { columns, list } = useClientListPage("prospect", view, { waiting: link.waiting });

  /** What the user changes stays with the link that was applied. */
  const onViewChange: typeof setView = (next) => setView({ ...next, ...(view.link && { link: view.link }) });

  const navigate = useNavigate();
  const stored = useSetting("ui.prospects_view", { enabled: Board !== undefined });
  const save = useUpdateSetting();
  /** What the user chose on this page wins over the setting, which may fail to save. */
  const [chosen, setChosen] = useState<ProspectsView | null>(null);
  const remembered = chosen ?? stored.data ?? (stored.isPending ? null : "table");
  /** `null` until the setting is read: neither view shows, rather than the wrong one for an instant. */
  const shown = !Board || link.linked || link.waiting ? "table" : remembered;

  const change = (next: ProspectsView) => {
    setChosen(next);
    save.mutate({ key: "ui.prospects_view", value: next }, { onError: toastError });
    // The status in the address asks for the table.
    if (link.statut !== undefined) void navigate({ to: "/prospects", search: {}, replace: true });
  };

  return (
    <ContactList
      entity="prospect"
      columns={columns}
      {...list}
      onViewChange={onViewChange}
      tableKey={view.link}
      actions={Board && shown && <ViewSwitch view={shown} onChange={change} />}
      body={
        shown === null ? (
          <div className="flex-1" />
        ) : Board && shown === "board" ? (
          <Board {...list} onViewChange={onViewChange} />
        ) : undefined
      }
    />
  );
}

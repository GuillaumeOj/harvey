/**
 * `/dossiers/$id` and `/dossiers/$id/$tab` (#73 decisions 15 to 21). The tabs, the header slots and the menu entries are
 * those registered (./registry): the page knows none of them.
 */
import { useNavigate, useParams } from "@tanstack/react-router";
import { Suspense, useEffect, useId } from "react";
import { openQuickCreate, TabList, TabPanel } from "@/components/ui-kit";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { RecordFrame } from "../../contacts/detail/RecordFrame";
import { useMatter, useRecordOpening } from "../queries";
import { MatterHeader } from "./MatterHeader";
import { useMatterTabs } from "./registry";

export function MatterPage() {
  const { id, tab } = useParams({ strict: false });
  return id === undefined ? null : <MatterDetail key={id} id={id} tab={tab} />;
}

function MatterDetail({ id, tab }: { id: string; tab: string | undefined }) {
  const query = useMatter(id);
  useRecordOpening(id);
  const navigate = useNavigate();
  const idPrefix = useId();
  const tabs = useMatterTabs();
  const first = tabs[0];
  const shown = tabs.find((entry) => entry.id === tab) ?? first;
  const record = query.data;

  // The first tab has no name in the address, and an unknown one shows it.
  const misnamed = tab !== undefined && shown === first;
  useEffect(() => {
    if (misnamed) void navigate({ to: "/dossiers/$id", params: { id }, replace: true });
  }, [misnamed, id, navigate]);

  return (
    <RecordFrame
      kind="matter"
      id={id}
      query={query}
      onNew={() => (record && shown?.onNew ? shown.onNew(record) : openQuickCreate("matters.matter"))}
      header={(parts) => <MatterHeader {...parts} />}
    >
      {(matter) => {
        if (!shown) return null;
        const Content = shown.component;
        return (
          <>
            {/* Known before the record: the tabs are already there while it loads. */}
            <TabList
              label={t("matters.tabs.label")}
              idPrefix={idPrefix}
              tabs={tabs.map((entry) => ({ id: entry.id, label: t(entry.label) }))}
              value={shown.id}
              onChange={(next) =>
                // Back returns to where the page was opened from.
                void (next === first?.id
                  ? navigate({ to: "/dossiers/$id", params: { id }, replace: true })
                  : navigate({ to: "/dossiers/$id/$tab", params: { id, tab: next }, replace: true }))
              }
            />
            <TabPanel idPrefix={idPrefix} value={shown.id} className="flex flex-col gap-6">
              {matter ? (
                <Suspense fallback={SKELETON}>
                  <Content matter={matter} />
                </Suspense>
              ) : (
                SKELETON
              )}
            </TabPanel>
          </>
        );
      }}
    </RecordFrame>
  );
}

/** One card of lines, until the record and the tab are there. */
const SKELETON = (
  <div aria-hidden="true" className="flex min-h-[20rem] flex-col gap-4 rounded-(--rayon-grand) border bg-card p-6">
    {["w-1/3", "w-11/12", "w-5/6", "w-full", "w-1/2"].map((width) => (
      <span key={width} className={cn("block h-3 rounded-full bg-surface-separateur", width)} />
    ))}
  </div>
);

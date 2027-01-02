/**
 * `/dossiers/$id` and `/dossiers/$id/$tab` (#73 decisions 15 to 21). The tabs, the header slots and the menu entries are
 * those registered (./registry): the page knows none of them.
 */
import { useNavigate, useParams } from "@tanstack/react-router";
import { Suspense, useEffect, useId } from "react";
import { openQuickCreate, SettingGroup, TabList, TabPanel } from "@/components/ui-kit";
import { t } from "@/i18n";
import { RecordFrame } from "../../contacts/detail/RecordFrame";
import { SkeletonRows } from "../../contacts/detail/SkeletonRows";
import { useMatter } from "../queries";
import { MatterHeader } from "./MatterHeader";
import { useMatterTabs } from "./registry";

export function MatterPage() {
  const { id, tab } = useParams({ strict: false });
  return id === undefined ? null : <MatterDetail key={id} id={id} tab={tab} />;
}

function MatterDetail({ id, tab }: { id: string; tab: string | undefined }) {
  const query = useMatter(id);
  const navigate = useNavigate();
  const idPrefix = useId();
  const tabs = useMatterTabs();
  const first = tabs[0];
  const shown = tabs.find((entry) => entry.id === tab) ?? first;
  const record = query.data;

  // The first tab has no name in the address, and an unknown one shows it.
  const misnamed = tab !== undefined && (shown?.id !== tab || shown === first);
  useEffect(() => {
    if (misnamed) void navigate({ to: "/dossiers/$id", params: { id }, replace: true });
  }, [misnamed, id, navigate]);

  const skeleton = (
    <SettingGroup title={t("matters.tab.summary")} divided={false} spaced={false}>
      <SkeletonRows count={3} />
    </SettingGroup>
  );
  return (
    <RecordFrame
      kind="matter"
      id={id}
      query={query}
      onNew={() => (record && shown?.onNew ? shown.onNew(record) : openQuickCreate("matters.matter"))}
      header={(parts) => <MatterHeader {...parts} />}
    >
      {(matter) => {
        if (!matter || !shown) return skeleton;
        const Content = shown.component;
        return (
          <>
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
              <Suspense fallback={skeleton}>
                <Content matter={matter} />
              </Suspense>
            </TabPanel>
          </>
        );
      }}
    </RecordFrame>
  );
}

import { Fragment, type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { type ElementView, isPresent, RegionElements } from "../element";
import type { AnyCardDef, DashboardExtraDef } from "../registry";
import { Bar, ErrorMessage, FramedRow, RetryButton } from "./shared";

export interface DashboardBannerProps {
  /** The `h2`, run inline before the sentence. */
  title: string;
  /** The sentence after the title. */
  children: ReactNode;
  /** Small buttons at the right end; they wrap under the text when the row cannot hold both. */
  actions?: ReactNode | undefined;
}

/** The banner (§8): one tinted line of text and actions, full width. */
export function DashboardBanner({ title, children, actions }: DashboardBannerProps) {
  const titleId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (dashboard-ux.md §13); a fieldset needs a legend.
    <div
      role="group"
      aria-labelledby={titleId}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-(--rayon-moyen) bg-marque-primaire-teinte px-4 py-3"
    >
      <div className="corps min-w-0 text-marque-primaire-teinte-texte">
        <h2 id={titleId} tabIndex={-1} className="corps-fort inline outline-none">
          {title}
        </h2>{" "}
        <p className="inline">{children}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A payload banner's loading and error chrome; its content is the section component's `DashboardBanner`. */
function renderBanner(def: AnyCardDef, { state, content, retry }: ElementView): ReactNode {
  if (state === "loading") {
    return (
      <FramedRow className="min-h-14 flex-col items-stretch justify-center gap-y-2">
        <Bar className="h-2.5 w-3/5 rounded-full" />
        <Bar className="h-2.5 w-[30%] rounded-full" />
      </FramedRow>
    );
  }
  if (state === "error") {
    return (
      <FramedRow className="min-h-14">
        <h2 tabIndex={-1} className="sr-only">
          {t(def.titleKey)}
        </h2>
        <ErrorMessage />
        <RetryButton {...retry} />
      </FramedRow>
    );
  }
  return content;
}

/**
 * Region `banner`: the payload banners (loading and error drawn here) and the self-fed ones (`registerDashboardExtra`,
 * which draw themselves or nothing), stacked 8 px apart by `order`, then `id`. A stack whose elements all render
 * nothing is hidden, so it leaves no gap.
 */
export function BannerRegion({
  defs,
  extras = [],
  data,
}: {
  defs: AnyCardDef[];
  extras?: readonly DashboardExtraDef[];
  data: Dashboard | undefined;
}) {
  const items = [
    ...defs
      .filter((def) => isPresent(def, data))
      .map((def) => ({
        key: `section:${def.id}`,
        id: def.id as string,
        order: def.order,
        node: <RegionElements defs={[def]} data={data} render={renderBanner} />,
      })),
    ...extras.map((extra) => ({
      key: `extra:${extra.id}`,
      id: extra.id,
      order: extra.order,
      node: <extra.component />,
    })),
  ].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 empty:hidden">
      {items.map((item) => (
        <Fragment key={item.key}>{item.node}</Fragment>
      ))}
    </div>
  );
}

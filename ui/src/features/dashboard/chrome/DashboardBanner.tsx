import { type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { DashboardElement, isPresent } from "../element";
import type { AnyCardDef } from "../registry";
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

/** Region `banner`: the section component renders its `DashboardBanner`; loading and error are drawn here. */
export function BannerRegion({ defs, data }: { defs: AnyCardDef[]; data: Dashboard | undefined }) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return (
    <>
      {present.map((def) => (
        <DashboardElement
          key={def.id}
          def={def}
          data={data}
          render={({ state, content, retry }) => {
            if (state === "loading") {
              return (
                <FramedRow className="min-h-14 flex-col items-stretch justify-center gap-y-2.5">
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
          }}
        />
      ))}
    </>
  );
}

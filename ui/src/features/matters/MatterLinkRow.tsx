/** One matter in a list of another record's page: its reference and title, then what the list adds (matters-ux.md §10, §11). */
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type { RefTag_Serialize } from "@/bindings";
import { StatusBadge } from "@/components/ui-kit";
import { Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { ArchivedPill } from "../contacts/detail/pills";

/** The card's lines: a container, which the rows follow. */
export function MatterLinks({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="@container flex flex-col">
      {children}
    </ul>
  );
}

interface MatterLinkRowProps {
  matterId: string;
  reference: string;
  title: string;
  archived: boolean;
  /** The status of the matter, or the role in it. */
  tag: Pick<RefTag_Serialize, "label" | "color" | "active">;
  /** What the link's name ends with, for what `children` show. */
  said?: string;
  /** The title takes two lines before it is cut, else one. */
  wrap?: boolean;
  /** After the tag, at the end of the row; under the title when the card is narrow. */
  children?: ReactNode;
}

export function MatterLinkRow({
  matterId,
  reference,
  title,
  archived,
  tag,
  said,
  wrap = false,
  children,
}: MatterLinkRowProps) {
  /** The whole title is in a tooltip only when it is cut. */
  const [cut, setCut] = useState(false);
  const measure = (row: HTMLElement) => {
    const text = row.querySelector<HTMLElement>("[data-title]");
    if (text) setCut(text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight);
  };
  /** The row says it all in one go. */
  const name = [
    reference,
    title,
    archived && t("table.archived.badge"),
    tag.label,
    !tag.active && t("form.inactive"),
    said,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="mx-4 border-border not-first:border-t">
      <Tip text={cut ? title : null}>
        <Link
          to="/dossiers/$id"
          params={{ id: matterId }}
          aria-label={name}
          onPointerEnter={(event) => measure(event.currentTarget)}
          onFocus={(event) => measure(event.currentTarget)}
          className={cn(
            "-mx-2 flex min-h-11 items-center gap-3 rounded-(--rayon-petit) px-2 py-2 hover:bg-surface-separateur",
            FOCUS_RING,
          )}
        >
          <span className="mono w-32 shrink-0 text-muted-foreground wrap-anywhere">{reference}</span>
          {/* Beside the title, or under it in a narrow card. */}
          <span className="flex min-w-0 flex-1 items-center gap-3 @max-[36rem]:flex-col @max-[36rem]:items-stretch @max-[36rem]:gap-1">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span
                data-title
                className={cn(
                  "corps-fort min-w-0",
                  wrap ? "line-clamp-2 wrap-anywhere" : "truncate",
                  archived ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {title}
              </span>
              {archived && (
                <span className="shrink-0">
                  <ArchivedPill feminine={false} />
                </span>
              )}
            </span>
            <span className="flex max-w-full items-center gap-3">
              <StatusBadge color={tag.color} label={tag.label} inactive={!tag.active} />
              {children}
            </span>
          </span>
        </Link>
      </Tip>
    </li>
  );
}

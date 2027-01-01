/** One contact point at rest (contacts-ux.md §5.1). */
import { AtSignIcon, EllipsisIcon, type LucideIcon, MailIcon, MapPinIcon, PencilIcon, PhoneIcon } from "lucide-react";
import { type ComponentProps, type CSSProperties, useRef, useState } from "react";
import type { ContactPointKind } from "@/bindings";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ExternalLink, RowHandle } from "@/components/ui-kit";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_BUTTON_HELD, ROW_ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { ContactPoint } from "../../contactPoints";
import { PrimaryPill } from "../pills";
import { contactHref } from "./contactHref";
import { KIND, primaryText, valueText } from "./pointText";
import { focusId } from "./usePointForms";

const ICONS: Record<ContactPointKind, LucideIcon> = {
  email: MailIcon,
  phone: PhoneIcon,
  address: MapPinIcon,
  other: AtSignIcon,
};

/** What a contact point says, on its row: icon, value, label and « Principal ». */
export function PointLine({ point }: { point: ContactPoint }) {
  const { kind, label, is_primary } = point;
  const value = valueText(point);
  const href = contactHref(point);
  const Icon = ICONS[kind];
  const primary = is_primary && primaryText(kind);
  return (
    <>
      <span className="flex h-7 shrink-0 items-center text-muted-foreground">
        <Icon className={ICON} strokeWidth={1.5} aria-hidden="true" />
      </span>
      {/* One line; the label and the pill go under the value in a narrow card. */}
      <div className="corps flex min-w-0 flex-1 flex-col @lg:flex-row @lg:gap-2">
        <span className="min-w-0 flex-1 py-[0.3125rem] wrap-anywhere">
          {href ? (
            <ExternalLink
              href={href}
              label={t(kind === "email" ? "contacts.point.write" : "contacts.point.call", { value })}
            >
              {value}
            </ExternalLink>
          ) : (
            value
          )}
        </span>
        <span className={cn("flex items-start gap-2 @lg:flex", !label && !primary && "hidden")}>
          <span
            className={cn(
              "py-[0.3125rem] wrap-anywhere text-muted-foreground @lg:block @lg:w-28",
              label === null && "hidden",
            )}
          >
            {label}
          </span>
          <span className={cn("flex h-7 items-center @lg:flex @lg:w-[4.875rem]", !primary && "hidden")}>
            {primary && <PrimaryPill>{primary}</PrimaryPill>}
          </span>
        </span>
      </div>
    </>
  );
}

interface PointRowProps {
  point: ContactPoint;
  /** The handle; absent when the point is alone in its group. */
  handle: Omit<ComponentProps<typeof RowHandle>, "picked"> | null;
  /** Held by the user, to be moved. */
  picked: boolean;
  /** Under the pointer: its offset. */
  lift: number | null;
  style: CSSProperties;
  onEdit: () => void;
  onMakePrimary: () => void;
  onRemove: (row: Element | null) => void;
}

export function PointRow({ point, handle, picked, lift, style, onEdit, onMakePrimary, onRemove }: PointRowProps) {
  const { kind, label, is_primary } = point;
  const value = valueText(point);
  const [menuOpen, setMenuOpen] = useState(false);
  const rowRef = useRef<HTMLLIElement>(null);
  /** Run once the menu has closed and given the focus back, so that a removal can move it on. */
  const chosen = useRef<(() => void) | null>(null);
  const primary = is_primary && primaryText(kind);
  return (
    <li
      ref={rowRef}
      data-point-row={point.id}
      aria-label={[t(KIND[kind].one), value, label, primary].filter(Boolean).join(", ")}
      style={{ ...style, transform: lift === null ? undefined : `translateY(${lift}px)` }}
      className={cn(
        "group relative flex min-h-9 items-start gap-2 rounded-(--rayon-petit) bg-card py-1",
        picked && "z-10 shadow-flottant outline outline-primary",
      )}
    >
      <div className="w-7 shrink-0">
        {handle && (
          <RowHandle
            {...handle}
            picked={picked}
            aria-label={t("contacts.point.move", { value })}
            aria-roledescription={picked ? t("ref.reorder.roledescription") : undefined}
            data-point-handle
          />
        )}
      </div>
      <PointLine point={point} />
      <div className="flex shrink-0 gap-1">
        <button
          type="button"
          {...focusId(`edit:${point.id}`)}
          aria-label={t("contacts.point.edit", { value })}
          onClick={onEdit}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <PencilIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t("contacts.point.menu", { value })}
              className={cn(ROW_ICON_BUTTON, FOCUS_RING, menuOpen && ICON_BUTTON_HELD)}
            >
              <EllipsisIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-60"
            onCloseAutoFocus={() => {
              const action = chosen.current;
              chosen.current = null;
              if (action) queueMicrotask(action);
            }}
          >
            {!is_primary && (
              <>
                <DropdownMenuItem
                  onSelect={() => {
                    chosen.current = onMakePrimary;
                  }}
                >
                  {t(kind === "address" ? "contacts.point.make_primary.address" : "contacts.point.make_primary")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              className="text-destructive"
              onSelect={() => {
                chosen.current = () => onRemove(rowRef.current);
              }}
            >
              {t("contacts.action.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

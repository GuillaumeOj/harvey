import type { KeyboardEvent, ReactNode } from "react";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: string;
}

const tabId = (prefix: string, tab: string) => `${prefix}-tab-${tab}`;
const panelId = (prefix: string) => `${prefix}-panel`;

/**
 * A row of tabs (clients-ux.md §7.2): one Tab stop, `←` `→` (they wrap), `Début` and `Fin` move and show at once. It
 * goes with one `TabPanel` of the same `idPrefix`. Tabs that do not fit go to a second row.
 */
export function TabList<T extends string>({
  label,
  idPrefix,
  tabs,
  value,
  onChange,
}: {
  label: string;
  idPrefix: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (tab: T) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
    const next = target === undefined ? undefined : tabs.at(target % tabs.length);
    if (!next) return;
    event.preventDefault();
    document.getElementById(tabId(idPrefix, next.id))?.focus();
    onChange(next.id);
  };
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-x-2 border-b border-border">
      {tabs.map((tab, index) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            id={tabId(idPrefix, tab.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? panelId(idPrefix) : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={(event) => {
              // WebKit does not focus a button on a click: the arrows would have nowhere to start from.
              event.currentTarget.focus();
              if (!selected) onChange(tab.id);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "-mb-px h-[2.25rem] rounded-t-(--rayon-petit) border-b-2 px-2",
              selected
                ? "corps-fort border-marque-primaire text-foreground"
                : "corps border-transparent text-muted-foreground hover:text-foreground",
              FOCUS_RING,
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  idPrefix,
  value,
  focusable = false,
  className,
  children,
}: {
  idPrefix: string;
  /** The tab shown. */
  value: string;
  /** For a panel without a control: the keyboard could not reach it. */
  focusable?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(idPrefix)}
      aria-labelledby={tabId(idPrefix, value)}
      tabIndex={focusable ? 0 : undefined}
      className={cn("rounded-(--rayon-petit)", FOCUS_RING, className)}
    >
      {children}
    </div>
  );
}

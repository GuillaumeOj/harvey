import type { LinkProps } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { createRegistry } from "@/app/registry";
import type { Dashboard, DashboardCards, DashboardSection } from "@/bindings";
import type { MessageKey } from "@/i18n";

/** The page's regions, in the fixed order they render (spec decision 7). */
export const REGIONS = ["status", "banner", "kpis", "time", "cards"] as const;
export type Region = (typeof REGIONS)[number];

/** Columns a card takes in region `cards`, per layout; narrow is always 1. */
export interface CardSpan {
  wide: 1 | 2 | 3;
  regular: 1 | 2;
}

export const DEFAULT_SPAN: CardSpan = { wide: 1, regular: 1 };

/**
 * Orders of the reserved sections (api-contract.md): gaps of 10, ties by `id`. Keyed on the reserved names, not on
 * `DashboardSection`, since most of these variants are added by later issues.
 */
export const DASHBOARD_ORDER = {
  welcome: 0,
  month_kpis: 10,
  running_timer: 20,
  time_totals: 30,
  unbilled_time: 40,
  agenda: 50,
  reminders: 60,
  unpaid_invoices: 70,
  prospects_by_status: 80,
  recent_matters: 90,
  backup: 100,
  calendar_sync: 110,
  mcp_approvals: 120,
} as const;

/** The non-null value of section `K` in the payload. */
export type Section<K extends DashboardSection> = NonNullable<DashboardCards[K]>;

/** One dashboard element: a card, the KPI band, a time-strip cell, a status chip or the banner. */
export interface DashboardCardDef<K extends DashboardSection = DashboardSection, S = Section<K>> {
  /** The section: ties the element to `Dashboard.failed`. */
  id: K;
  /** Sorts inside the region (ties by `id`): `DASHBOARD_ORDER[id]`. */
  order: number;
  region: Region;
  /** Region `cards` only; default 1 / 1. */
  span?: CardSpan;
  /** Card or band `h2`, strip-cell label or chip label. */
  titleKey: MessageKey;
  /** « Voir tout » (cards) or the band's link. `labelKey` replaces the visible text, `nameKey` the accessible name. */
  seeAll?: { to: LinkProps["to"]; labelKey?: MessageKey; nameKey?: MessageKey };
  /** `null` / `undefined` → the element is not rendered. */
  select: (dashboard: Dashboard) => S | null | undefined;
  /** Cards and strip cells: true → the empty state with `emptyKey`. */
  isEmpty?: (section: S) => boolean;
  emptyKey?: MessageKey;
  /** Cards: drawn while the payload is read, in place of the bars. */
  skeleton?: ComponentType;
  /** The KPI band's error line, when it says more than « Impossible de charger ». */
  errorKey?: MessageKey;
  /** Cards: the warning accent (content state only). */
  accent?: (section: S) => "warning" | undefined;
  /** Receives the selected section, never null. */
  component: ComponentType<{ section: S }>;
}

/** A registered definition, its section type erased. */
// biome-ignore lint/suspicious/noExplicitAny: the registry stores definitions of different section types.
export type AnyCardDef = DashboardCardDef<DashboardSection, any>;

const registry = createRegistry<AnyCardDef>();

/** Adds a dashboard element at import time; returns its remover (tests). */
export function registerDashboardCard<K extends DashboardSection, S = Section<K>>(def: DashboardCardDef<K, S>) {
  return registry.add(def as AnyCardDef);
}

/** Region order, then `order`, then `id`. */
export function compareDefs(a: AnyCardDef, b: AnyCardDef): number {
  return REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region) || compareOrderId(a, b);
}

/** `order`, then `id`: the order inside a region. */
export function compareOrderId(a: { order: number; id: string }, b: { order: number; id: string }): number {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The registered elements grouped by region, each group sorted. Every region is present, possibly empty. */
export function groupByRegion(defs: readonly AnyCardDef[]): Record<Region, AnyCardDef[]> {
  const groups = Object.fromEntries(REGIONS.map((r) => [r, [] as AnyCardDef[]])) as Record<Region, AnyCardDef[]>;
  for (const def of [...defs].sort(compareDefs)) groups[def.region].push(def);
  return groups;
}

export const useDashboardDefs = registry.useEntries;

/**
 * An element of region `banner` (the only region that takes them) that takes its data from its own query, not from
 * `dashboard_get` (spec 9): no `DashboardSection`, no `failed` handling. Its component renders `null` while it has
 * nothing to show (loading, error, empty) and stacks with the payload banners by `order`.
 */
export interface DashboardExtraDef {
  id: string;
  order: number;
  component: ComponentType;
}

const extras = createRegistry<DashboardExtraDef>();

/** Adds a self-fed banner element at import time; returns its remover (tests). */
export function registerDashboardExtra(def: DashboardExtraDef): () => void {
  return extras.add(def);
}

export const useDashboardExtras = extras.useEntries;

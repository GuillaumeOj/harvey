import {
  Building2,
  Calendar,
  Clock,
  LayoutDashboard,
  type LucideIcon,
  ReceiptEuro,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { MatterIcon } from "@/components/icons/matter";
import type { MessageKey } from "@/i18n";

/** The nine sidebar sections in sidebar order (`⌘1…⌘9` follow it). */
export const NAV_IDS = [
  "dashboard",
  "clients",
  "prospects",
  "dossiers",
  "personnes",
  "societes",
  "temps",
  "facturation",
  "agenda",
] as const;

export type NavId = (typeof NAV_IDS)[number];

/** The list route of each section (`routes.tsx` builds them from `NAV_ITEMS`; detail routes live under them). */
const NAV_PATHS = {
  dashboard: "/",
  clients: "/clients",
  prospects: "/prospects",
  dossiers: "/dossiers",
  personnes: "/personnes",
  societes: "/societes",
  temps: "/temps",
  facturation: "/facturation",
  agenda: "/agenda",
} as const satisfies Record<NavId, string>;

type RoutePath = (typeof NAV_PATHS)[NavId];

export interface NavItem {
  id: NavId;
  to: RoutePath;
  labelKey: MessageKey;
  icon: LucideIcon;
}

const ICONS: Record<NavId, LucideIcon> = {
  dashboard: LayoutDashboard,
  clients: Users,
  prospects: UserPlus,
  dossiers: MatterIcon,
  personnes: User,
  societes: Building2,
  temps: Clock,
  facturation: ReceiptEuro,
  agenda: Calendar,
};

/** The sidebar, in order (design/README.md icons). */
export const NAV_ITEMS: readonly NavItem[] = NAV_IDS.map((id) => ({
  id,
  to: NAV_PATHS[id],
  labelKey: `nav.${id}`,
  icon: ICONS[id],
}));

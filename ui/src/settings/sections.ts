import {
  CalendarClock,
  HardDrive,
  Hash,
  Info,
  List,
  type LucideIcon,
  PanelTop,
  Plug,
  Power,
  Receipt,
  SlidersHorizontal,
} from "lucide-react";
import type { ComponentType } from "react";
import type { SettingsSection } from "@/bindings";
import type { MessageKey } from "@/i18n";
import { About } from "./sections/About";
import { Backup } from "./sections/Backup";
import { General } from "./sections/General";
import { Numbering } from "./sections/Numbering";
import { Placeholder } from "./sections/Placeholder";
import { ReferenceLists } from "./sections/ReferenceLists";
import { Startup } from "./sections/Startup";

export interface SectionDef {
  id: SettingsSection;
  labelKey: MessageKey;
  icon: LucideIcon;
  /** Replace the placeholder with the section's own component; nothing else changes (spec decision 7). */
  component: ComponentType<{ section: SectionDef }>;
  /** The section holds controls. Without any, its panel is a tab stop so VoiceOver can read it (ux §7). */
  interactive?: boolean;
}

const section = (
  id: SettingsSection,
  icon: LucideIcon,
  component: SectionDef["component"] = Placeholder,
  { interactive = false }: { interactive?: boolean } = {},
): SectionDef => ({
  id,
  labelKey: `settings.section.${id}` as MessageKey,
  icon,
  component,
  ...(interactive && { interactive }),
});

/** The ten sections in display order (the order of `SettingsSection`); À propos is last, set apart in the list. */
export const SECTIONS: readonly SectionDef[] = [
  section("general", SlidersHorizontal, General, { interactive: true }),
  section("reference_lists", List, ReferenceLists, { interactive: true }),
  section("numbering", Hash, Numbering, { interactive: true }),
  section("calendar", CalendarClock),
  section("time_billing", Receipt),
  section("backup", HardDrive, Backup, { interactive: true }),
  section("claude_connector", Plug),
  section("widget_menu_bar", PanelTop),
  section("startup", Power, Startup, { interactive: true }),
  section("about", Info, About),
];

export const DEFAULT_SECTION: SettingsSection = "general";

/** The section of `id`; an unknown id (a future value read by an older build) falls back to the default. */
export function sectionById(id: string | undefined): SectionDef {
  return SECTIONS.find((s) => s.id === id) ?? (SECTIONS[0] as SectionDef);
}

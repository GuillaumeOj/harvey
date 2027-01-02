import { Building2, User } from "lucide-react";
import { MatterIcon } from "@/components/icons/matter";

/** The icon of each mentionable type, shared by the chip and the menu. */
export const ENTITY_ICONS = { person: User, company: Building2, matter: MatterIcon } as const;

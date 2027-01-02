/** « Rôles dans les dossiers » of a person or a company: one line per party, in the server's order (matters-ux.md §11). */
import { SettingGroup, StatusBadge } from "@/components/ui-kit";
import { t } from "@/i18n";
import type { Person } from "../contacts/keys";
import { MatterLinkRow, MatterLinks } from "./MatterLinkRow";

export function MatterRoles({ roles }: { roles: Person["matter_roles"] }) {
  const title = t("contacts.group.matter_roles");
  return (
    <SettingGroup title={title} divided={false} spaced={false}>
      {roles.length === 0 ? (
        <p className="corps p-4 text-muted-foreground">{t("contacts.matter_roles.empty")}</p>
      ) : (
        <MatterLinks label={title}>
          {roles.map(({ party_id, matter_id, reference, title, role, archived }) => (
            <MatterLinkRow
              key={party_id}
              matterId={matter_id}
              reference={reference}
              title={title}
              archived={archived}
              label={[
                reference,
                title,
                archived && t("table.archived.badge"),
                role.label,
                !role.active && t("form.inactive"),
              ]
                .filter(Boolean)
                .join(", ")}
              wrap
            >
              <StatusBadge color={role.color} label={role.label} inactive={!role.active} />
            </MatterLinkRow>
          ))}
        </MatterLinks>
      )}
    </SettingGroup>
  );
}

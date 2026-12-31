import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { SkeletonRow } from "../SettingRow";
import { LoginItemRow } from "../startup/LoginItemRow";
import { useLoginItem } from "../startup/useLoginItem";

/** Réglages › Démarrage (#47): opening Harvey at login. Nothing here writes to the database: maintenance is ignored. */
export function Startup() {
  const { status, ...loginItem } = useLoginItem();
  return (
    <div className="flex flex-col gap-4">
      <p className="corps text-muted-foreground">{t("settings.startup.intro")}</p>
      <SettingGroup ariaLabel={t("settings.startup.group")}>
        {status === undefined ? <SkeletonRow /> : <LoginItemRow status={status} {...loginItem} />}
      </SettingGroup>
    </div>
  );
}

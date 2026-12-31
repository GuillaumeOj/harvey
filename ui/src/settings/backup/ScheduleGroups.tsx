import { ROW } from "@/components/backup/lines";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { NumberRow, rangeParams } from "./NumberRow";

/** The 48 h alert (FR-139) then comes between two backups, even when all is well (backup-ux.md D19). */
const above48 = (hours: number) => (hours > 48 ? t("settings.backup.schedule.above_48") : null);

/** « Planification ». */
export function ScheduleGroup() {
  return (
    <SettingGroup title={t("settings.backup.schedule.title")} className="wrap-anywhere">
      <NumberRow
        settingKey="backup.interval_hours"
        label={t("settings.backup.schedule.label")}
        help={t("settings.backup.schedule.help", rangeParams("backup.interval_hours"))}
        noteFor={above48}
      />
    </SettingGroup>
  );
}

const RETENTION = [
  ["backup.retention.all_hours", "all"],
  ["backup.retention.daily_days", "daily"],
  ["backup.retention.monthly_months", "monthly"],
] as const;

/** « Conservation »: a lower value is confirmed first, since the next backup may delete many files. */
export function RetentionGroup() {
  return (
    <SettingGroup title={t("settings.backup.retention.title")} className="wrap-anywhere">
      <p className={`${ROW} corps text-foreground`}>{t("settings.backup.retention.intro")}</p>
      {RETENTION.map(([key, name]) => (
        <NumberRow
          key={key}
          settingKey={key}
          label={t(`settings.backup.retention.${name}.label`)}
          help={t(`settings.backup.retention.${name}.help`, rangeParams(key))}
          confirmLower={{
            title: t("settings.backup.retention.confirm.title"),
            body: t("settings.backup.retention.confirm.body"),
            action: t("settings.backup.retention.confirm.action"),
          }}
        />
      ))}
    </SettingGroup>
  );
}

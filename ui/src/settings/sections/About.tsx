import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { t } from "@/i18n";
import { commands, unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import iconDark from "../../../../brand/icon/preview/harvey-icon-dark-1024.png";
import iconLight from "../../../../brand/icon/preview/harvey-icon-default-1024.png";
import { showsErrorBlock, useReportMaintenanceRead } from "../loading";
import { ROW_BASE, SettingGroup } from "../SettingGroup";

/** The `settings_about` result, read once per visit. */
export const aboutQueryKey = ["settings-about"] as const;

function AboutRow({
  label,
  children,
  labelClassName,
}: {
  label: ReactNode;
  children: ReactNode;
  labelClassName?: string;
}) {
  return (
    <div className={cn(ROW_BASE, "justify-between")}>
      <span className={cn("corps-fort text-foreground", labelClassName)}>{label}</span>
      <span className="corps select-text text-foreground">{children}</span>
    </div>
  );
}

const Bar = () => (
  <span
    aria-hidden="true"
    className="inline-block h-2.5 w-16 rounded-full bg-surface-separateur motion-safe:animate-pulse"
  />
);

/** The fonts the app ships, each set in its own family so the row is a specimen. */
const FONTS = [
  { key: "settings.about.font.inter", className: "font-ui" },
  { key: "settings.about.font.newsreader", className: "font-lecture" },
  { key: "settings.about.font.jetbrains_mono", className: "font-mono" },
] as const;

/** À propos: version, schema version, build, font licences and the local-data paragraph (ux §5). */
export function About() {
  const about = useQuery({
    queryKey: aboutQueryKey,
    queryFn: () => unwrap(commands.settingsAbout()),
    throwOnError: showsErrorBlock,
  });
  useReportMaintenanceRead(about.error);
  const data = about.data;

  return (
    <div>
      <div className="flex flex-col items-center pt-2 text-center">
        <img src={iconLight} alt="" width={96} height={96} className="size-24 rounded-[22%] dark:hidden" />
        <img src={iconDark} alt="" width={96} height={96} className="hidden size-24 rounded-[22%] dark:block" />
        <p className="mt-4 font-lecture text-[1.75rem]/[2.125rem] font-[500] text-foreground">
          {t("settings.about.app_name")}
        </p>
        <p className="corps mt-1 mb-6 min-h-5 text-muted-foreground">
          {data ? t("settings.about.version_line", { version: data.version }) : <Bar />}
        </p>
      </div>
      <SettingGroup title={t("settings.about.group.info")}>
        <AboutRow label={t("settings.about.version")}>
          {data ? <span className="font-mono">{data.version}</span> : <Bar />}
        </AboutRow>
        <AboutRow label={t("settings.about.schema_version")}>
          {data ? <span className="font-mono">{data.schema_version}</span> : <Bar />}
        </AboutRow>
        <AboutRow label={t("settings.about.build")}>
          {data ? (
            t(data.build_channel === "release" ? "settings.about.build.release" : "settings.about.build.dev")
          ) : (
            <Bar />
          )}
        </AboutRow>
      </SettingGroup>
      <SettingGroup title={t("settings.about.group.fonts")}>
        {FONTS.map((font) => (
          <AboutRow key={font.key} label={t(font.key)} labelClassName={cn(font.className, "font-[500]")}>
            <span className="text-muted-foreground">{t("settings.about.licence_ofl")}</span>
          </AboutRow>
        ))}
      </SettingGroup>
      <section>
        <h2 className="legende mb-2 text-muted-foreground">{t("settings.about.group.local_data")}</h2>
        <p className="corps max-w-[30rem] text-muted-foreground">{t("settings.about.local_data.body")}</p>
      </section>
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { ShieldCheckIcon, ShieldQuestionMarkIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { FileVaultStatus } from "@/bindings";
import { type MessageKey, t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { commands, unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import iconDark from "../../../../brand/icon/preview/harvey-icon-dark-1024.png";
import iconLight from "../../../../brand/icon/preview/harvey-icon-default-1024.png";
import { showsErrorBlock, useReportMaintenanceRead } from "../loading";
import { ROW_BASE, SettingGroup } from "../SettingGroup";

/** The `settings_about` result, read once per visit. */
const aboutQueryKey = ["settings-about"] as const;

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

const FILEVAULT = {
  active: { Icon: ShieldCheckIcon, className: "text-statut-succes" },
  inactive: { Icon: TriangleAlertIcon, className: "text-statut-attention" },
  unknown: { Icon: ShieldQuestionMarkIcon, className: "text-texte-secondaire" },
} as const;

/** `{path}` set in `corps-fort`, one unbreakable run (ux §6). */
function withPath(key: MessageKey): ReactNode {
  const [before, after = ""] = t(key).split("{path}");
  return (
    <>
      {before}
      <strong className="corps-fort">{t("settings.about.filevault.path")}</strong>
      {after}
    </>
  );
}

/** « Chiffrement du disque » (#46 ux §6): the FileVault status as a word and an icon, and a line under the row. */
function FileVaultGroup({ status }: { status: FileVaultStatus | undefined }) {
  const labelId = useId();
  const valueId = useId();
  const hintId = useId();
  const look = status ? FILEVAULT[status] : null;
  return (
    <SettingGroup title={t("settings.about.filevault.title")}>
      {/* biome-ignore lint/a11y/useSemanticElements: one read-only row, named by its label and value (ux §6). */}
      <div role="group" aria-labelledby={`${labelId} ${valueId}`} aria-describedby={status ? hintId : undefined}>
        <div className={cn(ROW_BASE, "justify-between")}>
          <span id={labelId} className="corps-fort text-foreground">
            {t("settings.about.filevault.label")}
          </span>
          <span id={valueId} className="corps flex items-center gap-1.5 text-foreground">
            {look && status ? (
              <>
                <look.Icon className={cn(ICON, look.className)} strokeWidth={1.5} aria-hidden="true" />
                {t(`settings.about.filevault.${status}`)}
              </>
            ) : (
              <Bar />
            )}
          </span>
        </div>
        {status && (
          <p id={hintId} className="corps px-4 pb-3 text-muted-foreground">
            {withPath(`settings.about.filevault.${status}.hint`)}
          </p>
        )}
      </div>
    </SettingGroup>
  );
}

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
      <section className="mb-6">
        <h2 className="legende mb-2 text-muted-foreground">{t("settings.about.group.local_data")}</h2>
        <p className="corps max-w-[30rem] text-muted-foreground">{t("settings.about.local_data.body")}</p>
      </section>
      <FileVaultGroup status={data?.filevault} />
    </div>
  );
}

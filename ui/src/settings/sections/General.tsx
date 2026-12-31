import { useCallback } from "react";
import type { FirmProfilePatch_Deserialize as FirmProfilePatch } from "@/bindings";
import { Switch } from "@/components/ui/switch";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { type MessageKey, t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { FirmProfileForm, GROUP_CARD, GROUP_TITLE } from "../firm/FirmProfileForm";
import { useFirmProfile, useSaveFirmProfile } from "../firm/useFirmProfile";
import { showsErrorBlock, useReportMaintenanceRead } from "../loading";
import { SettingRow } from "../SettingRow";

const SKELETON_GROUPS: readonly [MessageKey, number][] = [
  ["settings.general.group.firm", 2],
  ["settings.general.group.address", 4],
  ["settings.general.group.identifiers", 3],
];

/** The three cards while the profile loads, with their real titles and as many field bars as fields (ux §6.8). */
function GeneralSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <span className="sr-only">{t("settings.a11y.loading")}</span>
      {SKELETON_GROUPS.map(([title, count]) => (
        <section key={title} className="flex flex-col gap-2">
          <h2 className={GROUP_TITLE}>{t(title)}</h2>
          <div aria-hidden="true" className={cn("flex flex-col gap-4", GROUP_CARD)}>
            {Array.from({ length: count }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static bars, never reordered.
              <div key={i} className="flex flex-col gap-1">
                <div className="h-3 w-24 rounded-(--rayon-petit) bg-surface-separateur motion-safe:animate-pulse" />
                <div className="h-9 w-full rounded-(--rayon-petit) bg-surface-separateur motion-safe:animate-pulse" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** What the person pages collect (#58): the optional identity fields are off by default. */
function ContactsGroup() {
  return (
    <SettingGroup title={t("settings.general.group.contacts")} spaced={false}>
      <SettingRow
        settingKey="contacts.person_identity_fields_enabled"
        label={t("settings.contacts.identity.label")}
        help={t("settings.contacts.identity.help")}
        controlKind="toggle"
      >
        {({ id, value, onChange, disabled, describedBy }) => (
          <Switch
            id={id}
            checked={value}
            onCheckedChange={onChange}
            disabled={disabled}
            aria-describedby={describedBy}
          />
        )}
      </SettingRow>
    </SettingGroup>
  );
}

/** Settings › Général: the firm's identity, autosaved field by field (spec decisions 7–9), then the contacts. */
export function General() {
  const maintenance = useMaintenanceContext();
  // Only a first read failure shows the error block: a failed refetch keeps the form, and what the user typed in it.
  const query = useFirmProfile({
    throwOnError: (error, q) => showsErrorBlock(error) && q.state.data === undefined,
  });
  const save = useSaveFirmProfile();
  useReportMaintenanceRead(query.error);
  const { markActive } = maintenance;

  const onSave = useCallback(
    (patch: FirmProfilePatch) =>
      save(patch).catch((err: unknown) => {
        // A write refused by maintenance raises the banner before the event comes.
        if (err instanceof IpcError && err.error.kind === "maintenance") markActive();
        throw err;
      }),
    [save, markActive],
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="corps text-texte-secondaire">{t("settings.general.intro")}</p>
      <div className="flex flex-col gap-6">
        {query.data ? (
          <FirmProfileForm variant="settings" profile={query.data} onSave={onSave} disabled={maintenance.active} />
        ) : (
          <GeneralSkeleton />
        )}
        <ContactsGroup />
      </div>
    </div>
  );
}

import { ShieldCheckIcon, ShieldQuestionMarkIcon, TriangleAlertIcon } from "lucide-react";
import { useId } from "react";
import type { FileVaultStatus } from "@/bindings";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import iconDark from "../../../../../brand/icon/preview/harvey-icon-dark-1024.png";
import iconLight from "../../../../../brand/icon/preview/harvey-icon-default-1024.png";
import { withPath } from "../FileVaultText";
import { registerOnboardingStep, type StepProps } from "../registry";

const ICON_20 = "size-[1.25rem] shrink-0";

const VARIANT = {
  active: { Icon: ShieldCheckIcon, icon: "text-statut-succes", box: "" },
  inactive: {
    Icon: TriangleAlertIcon,
    icon: "text-statut-attention",
    box: "rounded-(--rayon-moyen) border border-statut-attention bg-statut-attention-fond p-4",
  },
  unknown: {
    Icon: ShieldQuestionMarkIcon,
    icon: "text-texte-secondaire",
    box: "rounded-(--rayon-moyen) border border-surface-bordure bg-surface-surface p-4",
  },
} as const;

/** FileVault in three variants (ux §3.2): never a live region, never a blocker; the path is text, not a link. */
export function FileVaultNotice({ status }: { status: FileVaultStatus }) {
  const titleId = useId();
  const { Icon, icon, box } = VARIANT[status];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group (ux §3.2); it holds no control.
    <div role="group" aria-labelledby={titleId} className={cn("flex w-full gap-3 text-start", box)}>
      <Icon className={cn(ICON_20, icon)} strokeWidth={1.5} aria-hidden="true" />
      <div className="flex flex-col gap-0.5">
        <p id={titleId} className="corps-fort text-texte-principal">
          {status === "inactive" && <span className="sr-only">{t("onboarding.filevault.inactive.prefix")}</span>}
          {t(`onboarding.filevault.${status}.title`)}
        </p>
        <p className="corps text-texte-principal">
          {status === "active"
            ? t("onboarding.filevault.active.body")
            : withPath(`onboarding.filevault.${status}.body`)}
        </p>
      </div>
    </div>
  );
}

/** Bienvenue (ux §3): the brand icon, the promise and FileVault. The only centred step. */
function Welcome({ state, Heading }: StepProps) {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <div className="flex flex-col items-center gap-4">
        <img src={iconLight} alt="" width={96} height={96} className="size-24 dark:hidden" />
        <img src={iconDark} alt="" width={96} height={96} className="hidden size-24 dark:block" />
        <div className="flex flex-col gap-2">
          <Heading>{t("onboarding.welcome.title")}</Heading>
          <p className="corps text-texte-secondaire">
            <strong className="corps-fort">{t("onboarding.welcome.promise")}</strong> {t("onboarding.welcome.body")}
          </p>
        </div>
      </div>
      <FileVaultNotice status={state.filevault} />
      <p className="corps text-texte-secondaire">{t("onboarding.welcome.next")}</p>
    </div>
  );
}

registerOnboardingStep({
  id: "welcome",
  labelKey: "onboarding.step.welcome.label",
  enterSubmits: true,
  component: Welcome,
});

import { ShieldCheckIcon, ShieldQuestionMarkIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { FileVaultStatus } from "@/bindings";
import { type MessageKey, t } from "@/i18n";

/** The attention box (`--statut-attention` tint): the FileVault warnings and the conflict slot. The caller pads it. */
export const ATTENTION_BOX = "rounded-(--rayon-moyen) border border-statut-attention bg-statut-attention-fond";

/** The icon and its tone per FileVault status (#46): the shape differs, so colour is never the only signal. */
export const FILEVAULT_LOOK = {
  active: { Icon: ShieldCheckIcon, tone: "text-statut-succes" },
  inactive: { Icon: TriangleAlertIcon, tone: "text-statut-attention" },
  unknown: { Icon: ShieldQuestionMarkIcon, tone: "text-texte-secondaire" },
} as const satisfies Record<FileVaultStatus, unknown>;

/** A sentence with `{path}` replaced by the System Settings path (`pathKey`) in `corps-fort`, one unbreakable run. */
export function withPath(key: MessageKey, pathKey: MessageKey): ReactNode {
  const [before, after = ""] = t(key).split("{path}");
  return (
    <>
      {before}
      <strong className="corps-fort">{t(pathKey)}</strong>
      {after}
    </>
  );
}

import type { ReactNode } from "react";
import { type MessageKey, t } from "@/i18n";

/** The attention box (README « Welcome » inactive, « Done » FileVault row): the caller adds its padding. */
export const ATTENTION_BOX = "rounded-(--rayon-moyen) border border-statut-attention bg-statut-attention-fond";

/** A sentence with `{path}` replaced by the System Settings path in `corps-fort` (one unbreakable run, ux §3.2). */
export function withPath(key: MessageKey, pathKey: MessageKey = "onboarding.filevault.path"): ReactNode {
  const [before, after = ""] = t(key).split("{path}");
  return (
    <>
      {before}
      <strong className="corps-fort">{t(pathKey)}</strong>
      {after}
    </>
  );
}

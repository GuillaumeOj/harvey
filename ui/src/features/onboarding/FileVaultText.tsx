import type { ReactNode } from "react";
import { type MessageKey, t } from "@/i18n";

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

/**
 * The conflict / deletion notice of an autosaved editor (ux-notes #52 §3–§4, ui-notes « Notice »): the #50 callout
 * box in three tones. `rebased` is informational and goes after 10 s (paused while hovered or focused); `reloaded` and
 * `deleted` offer « Copier ma version » and stay until `×`. Announced through its own hidden regions (polite, and
 * assertive for `deleted` only); the box itself is a `group`, never an alert. Never any document content.
 */
import { Check, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ON_TINT_SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { ON_TINT_ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { harveyFr } from "../locale/fr";
import { useLiveRegion } from "./live-region";
import type { AutosaveNoticeState } from "./session";

export const REBASED_VISIBLE_MS = 10_000;
export const COPIED_VISIBLE_MS = 3000;

const text = harveyFr.autosave.notice;
const said = harveyFr.autosave.announcements;

const TONES = {
  rebased: { variant: "info", icon: <Info aria-hidden="true" size={16} />, message: text.rebased },
  reloaded: { variant: "warning", icon: <TriangleAlert aria-hidden="true" size={16} />, message: text.reloaded },
  deleted: { variant: "error", icon: <CircleX aria-hidden="true" size={16} />, message: text.deleted },
} as const;

export type AutosaveNoticeProps = {
  notice: AutosaveNoticeState;
  /** `copyLocalVersion` of the hook: true when copied. */
  onCopy: () => Promise<boolean>;
  /** `dismissNotice` of the hook. `focus: false` when the notice goes by itself (it never takes the focus). */
  onDismiss: (options?: { focus?: boolean }) => void;
};

export function AutosaveNotice({ notice, onCopy, onDismiss }: AutosaveNoticeProps) {
  const polite = useLiveRegion<HTMLDivElement>();
  const assertive = useLiveRegion<HTMLDivElement>();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [paused, setPaused] = useState({ hover: false, focus: false });
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  // A new notice: announce it, reset the copy state.
  useEffect(() => {
    setCopy("idle");
    if (!notice) return;
    if (notice.kind === "deleted") assertive.announce(said.deleted);
    else polite.announce(said[notice.kind]);
  }, [notice, polite.announce, assertive.announce]);

  // « Copié » for 3 s.
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("idle"), COPIED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [copy]);

  // `rebased` goes by itself after 10 s, unless hovered or focused (the wait restarts afterwards).
  const held = paused.hover || paused.focus;
  useEffect(() => {
    if (notice?.kind !== "rebased" || held) return;
    const timer = setTimeout(() => onDismissRef.current({ focus: false }), REBASED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notice, held]);

  const handleCopy = async () => {
    setCopy("idle");
    const ok = await onCopy();
    setCopy(ok ? "copied" : "failed");
    polite.announce(ok ? said.copied : said.copyFailed);
  };

  const tone = notice ? TONES[notice.kind] : null;
  return (
    <>
      {notice && tone && (
        // biome-ignore lint/a11y/useSemanticElements: a `fieldset` is for form controls; ux-notes asks for a labelled group.
        <div
          role="group"
          aria-label={text.groupLabel}
          className="harvey-autosave-notice"
          data-variant={tone.variant}
          data-actions={notice.kind === "rebased" ? undefined : ""}
          onMouseEnter={() => setPaused((p) => ({ ...p, hover: true }))}
          onMouseLeave={() => setPaused((p) => ({ ...p, hover: false }))}
          onFocus={() => setPaused((p) => ({ ...p, focus: true }))}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setPaused((p) => ({ ...p, focus: false }));
          }}
        >
          <span className="harvey-autosave-notice-icon">{tone.icon}</span>
          <div className="harvey-autosave-notice-body">
            <p>{tone.message}</p>
            {copy === "failed" && (
              <p className="harvey-autosave-notice-error">
                <CircleX aria-hidden="true" size={14} />
                <span>{text.copyFailed}</span>
              </p>
            )}
          </div>
          <div className="harvey-autosave-notice-actions">
            {notice.kind !== "rebased" && (
              <button
                type="button"
                className={cn(ON_TINT_SECONDARY_BUTTON, "harvey-autosave-copy")}
                data-copied={copy === "copied" || undefined}
                onClick={() => void handleCopy()}
              >
                {/* Both labels share one grid cell: the button keeps the width of the longer one (no reflow). */}
                <span
                  className="harvey-autosave-copy-label"
                  data-active={copy !== "copied" || undefined}
                  aria-hidden={copy === "copied" || undefined}
                >
                  {text.copy}
                </span>
                <span
                  className="harvey-autosave-copy-label"
                  data-active={copy === "copied" || undefined}
                  aria-hidden={copy !== "copied" || undefined}
                >
                  <Check aria-hidden="true" size={16} />
                  {text.copied}
                </span>
              </button>
            )}
            <button type="button" className={ON_TINT_ICON_BUTTON} aria-label={text.close} onClick={() => onDismiss()}>
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        </div>
      )}
      <div ref={polite.ref} className="harvey-announcer" role="status" aria-live="polite" aria-atomic="true" />
      <div ref={assertive.ref} className="harvey-announcer" aria-live="assertive" aria-atomic="true" />
    </>
  );
}

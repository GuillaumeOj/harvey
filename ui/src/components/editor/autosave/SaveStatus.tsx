/**
 * The autosave status line (ux-notes #52 §1, ui-notes « Save status »): one reserved 16 px slot, icon + `etiquette`
 * text, never colour alone. It owns the display timers — « Enregistrement… » only after 300 ms in flight and then for
 * ≥ 600 ms, « Enregistré » fading after 3 s, « Conflit résolu » after 5 s — and the polite announcements (entering
 * offline / failed, back to saved after an outage). Not interactive, not a live region itself.
 */
import { Check, CloudOff, GitMerge, LoaderCircle, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { harveyFr } from "../locale/fr";
import { NOTICE_FADE_MS } from "../PasteNotice";
import { useLiveRegion } from "./live-region";
import type { AutosaveStatus } from "./session";

export const SAVING_DELAY_MS = 300;
export const SAVING_MIN_MS = 600;
export const SAVED_VISIBLE_MS = 3000;
export const RESOLVED_VISIBLE_MS = 5000;

const text = harveyFr.autosave.status;
const said = harveyFr.autosave.announcements;

const ICONS: Record<Exclude<AutosaveStatus, "idle">, ReactNode> = {
  saving: <LoaderCircle aria-hidden="true" size={14} strokeWidth={1.5} className="harvey-save-status-spin" />,
  saved: <Check aria-hidden="true" size={14} strokeWidth={1.5} />,
  offline: <CloudOff aria-hidden="true" size={14} strokeWidth={1.5} />,
  conflict_resolved: <GitMerge aria-hidden="true" size={14} strokeWidth={1.5} />,
  failed: <TriangleAlert aria-hidden="true" size={14} strokeWidth={1.5} />,
};

/** How long a state stays before it fades to empty; `undefined` = until the status changes. */
const VISIBLE_MS: Partial<Record<AutosaveStatus, number>> = {
  saved: SAVED_VISIBLE_MS,
  conflict_resolved: RESOLVED_VISIBLE_MS,
};

export function SaveStatus({ status }: { status: AutosaveStatus }) {
  // `shown.seq` restarts the fade when the same state is shown again (two saves in a row).
  const [shown, setShown] = useState<{ state: AutosaveStatus; seq: number }>({ state: "idle", seq: 0 });
  const [fading, setFading] = useState(false);
  const savingSince = useRef<number | null>(null);
  const shownState = useRef<AutosaveStatus>("idle");
  const { ref: regionRef, announce } = useLiveRegion<HTMLDivElement>();

  // What the slot shows for `status` (anti-flicker rules).
  useEffect(() => {
    const show = (state: AutosaveStatus) => {
      savingSince.current = state === "saving" ? Date.now() : null;
      shownState.current = state;
      setFading(false);
      setShown((prev) => ({ state, seq: prev.seq + 1 }));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (status === "saving") {
      if (shownState.current !== "saving") timer = setTimeout(() => show("saving"), SAVING_DELAY_MS);
    } else if (shownState.current === "saving" && savingSince.current !== null) {
      const wait = SAVING_MIN_MS - (Date.now() - savingSince.current);
      if (wait > 0) timer = setTimeout(() => show(status), wait);
      else show(status);
    } else {
      show(status);
    }
    return () => clearTimeout(timer);
  }, [status]);

  // Quiet states fade to empty.
  useEffect(() => {
    const visible = VISIBLE_MS[shown.state];
    if (visible === undefined || shown.seq === 0) return;
    const fade = setTimeout(() => setFading(true), visible);
    const done = setTimeout(() => {
      shownState.current = "idle";
      setFading(false);
      setShown((prev) => ({ state: "idle", seq: prev.seq + 1 }));
    }, visible + NOTICE_FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
    };
  }, [shown]);

  // Announcements (ux-notes §4): once per outage, and « Enregistré. » only when it ends.
  const previous = useRef<AutosaveStatus>(status);
  const outage = useRef(false);
  useEffect(() => {
    const prev = previous.current;
    previous.current = status;
    if (status === prev) return;
    if (status === "offline") {
      outage.current = true;
      announce(said.offline);
    } else if (status === "failed") {
      outage.current = true;
      announce(said.failed);
    } else if ((status === "saved" || status === "conflict_resolved") && outage.current) {
      outage.current = false;
      announce(said.saved);
    } else if (status === "idle") {
      outage.current = false;
    }
  }, [status, announce]);

  const state = shown.state;
  return (
    <div className="harvey-save-status" data-state={state} data-fading={fading || undefined}>
      {state !== "idle" && (
        <span className="harvey-save-status-label">
          {ICONS[state]}
          <span>{text[state]}</span>
        </span>
      )}
      <div ref={regionRef} className="harvey-announcer" role="status" aria-live="polite" aria-atomic="true" />
    </div>
  );
}

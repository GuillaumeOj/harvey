import { useEffect, useRef } from "react";
import { useAnnounce } from "@/components/ui-kit/announce";
import { t } from "@/i18n";
import type { PreviewView } from "./model";

/** The preview is announced once the values were left alone this long. */
export const ANNOUNCE_AFTER_MS = 1000;

function messageOf(view: PreviewView): string {
  switch (view.kind) {
    case "reference":
      return t("settings.numbering.preview.announce", { reference: view.reference });
    case "invalid":
      return view.messages.join(" ");
    case "area":
      return view.message;
    case "failed":
      return t("settings.numbering.preview.failed");
  }
}

/**
 * Tells VoiceOver about the preview after a change of the user's (`edits` counts them): the reference each time, an
 * error or a warning only when it is another one. Never on the first load. A warning that appears by itself, such as
 * a code removed in Listes de choix, is told too.
 */
export function usePreviewAnnouncement(
  view: PreviewView | null,
  { settled, edits }: { settled: boolean; edits: number },
): void {
  const announce = useAnnounce();
  const kind = view?.kind;
  const message = view && messageOf(view);
  const told = useRef<{ edits: number; message: string } | null>(null);
  useEffect(() => {
    if (!settled || !kind || !message) return;
    const before = told.current;
    const byUser = edits !== (before?.edits ?? 0);
    const other = message !== before?.message;
    if (before && (kind === "reference" ? byUser : other && (byUser || kind === "area"))) {
      const timer = setTimeout(() => {
        told.current = { edits, message };
        announce(message);
      }, ANNOUNCE_AFTER_MS);
      return () => clearTimeout(timer);
    }
    told.current = { edits, message };
  }, [settled, kind, message, edits, announce]);
}

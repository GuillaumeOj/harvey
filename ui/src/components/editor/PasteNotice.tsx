/**
 * The discreet notice under the editor after a paste removed something (spec §3.19, ux-notes §9): a `role="status"`
 * line that stays 6 s, then fades over `--duree`, or goes on the next edit. It carries the notice text only, never
 * document content.
 */
import { Info } from "lucide-react";
import { useEffect, useState } from "react";

export const NOTICE_VISIBLE_MS = 6000;

export function PasteNotice({ text, onDone }: { text: string | null; onDone: () => void }) {
  const [fading, setFading] = useState(false);

  // A new paste (new `text` object identity is not available for strings: the parent clears first) restarts the timer.
  useEffect(() => {
    setFading(false);
    if (!text) return;
    const timer = setTimeout(() => setFading(true), NOTICE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  return (
    <div
      className="harvey-notice"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-fading={fading || undefined}
    >
      {text && (
        <p onTransitionEnd={() => fading && onDone()}>
          <Info aria-hidden="true" size={16} />
          <span>{text}</span>
        </p>
      )}
    </div>
  );
}

/**
 * The discreet notice under the editor after a paste removed something (spec §3.19, ux-notes §9): a `role="status"`
 * line that stays 6 s, then fades over `--duree`, or goes on the next edit. It carries the notice text only, never
 * document content.
 */
import { Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const NOTICE_VISIBLE_MS = 6000;
/** Longer than the fade (`--duree`, 150 ms; 0 ms under reduced motion): the notice is removed this long after it starts to fade. */
export const NOTICE_FADE_MS = 300;

/** `notice` is an object so that the same text twice in a row is still a new notice (it restarts the timers). */
export function PasteNotice({ notice, onDone }: { notice: { text: string } | null; onDone: () => void }) {
  const [fading, setFading] = useState(false);
  const text = notice?.text ?? null;
  // Read when the timer fires: a new `onDone` identity per render must not restart the timers.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    setFading(false);
    if (!notice) return;
    const fade = setTimeout(() => setFading(true), NOTICE_VISIBLE_MS);
    // Not `transitionend`: it never fires under reduced motion, and it does not reach a child of the faded element.
    const done = setTimeout(() => onDoneRef.current(), NOTICE_VISIBLE_MS + NOTICE_FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
    };
  }, [notice]);

  return (
    <div
      className="harvey-notice"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-fading={fading || undefined}
    >
      {text && (
        <p>
          <Info aria-hidden="true" size={16} />
          <span>{text}</span>
        </p>
      )}
    </div>
  );
}

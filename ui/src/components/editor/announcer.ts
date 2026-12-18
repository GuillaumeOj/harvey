/**
 * One visually hidden polite live region per editor (ux-notes §10). It carries short UI messages only (block type,
 * « Bloc déplacé… », the paste notice), never document content. The element is created and owned by the component;
 * this module only writes to it, so it is testable without React.
 */
export type Announcer = {
  /** Replaces the live region's text; the same message twice in a row is still announced. */
  announce: (message: string) => void;
  /** Cancels a pending write. */
  dispose: () => void;
};

export function createAnnouncer(region: HTMLElement): Announcer {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    announce(message) {
      if (timer !== undefined) clearTimeout(timer);
      // Emptying first, then writing on the next tick, makes screen readers read an identical repeated message.
      region.textContent = "";
      timer = setTimeout(() => {
        timer = undefined;
        region.textContent = message;
      }, 50);
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

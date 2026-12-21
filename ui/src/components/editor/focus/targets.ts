/**
 * The mounted `FocusMode`s of the window, oldest first (spec decision 3). The shortcut registry runs only the most
 * recently registered `page` handler of `focus_mode`, so every `FocusMode` registers one that picks its target here:
 * the one that is on, else the one containing the focus, else the first mounted.
 */
export type FocusTarget = {
  root: () => HTMLElement | null;
  active: () => boolean;
  toggle: () => void;
};

const mounted: FocusTarget[] = [];

/** Adds `target` to the list; returns its removal. */
export function addFocusTarget(target: FocusTarget): () => void {
  mounted.push(target);
  return () => {
    const at = mounted.indexOf(target);
    if (at >= 0) mounted.splice(at, 1);
  };
}

/** The `FocusMode` that `⇧⌘↩` acts on, if any is mounted. */
export function pickFocusTarget(focused: Element | null = document.activeElement): FocusTarget | undefined {
  return (
    mounted.find((target) => target.active()) ??
    mounted.find((target) => {
      const root = target.root();
      return root !== null && focused !== null && root.contains(focused);
    }) ??
    mounted[0]
  );
}

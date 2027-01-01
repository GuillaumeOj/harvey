import { type KeyboardEvent, useState } from "react";

/**
 * One Tab stop for a row of buttons: the arrows, and `Début` and `Fin` with `edges`, move the focus only, and stop at
 * the ends. The stop is the focused button, or `home` while the focus is elsewhere.
 */
export function useRovingFocus({ home, vertical = false, edges = false }: RovingOptions) {
  const [focused, setFocused] = useState<number | null>(null);
  const stop = focused ?? home;
  return {
    groupProps: {
      onBlur: (event: React.FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const target = {
          ArrowLeft: index - 1,
          ArrowRight: index + 1,
          ...(vertical && { ArrowUp: index - 1, ArrowDown: index + 1 }),
          ...(edges && { Home: 0, End: items.length - 1 }),
        }[event.key];
        if (index < 0 || target === undefined) return;
        event.preventDefault();
        items[Math.min(Math.max(target, 0), items.length - 1)]?.focus();
      },
    },
    itemProps: (index: number) => ({
      tabIndex: index === stop ? 0 : -1,
      onFocus: () => setFocused(index),
    }),
  };
}

interface RovingOptions {
  home: number;
  /** `↑` and `↓` move too. */
  vertical?: boolean;
  edges?: boolean;
}

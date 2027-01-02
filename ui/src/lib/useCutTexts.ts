import { useState } from "react";

const isCut = (text: HTMLElement) => text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight;

/**
 * Which `[data-cut]` texts of a line are cut, by their value, measured when the line is pointed at or focused. The
 * handlers go on an element that holds them.
 */
export function useCutTexts() {
  // Joined: React then skips the render when a new measure finds the same texts.
  const [cut, setCut] = useState("");
  const measure = ({ currentTarget }: { currentTarget: HTMLElement }) =>
    setCut(
      [...currentTarget.querySelectorAll<HTMLElement>("[data-cut]")]
        .filter(isCut)
        .map((text) => text.dataset.cut)
        .join(" "),
    );
  return [cut.split(" "), { onPointerEnter: measure, onFocus: measure }] as const;
}

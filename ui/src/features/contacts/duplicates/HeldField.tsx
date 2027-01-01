import { Component, type ReactNode, type RefObject } from "react";
import type { DuplicateCandidate } from "@/lib/ipc";
import { focusedFieldAfter, scrollFieldBackTo } from "./scrollPanelIntoView";

interface HeldFieldProps {
  candidates: DuplicateCandidate[];
  /** Just before the panel, and always there. */
  regionRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

type Held = { field: Element; top: number } | null;

/**
 * Keeps the focused field where it is on screen when it is after the panel and the panel appears, changes size or goes.
 * A class, because only `getSnapshotBeforeUpdate` can measure the field before the page changes.
 */
export class HeldField extends Component<HeldFieldProps> {
  override getSnapshotBeforeUpdate(previous: HeldFieldProps): Held {
    const { candidates, regionRef, panelRef } = this.props;
    if (previous.candidates === candidates) return null;
    const before = panelRef.current ?? regionRef.current;
    const field = before && focusedFieldAfter(before);
    return field && { field, top: field.getBoundingClientRect().top };
  }

  override componentDidUpdate(_props: HeldFieldProps, _state: unknown, held: Held) {
    if (held?.field.isConnected) scrollFieldBackTo(held.field, held.top);
  }

  override render() {
    return this.props.children;
  }
}

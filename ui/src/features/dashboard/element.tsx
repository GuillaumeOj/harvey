import {
  Component,
  createContext,
  type FocusEvent,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Dashboard } from "@/bindings";
import type { AnyCardDef } from "./registry";

/** Precedence Error > Loading > Empty > Content (dashboard-ux.md §5.2). */
export type ElementState = "loading" | "error" | "empty" | "content";

export interface DashboardContextValue {
  /** Refetches `["dashboard"]`; resolves with the fresh payload, or `undefined` when it failed. */
  refetch: () => Promise<Dashboard | undefined>;
  /** Focuses the page `h1`. */
  focusTitle: () => void;
}

export const DashboardContext = createContext<DashboardContextValue | null>(null);

function useDashboardContext(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("dashboard element outside DashboardPage");
  return ctx;
}

/** The « Réessayer » of an element: aria-disabled (never `disabled`) while its refetch is pending. */
export interface RetryProps {
  pending: boolean;
  onRetry: () => void;
}

/** Catches a throwing section component, so only its own element turns to Error. */
class ElementBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.onError();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Tracks whether keyboard focus is inside an element, including when the focused node is removed (no `blur` then,
 * or a `blur` whose target is gone): `inside` stays true, so the owner can move focus somewhere sensible.
 */
export function useFocusWithin() {
  const inside = useRef(false);
  const onFocus = useCallback(() => {
    inside.current = true;
  }, []);
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node) {
      if (!e.currentTarget.contains(next)) inside.current = false;
      return;
    }
    const target = e.target;
    queueMicrotask(() => {
      if (target.isConnected) inside.current = false;
    });
  }, []);
  return { inside, handlers: { onFocus, onBlur } };
}

/** What a region chrome needs to draw one element. */
export interface ElementView {
  def: AnyCardDef;
  state: ElementState;
  /** The section component inside its error boundary (state `content` only). */
  content: ReactNode;
  retry: RetryProps;
}

/**
 * One registered element: resolves its state from the payload, wraps its component in an error boundary and runs
 * the « Réessayer » rules (§5.2, §13). `render` draws it in the region's chrome. Not rendered when the section is
 * `None` and not in `failed`.
 */
export function DashboardElement({
  def,
  data,
  render,
}: {
  def: AnyCardDef;
  data: Dashboard | undefined;
  render: (view: ElementView) => ReactNode;
}) {
  const ctx = useDashboardContext();
  const root = useRef<HTMLDivElement>(null);
  const focus = useFocusWithin();
  // The payload a component threw on: it stays in Error for that payload only, so new data (a successful refetch)
  // mounts a fresh boundary. `null` once « Réessayer » succeeded.
  const [crashedOn, setCrashedOn] = useState<Dashboard | undefined | null>(null);
  const [pending, setPending] = useState(false);
  const focusHeadingAfterRetry = useRef(false);

  const section = data ? def.select(data) : undefined;
  const state: ElementState =
    data === undefined
      ? "loading"
      : crashedOn === data || data.failed.includes(def.id)
        ? "error"
        : section != null && def.isEmpty?.(section)
          ? "empty"
          : "content";
  const previous = useRef(state);

  const onRetry = useCallback(() => {
    if (pending) return;
    setPending(true);
    void ctx.refetch().then((fresh) => {
      setPending(false);
      // Failure again, or the section still failed: nothing changes and focus stays on « Réessayer ».
      if (!fresh || fresh.failed.includes(def.id)) return;
      setCrashedOn(null);
      focusHeadingAfterRetry.current = true;
    });
  }, [ctx, def.id, pending]);

  useLayoutEffect(() => {
    const was = previous.current;
    previous.current = state;
    const el = root.current;
    // Entering Error with focus inside (the focused control just went away): focus moves to « Réessayer ».
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (state === "error" && was !== "error" && focus.inside.current && lost && el) {
      el.querySelector<HTMLElement>("[data-dashboard-retry]")?.focus();
    }
    // The refetch may resolve before its data renders: wait for the element to leave Error.
    if (!focusHeadingAfterRetry.current || state === "error") return;
    focusHeadingAfterRetry.current = false;
    // A chip changes shape on success, so focus goes to the page title; any other element to its own heading.
    if (def.region === "status") ctx.focusTitle();
    else el?.querySelector<HTMLElement>("h2, h3")?.focus();
  });

  if (data !== undefined && state !== "error" && section == null) return null;

  const content =
    state === "content" ? (
      <ElementBoundary onError={() => setCrashedOn(data)}>
        <def.component section={section} />
      </ElementBoundary>
    ) : null;

  return (
    <div ref={root} className="contents" data-dashboard-element={def.id} {...focus.handlers}>
      {render({ def, state, content, retry: { pending, onRetry } })}
    </div>
  );
}

/** Whether an element takes a place on the page: always while loading, then when present or failed. */
export function isPresent(def: AnyCardDef, data: Dashboard | undefined): boolean {
  return data === undefined || data.failed.includes(def.id) || def.select(data) != null;
}

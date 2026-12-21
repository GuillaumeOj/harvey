import {
  Component,
  createContext,
  type FocusEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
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
  /** On the « Réessayer » button: focus goes there when the element turns to Error under the keyboard. */
  buttonRef: RefObject<HTMLButtonElement | null>;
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
 * Tracks whether keyboard focus is inside `root`, including when the focused node is removed (no `blur` then, or a
 * `blur` whose target is gone): `inside` stays true, so the owner can move focus somewhere sensible. Focus landing
 * anywhere outside `root` (the page moving it to the `h1`, the user moving on) clears it.
 */
export function useFocusWithin(root: RefObject<HTMLElement | null>) {
  const inside = useRef(false);
  useEffect(() => {
    const onFocusIn = (e: globalThis.FocusEvent) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target))) inside.current = false;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [root]);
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
      // The window going inactive (another app, the settings window) keeps the focused node: `inside` holds, so a
      // node removed meanwhile still sends focus somewhere sensible when the window comes back.
      if (target.isConnected && document.hasFocus()) inside.current = false;
    });
  }, []);
  return { inside, handlers: { onFocus, onBlur } };
}

/** What a region chrome needs to draw one element. */
export interface ElementView {
  state: ElementState;
  /** The selected section; `undefined` while loading, `null` / `undefined` in Error. */
  section: unknown;
  /** The section component inside its error boundary (state `content` only). */
  content: ReactNode;
  retry: RetryProps;
}

/**
 * One registered element: resolves its state from the payload, wraps its component in an error boundary and runs
 * the « Réessayer » rules (§5.2, §13). `render` draws it in the region's chrome. `RegionElements` mounts only the
 * present ones.
 */
function DashboardElement({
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
  const retryButton = useRef<HTMLButtonElement>(null);
  const focus = useFocusWithin(root);
  // The payload a component threw on: it stays in Error for that payload only, so new data (a successful refetch)
  // mounts a fresh boundary. `null` once « Réessayer » brought back the same payload (structural sharing kept it).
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
      // A new payload leaves Error by itself once the page renders it; until then this element re-renders with the
      // old `data`, which must not remount the component it threw on. The same payload gets one more try now.
      setCrashedOn((crashed) => (crashed === fresh ? null : crashed));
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
    if (state === "error" && was !== "error" && focus.inside.current && lost) retryButton.current?.focus();
    // The refetch may resolve before its data renders: wait for the element to leave Error.
    if (!focusHeadingAfterRetry.current || state === "error") return;
    focusHeadingAfterRetry.current = false;
    // Only when focus is still on « Réessayer », or was lost with it: never pull it back from where the user went.
    if (!lost && active !== retryButton.current) return;
    // The element's heading; an element without one (a chip) sends focus to the page title.
    const heading = el?.querySelector<HTMLElement>("h2, h3");
    if (heading) heading.focus();
    else ctx.focusTitle();
  });

  const content =
    state === "content" ? (
      <ElementBoundary
        onError={() => {
          // Runs before this element's layout effect in the same commit: a component that throws again after a
          // successful « Réessayer » is a failure again, so focus goes back to « Réessayer », not to the heading.
          focusHeadingAfterRetry.current = false;
          setCrashedOn(data);
        }}
      >
        <def.component section={section} />
      </ElementBoundary>
    ) : null;

  return (
    <div ref={root} className="contents" data-dashboard-element={def.id} {...focus.handlers}>
      {render({ state, section, content, retry: { pending, onRetry, buttonRef: retryButton } })}
    </div>
  );
}

/** Whether an element takes a place on the page: always while loading, then when present or failed. */
function isPresent(def: AnyCardDef, data: Dashboard | undefined): boolean {
  return data === undefined || data.failed.includes(def.id) || def.select(data) != null;
}

/**
 * The elements of one region, each drawn by `render` in the region's chrome, inside `wrap` (the row, the strip, the
 * grid). Renders nothing when no element of the region is present, so an empty region leaves no gap.
 */
export function RegionElements({
  defs,
  data,
  wrap = (children) => children,
  render,
}: {
  defs: AnyCardDef[];
  data: Dashboard | undefined;
  wrap?: (children: ReactNode) => ReactNode;
  render: (def: AnyCardDef, view: ElementView) => ReactNode;
}) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return wrap(
    present.map((def) => <DashboardElement key={def.id} def={def} data={data} render={(view) => render(def, view)} />),
  );
}

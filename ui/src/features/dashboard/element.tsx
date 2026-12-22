import {
  Component,
  createContext,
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
 * Where focus went missing inside `root`. One document `focusin` listener records the node focused last inside
 * `root` (anything focused outside clears it). The returned check gives that node back when it has since been
 * removed and focus went with it (to `body`), so the caller can put focus somewhere sensible. A window going
 * inactive fires no `focusin`, so the node is kept for when it comes back.
 */
export function useLostFocus(root: RefObject<HTMLElement | null>): () => Element | null {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const onFocusIn = (e: globalThis.FocusEvent) => {
      last.current = e.target instanceof Element && root.current?.contains(e.target) ? e.target : null;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [root]);
  return useCallback(() => {
    const active = document.activeElement;
    const node = last.current;
    return node && !node.isConnected && (active === null || active === document.body) ? node : null;
  }, []);
}

/**
 * A self-fed element (`registerDashboardExtra`): it draws itself or nothing. A focused control of it that goes away
 * with it (« Masquer ») sends focus to the page title, as for the payload elements (§13); the page does not re-render
 * when only this element's query changes, so the check watches the element's DOM.
 */
export function ExtraElement({ id, children }: { id: string; children: ReactNode }) {
  const ctx = useDashboardContext();
  const root = useRef<HTMLDivElement>(null);
  const lostFocus = useLostFocus(root);
  const { focusTitle } = ctx;
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new MutationObserver(() => {
      if (lostFocus()) focusTitle();
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [lostFocus, focusTitle]);
  return (
    <div ref={root} className="contents" data-dashboard-element={id}>
      {/* A throwing extra hides itself (the registry's « hides on error »); it must not take the dashboard down. */}
      <ElementBoundary onError={() => console.warn(`dashboard: element ${id} failed`)}>{children}</ElementBoundary>
    </div>
  );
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
  const lostFocus = useLostFocus(root);
  // The payload a component threw on: it stays in Error for that payload only, so new data (a successful refetch)
  // mounts a fresh boundary. Cleared once « Réessayer » brought back the same payload (structural sharing kept it).
  const [crashedOn, setCrashedOn] = useState<Dashboard>();
  const [pending, setPending] = useState(false);
  // The « Réessayer » pressed: when it goes away with focus on it, the retry succeeded and focus moves to the heading.
  const retriedFrom = useRef<Element | null>(null);

  const section = data ? def.select(data) : undefined;
  const state: ElementState =
    data === undefined
      ? "loading"
      : crashedOn === data || data.failed.includes(def.id)
        ? "error"
        : section != null && def.isEmpty?.(section)
          ? "empty"
          : "content";

  const onRetry = useCallback(() => {
    if (pending) return;
    setPending(true);
    retriedFrom.current = retryButton.current;
    void ctx.refetch().then((fresh) => {
      setPending(false);
      // Failure again, or the section still failed: nothing changes and focus stays on « Réessayer ».
      if (!fresh || fresh.failed.includes(def.id)) return;
      // A new payload leaves Error by itself once the page renders it; until then this element re-renders with the
      // old `data`, which must not remount the component it threw on. The same payload gets one more try now.
      setCrashedOn((crashed) => (crashed === fresh ? undefined : crashed));
    });
  }, [ctx, def.id, pending]);

  useLayoutEffect(() => {
    const gone = lostFocus();
    if (!gone) return;
    // Focus was on a control of this element that just went away. Entering Error: to « Réessayer ».
    if (state === "error") {
      retryButton.current?.focus();
      return;
    }
    // « Réessayer » went away with focus on it: the retry succeeded. To the element's heading; an element without
    // one (a chip) sends focus to the page title. Any other control gone: the page puts focus on its `h1`.
    if (gone !== retriedFrom.current) return;
    retriedFrom.current = null;
    const heading = root.current?.querySelector<HTMLElement>("h2, h3");
    if (heading) heading.focus();
    else ctx.focusTitle();
  });

  const content =
    state === "content" ? (
      <ElementBoundary
        onError={() => {
          // Runs before this element's layout effect in the same commit: a component that throws again after a
          // successful « Réessayer » is a failure again, so focus goes back to « Réessayer », not to the heading.
          retriedFrom.current = null;
          setCrashedOn(data);
        }}
      >
        <def.component section={section} />
      </ElementBoundary>
    ) : null;

  return (
    <div ref={root} className="contents" data-dashboard-element={def.id}>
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

/**
 * What the « Glisser-déposer » panel shows (runbook § 4). The page counts the drags it sees, records the
 * `DataTransfer` types of the last drop and of the last cancelled file drop (types and a file count, never a name or a
 * path), and says whether the last drag of a block changed the document order.
 */
import { FILE_DROP_BLOCKED_EVENT, type FileDropBlocked } from "../editor/guards";

/** What a drop carried: the `DataTransfer` types and how many files (names are never read). */
export type DropRecord = FileDropBlocked;

export type DragSnapshot = {
  dragStarts: number;
  /** Drops that reached the page, anywhere in the window (a cancelled file drop counts as well). */
  drops: number;
  fileDropsBlocked: number;
  lastDrop: DropRecord | undefined;
  lastBlockedDrop: DropRecord | undefined;
  /** Whether the last drag started from a block handle changed the order of the blocks; undefined before any. */
  blockMoved: boolean | undefined;
};

export const NO_DRAGS: DragSnapshot = {
  dragStarts: 0,
  drops: 0,
  fileDropsBlocked: 0,
  lastDrop: undefined,
  lastBlockedDrop: undefined,
  blockMoved: undefined,
};

type BlockLike = { id: string; children?: readonly BlockLike[] };

/** Block ids in document order, nested ones included, each with its parent: a block moved into a list counts. */
export function blockOrder(blocks: readonly BlockLike[], parent = ""): string[] {
  return blocks.flatMap((block) => [
    `${parent}/${block.id}`,
    ...blockOrder(block.children ?? [], `${parent}/${block.id}`),
  ]);
}

function record(transfer: DataTransfer | null): DropRecord {
  return { types: Array.from(transfer?.types ?? []), files: transfer?.files?.length ?? 0 };
}

/**
 * Starts tracking drags around an editor. `view.dom` is the contenteditable; a drag started from the side menu (the
 * block handle ⋮⋮) starts outside it, a text drag inside it. Returns the function that stops it.
 *
 * The order of the blocks is read at `dragstart` and again just after the `drop` (a task later, once the editor has
 * applied it). A drag that ends with no drop at all is « not moved »: that is what WebKit does when nothing accepted it.
 */
export function attachDragTracking(
  view: { dom: HTMLElement },
  getBlockOrder: () => string[],
  onChange: (snapshot: DragSnapshot) => void,
): () => void {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  if (!win) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  const container = view.dom.closest(".bn-container") ?? view.dom;
  let state = NO_DRAGS;
  let orderBefore: string[] | undefined;
  const update = (change: Partial<DragSnapshot>) => {
    state = { ...state, ...change };
    onChange(state);
  };
  const settleBlockDrag = () => {
    if (!orderBefore) return;
    const before = orderBefore;
    orderBefore = undefined;
    const after = getBlockOrder();
    update({ blockMoved: before.length !== after.length || before.some((id, i) => id !== after[i]) });
  };

  container.addEventListener(
    "dragstart",
    (event) => {
      const fromBlockHandle = event.target instanceof Node && !view.dom.contains(event.target);
      orderBefore = fromBlockHandle ? getBlockOrder() : undefined;
      update({ dragStarts: state.dragStarts + 1 });
    },
    { signal },
  );
  win.addEventListener(
    "drop",
    (event) => {
      update({ drops: state.drops + 1, lastDrop: record(event.dataTransfer) });
      if (orderBefore) setTimeout(settleBlockDrag, 0);
    },
    { capture: true, signal },
  );
  // `dragend` comes after `drop` when there was one: the task above has then run and `orderBefore` is cleared.
  win.addEventListener("dragend", () => setTimeout(settleBlockDrag, 0), { capture: true, signal });
  doc.addEventListener(
    FILE_DROP_BLOCKED_EVENT,
    (event) => {
      const detail = (event as CustomEvent<FileDropBlocked>).detail;
      update({ fileDropsBlocked: state.fileDropsBlocked + 1, lastBlockedDrop: detail });
    },
    { signal },
  );
  return () => controller.abort();
}

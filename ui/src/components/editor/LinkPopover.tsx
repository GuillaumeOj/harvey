/**
 * The link popover (ux-notes §5, ui-notes « Link popover »): create (`⌘K` or the toolbar's Lien button), edit (caret in
 * a link: URL, Ouvrir, modify, Supprimer le lien) and the error « Lien non autorisé ». Non-modal `role="dialog"` named
 * « Lien », anchored under the link (above when there is no room). It replaces BlockNote's own link UI, which cannot
 * show the error nor the Harvey rules (`link-edit.ts`).
 */
import { ShowSelectionExtension } from "@blocknote/core/extensions";
import { useBlockNoteEditor } from "@blocknote/react";
import { AlertCircle, ExternalLink, Link as LinkIcon, Pencil, Unlink } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { openLink } from "@/lib/open-link";
import { ANNOUNCE_EVENT } from "./blocks/callout";
import { changeLink, createLink, type LinkAt, linkAt, normaliseLinkInput, removeLink } from "./link-edit";
import { harveyFr } from "./locale/fr";
import type { HarveyEditor } from "./schema";
import { isKey } from "./shortcut-scope";

/** Dispatched on the editor DOM by the toolbar's Lien button. */
export const LINK_CREATE_EVENT = "harvey:link-create";

type State = { mode: "create" } | { mode: "edit"; range: LinkAt };
type Position = { top: number; left: number; above: boolean };

const POPOVER_HEIGHT = 96;
const SHOW_SELECTION_KEY = "harvey-link-popover";
const GAP = 8;

export function LinkPopover() {
  const editor = useBlockNoteEditor() as unknown as HarveyEditor;
  const [state, setState] = useState<State | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  const [position, setPosition] = useState<Position>({ top: 0, left: 0, above: false });
  const dismissed = useRef<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const base = useId();
  const errorId = `${base}-error`;
  const hintId = `${base}-hint`;

  const announce = useCallback(
    (message: string) =>
      editor.prosemirrorView?.dom.dispatchEvent(
        new CustomEvent(ANNOUNCE_EVENT, { bubbles: true, detail: { message } }),
      ),
    [editor],
  );

  const place = useCallback(() => {
    const view = editor.prosemirrorView;
    if (!view) return;
    try {
      const { from, to } = view.state.selection;
      const start = view.coordsAtPos(from);
      const end = view.coordsAtPos(to);
      const above = end.bottom + GAP + POPOVER_HEIGHT > window.innerHeight && start.top - GAP - POPOVER_HEIGHT > 0;
      setPosition({ top: above ? start.top - GAP : end.bottom + GAP, left: start.left, above });
    } catch {
      // No layout (tests): keep the last position.
    }
  }, [editor]);

  const close = useCallback(
    (refocus: boolean) => {
      setState(null);
      setError(false);
      if (refocus) editor.focus();
    },
    [editor],
  );

  const openCreate = useCallback(() => {
    // A code block holds no marks: applying would insert the URL as code text instead of a link.
    if (editor.prosemirrorState.selection.$from.parent.type.spec.code) return;
    const at = linkAt(editor);
    place();
    setError(false);
    setValue(at?.href ?? "");
    setState(at ? { mode: "edit", range: at } : { mode: "create" });
    // Asked for (⌘K, the Lien button): the field takes the focus once rendered, in edit mode too, so the keyboard
    // reaches the URL, Ouvrir and Supprimer (ux-notes §5). Only the caret entering a link leaves it in the text.
    queueMicrotask(() => input.current?.focus());
  }, [editor, place]);

  // ⌘K / the Lien button open it; the caret entering a link opens it in edit mode.
  useEffect(() => {
    const dom = editor.prosemirrorView?.dom;
    const root = dom?.closest<HTMLElement>("[data-harvey-editor]");
    if (!dom || !root) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isKey(event, "k") || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (!(event.target instanceof Node) || !dom.contains(event.target)) return;
      // BlockNote's own ⌘K UI is off: this one is the link UI. The global ⌘K (#40) never sees it (isInsideEditor).
      event.preventDefault();
      event.stopPropagation();
      openCreate();
    };
    root.addEventListener("keydown", onKey, true);
    dom.addEventListener(LINK_CREATE_EVENT, openCreate);
    const unsubscribe = editor.onSelectionChange(() => {
      // Create mode ends when the user goes back to the text (a click or arrow key in the focused editor): the popover
      // would otherwise stay anchored to the old selection and apply the link to wherever the caret is now.
      if (editor.prosemirrorView?.hasFocus()) setState((current) => (current?.mode === "create" ? null : current));
      const at = linkAt(editor);
      const selection = editor.prosemirrorState.selection;
      if (!at || !selection.empty) {
        dismissed.current = null;
        setState((current) => (current?.mode === "edit" ? null : current));
        return;
      }
      if (dismissed.current === at.from || !editor.prosemirrorView?.hasFocus()) return;
      place();
      setValue(at.href);
      setError(false);
      setState((current) => (current?.mode === "create" ? current : { mode: "edit", range: at }));
    });
    return () => {
      root.removeEventListener("keydown", onKey, true);
      dom.removeEventListener(LINK_CREATE_EVENT, openCreate);
      unsubscribe?.();
    };
  }, [editor, openCreate, place]);

  // The selected text stays marked while the field has the focus (ui « Link popover »): BlockNote's selection decoration.
  const open = state !== null;
  useEffect(() => {
    if (!open) return;
    const show = editor.getExtension(ShowSelectionExtension);
    show?.showSelection(true, SHOW_SELECTION_KEY);
    return () => show?.showSelection(false, SHOW_SELECTION_KEY);
  }, [editor, open]);

  // The edit popover opens with the focus in the text, so it must also be reachable from there: Échap closes it and
  // the caret stays at the link; it follows its link on scroll (or closes when the link has left the viewport); and it
  // closes when the user reaches for anything else (another editor menu, a click elsewhere).
  const editing = state?.mode === "edit";
  const popover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = editor.prosemirrorView;
    if (!editing || !view) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setState((current) => {
        if (current?.mode === "edit") dismissed.current = current.range.from;
        return null;
      });
    };
    const onScroll = () => {
      try {
        const { from, to } = view.state.selection;
        if (view.coordsAtPos(to).bottom < 0 || view.coordsAtPos(from).top > window.innerHeight) setState(null);
        else place();
      } catch {
        // No layout (tests): nothing to follow.
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      const element = target instanceof Element ? target : (target?.parentElement ?? null);
      if (popover.current?.contains(target) || element?.closest("a")) return;
      setState(null);
    };
    // Capture phase: BlockNote's own Échap handler blurs the editor, and the caret must stay at the link.
    view.dom.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      view.dom.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [editor, editing, place]);

  if (!state) return null;

  const apply = () => {
    const result = normaliseLinkInput(value);
    if ("error" in result) {
      if (result.error === "notAllowed") setError(true);
      return;
    }
    if (state.mode === "edit") changeLink(editor, state.range, result.href);
    else createLink(editor, result.href);
    announce(harveyFr.link.applied);
    close(true);
  };

  const dismiss = () => {
    if (state.mode === "edit") dismissed.current = state.range.from;
    close(true);
  };

  const remove = () => {
    if (state.mode !== "edit") return;
    removeLink(editor, state.range);
    announce(harveyFr.link.removed);
    close(true);
  };

  return (
    <div
      ref={popover}
      role="dialog"
      aria-label={harveyFr.link.dialogLabel}
      className="harvey-link-popover"
      data-harvey-editor=""
      data-mode={state.mode}
      style={{ top: position.top, left: position.left, transform: position.above ? "translateY(-100%)" : undefined }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      <div className="harvey-link-row">
        <LinkIcon size={16} aria-hidden="true" />
        <input
          ref={input}
          type="text"
          className="harvey-link-field"
          value={value}
          placeholder={harveyFr.link.inputPlaceholder}
          aria-label={harveyFr.link.dialogLabel}
          aria-invalid={error || undefined}
          aria-describedby={error ? `${errorId} ${hintId}` : state.mode === "create" ? hintId : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setError(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
          }}
        />
      </div>
      {state.mode === "edit" && (
        <div className="harvey-link-actions">
          <button type="button" title={harveyFr.link.open} onClick={() => void openLink(state.range.href)}>
            <ExternalLink size={16} aria-hidden="true" />
            {harveyFr.link.open}
          </button>
          <button
            type="button"
            title={harveyFr.link.edit}
            aria-label={harveyFr.link.edit}
            onClick={() => input.current?.focus()}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button type="button" className="harvey-link-remove" onClick={remove}>
            <Unlink size={16} aria-hidden="true" />
            {harveyFr.link.remove}
          </button>
        </div>
      )}
      <div aria-live="polite">
        {error && (
          <p id={errorId} className="harvey-link-error">
            <AlertCircle size={16} aria-hidden="true" />
            {harveyFr.link.notAllowed}
          </p>
        )}
      </div>
      {(state.mode === "create" || error) && (
        <p id={hintId} className="harvey-link-hint">
          {error ? harveyFr.link.allowedHint : harveyFr.link.createHint}
        </p>
      )}
    </div>
  );
}

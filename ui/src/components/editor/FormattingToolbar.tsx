/**
 * The selection toolbar (ux-notes §4, ui-notes « Formatting toolbar »): block type, bold, italic, underline,
 * strikethrough, colour, indent / outdent (list items only), link. BlockNote's own buttons, minus alignment, files,
 * comments and the table-cell merge, which the editor does not offer. `role="toolbar"` with the label « Mise en
 * forme »; the buttons carry their `aria-pressed`. `⌥F10` moves the focus into it from the editor; `Échap` brings it back.
 */
import {
  BasicTextStyleButton,
  BlockTypeSelect,
  ColorStyleButton,
  FormattingToolbar,
  NestBlockButton,
  UnnestBlockButton,
  useBlockNoteEditor,
  useComponentsContext,
} from "@blocknote/react";
import { Link } from "lucide-react";
import { useEffect, useRef } from "react";
import { LINK_CREATE_EVENT } from "./LinkPopover";
import { harveyFr } from "./locale/fr";

const TOOLBAR_SELECTOR = "[role=toolbar][data-harvey-toolbar]";
const ROOT_SELECTOR = "[role=toolbar]";
const BUTTON_SELECTOR = "button:not([disabled])";

/** `←` / `→` / `Home` / `End` move between the buttons (every button stays a Tab stop: ⌥F10 plus the arrow keys meet the design, no roving tabindex by decision of the lead). */
export function onToolbarKeyDown(event: KeyboardEvent, toolbar: HTMLElement): void {
  const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>(BUTTON_SELECTOR));
  const index = buttons.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const move = (to: number) => {
    event.preventDefault();
    event.stopPropagation();
    buttons[(to + buttons.length) % buttons.length]?.focus();
  };
  if (event.key === "ArrowRight") move(index + 1);
  else if (event.key === "ArrowLeft") move(index - 1);
  else if (event.key === "Home") move(0);
  else if (event.key === "End") move(buttons.length - 1);
}

/** `⌥F10` focuses the first button of the toolbar when it is open; true when it did. */
export function focusToolbar(root: ParentNode): boolean {
  const first = root.ownerDocument?.querySelector<HTMLElement>(`${TOOLBAR_SELECTOR} ${BUTTON_SELECTOR}`);
  first?.focus();
  return Boolean(first);
}

/** A 1 px divider between the groups of the toolbar. */
function Separator() {
  return <span className="harvey-toolbar-separator" role="separator" aria-orientation="vertical" />;
}

/** The Lien button: opens Harvey's link popover (`⌘K` does the same), not BlockNote's. */
function LinkButton() {
  const editor = useBlockNoteEditor();
  const Components = useComponentsContext();
  if (!Components) return null;
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      label={harveyFr.link.dialogLabel}
      mainTooltip={harveyFr.link.dialogLabel}
      secondaryTooltip="⌘K"
      icon={<Link size={16} aria-hidden="true" />}
      onClick={() => editor.prosemirrorView?.dom.dispatchEvent(new Event(LINK_CREATE_EVENT))}
    />
  );
}

export function HarveyFormattingToolbar() {
  const editor = useBlockNoteEditor();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // BlockNote's toolbar root takes no props: name and mark it from the inside.
    const toolbar = ref.current?.closest<HTMLElement>(ROOT_SELECTOR);
    if (!toolbar) return;
    toolbar.setAttribute("aria-label", harveyFr.toolbar.label);
    toolbar.setAttribute("data-harvey-toolbar", "");
    toolbar.setAttribute("data-harvey-editor", "");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        editor.focus();
      } else onToolbarKeyDown(event, toolbar);
    };
    toolbar.addEventListener("keydown", onKeyDown);
    return () => toolbar.removeEventListener("keydown", onKeyDown);
  }, [editor]);

  return (
    <FormattingToolbar>
      <BlockTypeSelect key="blockTypeSelect" />
      <Separator key="sep-block" />
      <BasicTextStyleButton key="bold" basicTextStyle="bold" />
      <BasicTextStyleButton key="italic" basicTextStyle="italic" />
      <BasicTextStyleButton key="underline" basicTextStyle="underline" />
      <BasicTextStyleButton key="strike" basicTextStyle="strike" />
      <BasicTextStyleButton key="code" basicTextStyle="code" />
      <Separator key="sep-style" />
      <ColorStyleButton key="color" />
      <NestBlockButton key="nest" />
      <UnnestBlockButton key="unnest" />
      <LinkButton key="link" />
      <span ref={ref} hidden />
    </FormattingToolbar>
  );
}

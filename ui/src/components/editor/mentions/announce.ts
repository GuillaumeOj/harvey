import { ANNOUNCE_EVENT } from "../blocks/callout";
import type { HarveyEditor } from "../schema";

/** Says `message` through the editor's polite live region. */
export function announce(editor: HarveyEditor, message: string): void {
  editor.prosemirrorView?.dom.dispatchEvent(new CustomEvent(ANNOUNCE_EVENT, { bubbles: true, detail: { message } }));
}

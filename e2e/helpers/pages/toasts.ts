// The notifications, at the top right of the window.

import { byTestIdShowing } from "../../support/selectors.ts";
import { shown } from "./ui.ts";

export type ToastKind = "success" | "error" | "info" | "undo";

/**
 * To be called right after the action: in front, a toast goes after 4 s, or 8 s for an error or one with a button.
 * `message`: its first line.
 */
export async function toastShown(kind: ToastKind, message: string): Promise<void> {
  await shown(`${byTestIdShowing("toast", message)}[@data-toast-kind="${kind}"]`);
}

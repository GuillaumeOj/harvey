import { isAllowedHref } from "@/components/editor/links";

/**
 * Opens a link from a document (editor link click, spec §3.10). The webview never navigates and never calls
 * `window.open`: opening is Rust's job.
 *
 * TODO(#48): replace the body with the `link_open` command. The signature is fixed by the #50 API contract (§4).
 * Today it is a stub: an allowed URL is accepted and nothing happens, a refused one is ignored. It never throws and
 * never logs (the URL is document content).
 */
export async function openLink(url: string): Promise<void> {
  if (!isAllowedHref(url)) return;
}

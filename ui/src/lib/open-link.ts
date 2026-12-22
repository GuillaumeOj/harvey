import { toast } from "@/components/ui-kit/toast/store";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { commands, unwrap } from "@/lib/ipc";

/**
 * Opens a link (document links, mentions, `<ExternalLink>`). The webview never navigates and never calls
 * `window.open`: Rust decides what is allowed and opens it (`link_open`, #48). A failure shows an error toast that
 * never holds the URL. It never throws and never logs (the URL is document content).
 */
export async function openLink(url: string): Promise<void> {
  try {
    await unwrap(commands.linkOpen(url.trim()));
  } catch (error) {
    toast.error(failureMessage(error));
  }
}

/** The toast's text for a refused or failed `link_open`; a second line follows the newline. */
function failureMessage(error: unknown): string {
  const appError = appErrorOf(error);
  const key = appError?.kind === "validation" ? appError.key : undefined;
  if (key === "link.scheme_not_allowed") return `${t("link.not_allowed")}\n${t("link.not_allowed_detail")}`;
  return t(key === "link.invalid" ? "link.invalid" : "link.not_opened");
}

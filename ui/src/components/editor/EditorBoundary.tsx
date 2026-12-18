/**
 * The editor never takes its screen down (spec §3.9): if BlockNote still throws while mounting or rendering a document,
 * this shows the document as read-only plain text (or nothing when there is none) and one sentence saying why. The
 * boundary tries again when `value` changes. It logs nothing: the document is the user's, not ours to put in a log.
 */
import { Component, type ReactNode } from "react";
import { harveyFr } from "./locale/fr";

/** The text of a document, one line per block, children indented; tolerant of any JSON. */
export function plainText(value: unknown, depth = 0): string[] {
  if (!Array.isArray(value)) return [];
  const lines: string[] = [];
  for (const block of value) {
    if (typeof block !== "object" || block === null) continue;
    const { content, children } = block as { content?: unknown; children?: unknown };
    const text = inlineText(content);
    if (text) lines.push(`${"  ".repeat(depth)}${text}`);
    lines.push(...plainText(children, depth + 1));
  }
  return lines;
}

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (typeof item === "string") return item;
      if (typeof item !== "object" || item === null) return "";
      const { text, content: inner } = item as { text?: unknown; content?: unknown };
      return typeof text === "string" ? text : inlineText(inner);
    })
    .join("");
}

type Props = { value: unknown; ariaLabel: string; children: ReactNode };
type State = { failedFor: unknown; failed: boolean };

export class EditorBoundary extends Component<Props, State> {
  override state: State = { failedFor: undefined, failed: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  override componentDidCatch() {
    this.setState({ failedFor: this.props.value });
  }

  override componentDidUpdate() {
    // A new document gets a new try.
    if (this.state.failed && this.state.failedFor !== undefined && this.state.failedFor !== this.props.value) {
      this.setState({ failed: false, failedFor: undefined });
    }
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const lines = plainText(this.props.value);
    return (
      <fieldset className="harvey-editor-fallback" aria-label={this.props.ariaLabel}>
        <p role="status">{harveyFr.fallback}</p>
        {lines.length > 0 && <pre>{lines.join("\n")}</pre>}
      </fieldset>
    );
  }
}

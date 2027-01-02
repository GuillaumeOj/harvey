// Test helpers for the editor's mention and date features: a real RichTextEditor under a QueryClient and a fake provider.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { vi } from "vitest";
import { RichTextEditor, type RichTextEditorProps } from "../RichTextEditor";
import type { EditorDocument } from "../schema";
import { MentionProviderScope } from "./MentionProviderScope";
import type { MentionProvider } from "./provider";

export const ID_A = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b";
export const ID_B = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c";
export const ID_C = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2d";

export const text = (value: string) => ({ type: "text", text: value, styles: {} });
export const mentionItem = (entity: string, id: string, label: string) => ({
  type: "mention",
  props: { entity, id, label },
});
export const dateItem = (date: string) => ({ type: "date", props: { date } });
export const paragraph = (...content: unknown[]) =>
  ({ id: "a", type: "paragraph", props: {}, content, children: [] }) as never;
export const docOf = (...content: unknown[]): EditorDocument => [paragraph(...content)];

export function viewOf(box: HTMLElement): EditorView {
  return (box as unknown as { editor: { view: EditorView } }).editor.view;
}

/** Types `value` at the end of the document; a trigger character goes through ProseMirror's text-input hook, as in a browser. */
export function typeText(box: HTMLElement, value: string): void {
  const view = viewOf(box);
  act(() => {
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
  });
  for (const char of value) {
    act(() => {
      const { from, to } = Selection.atEnd(view.state.doc);
      const handled = view.someProp("handleTextInput", (f) => f(view, from, to, char, () => view.state.tr));
      if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
    });
  }
}

/** Leaves time for what must not happen; what lands meanwhile (a resolution) is rendered. */
export const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

export function setup(props: Partial<RichTextEditorProps> & { provider: MentionProvider; client?: QueryClient }) {
  const { provider, client = new QueryClient(), ...rest } = props;
  const onChange = vi.fn();
  const element = (p: Partial<RichTextEditorProps>) => (
    <QueryClientProvider client={client}>
      <MentionProviderScope provider={provider}>
        <RichTextEditor value={null} onChange={onChange} variant="document" ariaLabel="Note" {...rest} {...p} />
      </MentionProviderScope>
    </QueryClientProvider>
  );
  const view = render(element({}));
  return { ...view, onChange, client, rerender: (p: Partial<RichTextEditorProps>) => view.rerender(element(p)) };
}

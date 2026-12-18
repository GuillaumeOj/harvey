# API contract — BlockNote editor component (#50)

Contracts between this feature's nodes and with the features running in parallel (#40 app shell, #48 link opener,
#49 rich-text model, #51 mentions, #52 autosave). TypeScript unless noted.

## 1. `RichTextEditor` (`ui/src/components/editor/RichTextEditor.tsx`)

```ts
type EditorDocument = HarveyBlock[];            // BlockNote document JSON (ADR-006 JSON shape)

type RichTextEditorProps = {
  value: EditorDocument | null;                 // null = empty
  onChange?: (json: EditorDocument | null) => void; // null when the editor has no content: one empty paragraph, whatever its block props (alignment, background)
  variant: "compact" | "document";
  placeholder?: string;                         // default: dictionary « Saisissez « / » pour les commandes… ». Read at mount; remount the editor to change it
  readOnly?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  ariaLabel: string;
  id?: string;                                  // id of the editable region (RichTextField's label points at it)
  ariaLabelledBy?: string;                      // wins over ariaLabel when set (RichTextField passes the label's id)
  ariaDescribedBy?: string;                     // used by RichTextField for help / error text
  ariaInvalid?: boolean;
  onMentionSearch?: MentionSearch;              // #51 slot, unused here
  onBlur?: () => void;                          // used by RichTextField and #52 (flush on blur)
  ref?: Ref<RichTextEditorHandle>;              // React 19 ref-as-prop; RichTextEditorHandle = { focus(): void }
};
type MentionSearch = (query: string, types: ("person" | "company" | "matter")[]) => Promise<unknown[]>;
```

Rules: `value` is sanitised (links outside the allowlist → text) before it becomes content, without an `onChange`;
a `value` equal to the last JSON the editor emitted or applied is a no-op (a `reset()` to an older value re-applies); a `value` change during an IME composition is applied at
`compositionend` only if the composition left the document unchanged (otherwise the user's text wins); `onChange` is never called mid-composition. The component never derives plain text.

## 2. `RichTextField` (`ui/src/components/editor/RichTextField.tsx`)

```ts
type RichTextFieldProps<T extends FieldValues> = {
  name: FieldPath<T>;
  control: Control<T>;
  label: string;
  help?: string;
  variant?: "compact" | "document";            // default compact
  placeholder?: string;
  disabled?: boolean;
  rules?: UseControllerProps<T>["rules"];
};
```

Built on `useController`; `field.ref` is passed as the editor's `ref`, so react-hook-form's `shouldFocusError` focuses the editor on a failed submit; field value = `EditorDocument | null`; `onBlur` marks touched; the label's id is passed as
`ariaLabelledBy` (a contenteditable is not labelable, so no `htmlFor`), `label` is also the `ariaLabel` fallback,
help and error ids wired to `ariaDescribedBy`, `ariaInvalid` on error. `mapAppErrorToForm` (#41) will set errors on
it like any field. #41's `Field` may wrap it later without changing its props.

## 3. `⌘K` and the global shortcut layer (#40)

- Every editor root carries `data-harvey-editor=""`, and so does every portal-rendered piece of editor UI (link
  popover, formatting toolbar, slash menu, colour and block menus), which live outside the root in the DOM.
  `ui/src/components/editor/shortcut-scope.ts` exports `isInsideEditor(target: EventTarget | null): boolean`
  (`closest("[data-harvey-editor]")`), so `⌘K` typed in the link popover's field does not open the palette either.
- Inside an editor with focus, `⌘K` opens the link popover; the editor's handler calls `preventDefault()` and
  `stopPropagation()`.
- **Contract for #40**: the global `⌘K` (search) handler must skip an event when `isInsideEditor(event.target)` is
  true (or `event.defaultPrevented`), whichever phase it listens in. Other global shortcuts (`⌘N`, `⌘F`, `⌘T`, `⌘,`)
  follow #40's own input-suppression rules; the editor does not bind them. Whichever feature merges second wires
  the import (a one-line change); until then this feature tests its own side (preventDefault + stopPropagation +
  helper).

## 4. Links

- `ui/src/components/editor/links.ts`: `ALLOWED_LINK_SCHEMES = ["https", "mailto", "tel", "harvey"] as const`
  (mirror of the `harvey-core` constant of #48/#49 — a comment names it; when #49 exports TS types, import them),
  `isAllowedHref(href)`, `sanitizeDocumentLinks(doc)`.
- `ui/src/lib/open-link.ts`: `export async function openLink(url: string): Promise<void>` — today: returns without
  doing anything when the scheme is allowed, rejects nothing visibly, logs nothing (stub, `TODO(#48)`). #48 replaces
  the body with the `link_open` command; the signature is fixed here.

## 5. Paste sanitiser (`ui/src/components/editor/paste/`)

```ts
type SanitiseResult = { html: string; removed: { media: number; links: number } };
function sanitisePastedHtml(html: string, opts?: { internal?: boolean }): SanitiseResult;
```

Pure, `DOMParser` only. `internal: true` = the `blocknote/html` variant keeping the schema's `data-*` attributes
(registered through `registerInternalAttributes(names)` so #51 can add `data-mention-*`; this is what
`createHarveySchema({ internalAttributes })` calls, there is no second mechanism).

## 6. Schema extension (#51)

`createHarveySchema({ inlineContentSpecs?, internalAttributes? })` returns the BlockNote schema; the default export
`harveySchema` has no extra inline content. Types `HarveyBlock`, `HarveyEditor` exported.

## 7. Tauri config (back)

`crates/harvey-app/tauri.conf.json`, `tauri.dev.conf.json` and `tauri.e2e.conf.json`: the `main` window gets
`"dragDropEnabled": false` (ADR-006 Decision). The dev and e2e files redefine `windows`, and Tauri's config merge
replaces arrays whole, so each of the three needs the flag. A Rust test in `harvey-app` parses all three and fails if
a window listed as editor-hosting (today: `main`) lacks it. Nothing else in the configs changes (CSP unchanged).

## 8. Autosave (#52)

`onChange` is cheap (no serialisation beyond BlockNote's `editor.document`); #52 debounces and serialises. `onBlur`
is the flush hook.

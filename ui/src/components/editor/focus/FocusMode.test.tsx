import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatchShortcut,
  type ShortcutId,
  useModalOpen,
  useShortcutHandler,
  useShortcutListener,
} from "@/app/shortcuts";
import { events } from "@/bindings";
import { typeAtEnd, viewOf } from "@/test/editor";
import type { RichTextEditorHandle } from "../RichTextEditor";
import type { EditorDocument, HarveyBlock } from "../schema";
import { FocusMode, type FocusModeProps, FULLSCREEN_SETTLE_TIMEOUT_MS } from "./FocusMode";

const para = (text: string, id: string) =>
  ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  }) as unknown as HarveyBlock;
const DOC: EditorDocument = [para("Premier paragraphe", "a"), para("Second paragraphe", "b")];

const ON = "Mode concentration activé. Appuyez sur Échap pour quitter.";
const OFF = "Mode concentration désactivé.";

let fullscreenCalls: boolean[] = [];
let fullscreenReply: (enter: boolean) => unknown = (enter) => ({ fullscreen: enter, transition: false });

beforeEach(() => {
  fullscreenCalls = [];
  fullscreenReply = (enter) => ({ fullscreen: enter, transition: false });
  mockIPC(
    (cmd, args) => {
      if (cmd === "window_focus_fullscreen") {
        const { enter } = args as { enter: boolean };
        fullscreenCalls.push(enter);
        return fullscreenReply(enter);
      }
    },
    { shouldMockEvents: true },
  );
});

afterEach(() => {
  // Unmount first: the components unlisten from the mocked event plugin that `clearMocks` removes.
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
});

function Listener() {
  useShortcutListener();
  return null;
}

/** A global handler, as the shell registers them. */
function Handler({ id, run }: { id: ShortcutId; run: () => void }) {
  useShortcutHandler(id, run);
  return null;
}

function Modal({ open }: { open: boolean }) {
  useModalOpen(open);
  return null;
}

function setup(props: Partial<FocusModeProps> = {}) {
  const onChange = vi.fn();
  const utils = render(
    <>
      <div data-app-shell="">
        <Listener />
        <nav aria-label="Navigation">
          <a href="/x">Lien</a>
        </nav>
        <main>
          <h1>Page</h1>
          <FocusMode
            value={DOC}
            onChange={onChange}
            ariaLabel="Note"
            title="Audience du 12"
            status="saved"
            {...props}
          />
        </main>
      </div>
      {/* The toaster sits next to the shell, as in AppShell. */}
      <div role="status">toasts</div>
    </>,
  );
  return { ...utils, onChange };
}

const layer = (container: HTMLElement) => container.querySelector<HTMLElement>(".harvey-focus") as HTMLElement;
const isOn = (container: HTMLElement) => layer(container).hasAttribute("data-active");
/** Rust has answered the entry: its reply is the last update of the (first) layer. */
const fullscreenSettled = (container: HTMLElement) =>
  waitFor(() => expect(layer(container)).toHaveAttribute("data-fullscreen"));
const enterButton = () => screen.getByRole("button", { name: "Mode concentration" });
const exitButton = () => screen.getByRole("button", { name: "Quitter le mode concentration" });
const pressFocusChord = (target: Element = document.body) =>
  fireEvent.keyDown(target, { key: "Enter", metaKey: true, shiftKey: true });
const announcer = (container: HTMLElement) =>
  container.querySelector(".harvey-editor > .harvey-announcer") as HTMLElement;

describe("FocusMode: toggling", () => {
  it("enters by the button and leaves by the exit button, with the layer, landmark and bar semantics", async () => {
    const { container } = setup();
    await screen.findByRole("textbox", { name: "Note" });
    expect(isOn(container)).toBe(false);
    expect(screen.queryByRole("region", { name: "Mode concentration" })).toBeNull();
    expect(screen.queryByText("Audience du 12")).toBeNull();

    fireEvent.click(enterButton());
    expect(isOn(container)).toBe(true);
    const region = screen.getByRole("region", { name: "Mode concentration" });
    const bar = within(region).getByRole("group", { name: "Barre du document" });
    expect(within(bar).getByText("Audience du 12")).toBeInTheDocument();
    expect(within(bar).getByText("Enregistré")).toBeInTheDocument();
    expect(exitButton()).toHaveAttribute("aria-keyshortcuts", "Escape Shift+Meta+Enter");
    expect(exitButton()).toHaveAccessibleDescription("Raccourcis : Échap, ⇧⌘↩");
    // The bar comes before the editor, so Shift+Tab from the editor reaches it.
    const box = screen.getByRole("textbox", { name: "Note" });
    expect(bar.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(exitButton());
    expect(isOn(container)).toBe(false);
    expect(enterButton()).toHaveAccessibleDescription("Raccourci : ⇧⌘↩");
    expect(enterButton()).toHaveAttribute("aria-keyshortcuts", "Shift+Meta+Enter");
  });

  it("shows « Sans titre » when the host gives no title", async () => {
    const { container } = setup({ title: "" });
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    expect(screen.getByText("Sans titre")).toBeInTheDocument();
    await fullscreenSettled(container);
  });

  it("toggles with ⇧⌘↩ from anywhere, the editor included", async () => {
    const { container } = setup();
    const box = await screen.findByRole("textbox", { name: "Note" });
    pressFocusChord(box);
    expect(isOn(container)).toBe(true);
    pressFocusChord(box);
    expect(isOn(container)).toBe(false);
    pressFocusChord();
    expect(isOn(container)).toBe(true);
    // Key repeat is ignored (registry rule).
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true, shiftKey: true, repeat: true });
    expect(isOn(container)).toBe(true);
    await fullscreenSettled(container);
  });

  it("read-only: the button and the shortcut still work", async () => {
    const { container } = setup({ readOnly: true });
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    expect(isOn(container)).toBe(true);
    fireEvent.click(exitButton());
    pressFocusChord();
    expect(isOn(container)).toBe(true);
    await fullscreenSettled(container);
  });

  it("disabled: the button is aria-disabled, out of the tab order, and neither it nor the shortcut toggles", async () => {
    const { container } = setup({ disabled: true });
    await screen.findByRole("textbox");
    expect(enterButton()).toHaveAttribute("aria-disabled", "true");
    expect(enterButton()).toHaveAttribute("tabindex", "-1");
    fireEvent.click(enterButton());
    pressFocusChord();
    expect(isOn(container)).toBe(false);
  });

  it("disabled while on: the shortcut still leaves", async () => {
    const { container, rerender } = render(<FocusMode value={DOC} ariaLabel="Note" />);
    render(<Listener />);
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    expect(isOn(container)).toBe(true);
    rerender(<FocusMode value={DOC} ariaLabel="Note" disabled />);
    pressFocusChord();
    expect(isOn(container)).toBe(false);
  });

  it("makes the shell inert and hidden from VoiceOver while on, not what is next to it, and restores it", async () => {
    const { container } = setup();
    await screen.findByRole("textbox");
    const nav = container.querySelector("nav") as HTMLElement;
    const heading = container.querySelector("h1") as HTMLElement;
    const kept = screen.getByText("toasts");
    fireEvent.click(enterButton());
    for (const element of [nav, heading]) {
      expect(element).toHaveAttribute("inert");
      expect(element).toHaveAttribute("aria-hidden", "true");
    }
    expect(kept).not.toHaveAttribute("inert");
    expect(layer(container)).not.toHaveAttribute("inert");
    fireEvent.click(exitButton());
    for (const element of [nav, heading]) {
      expect(element).not.toHaveAttribute("inert");
      expect(element).not.toHaveAttribute("aria-hidden");
    }
  });

  it("shows the tooltip with the chord as text on keyboard focus", async () => {
    setup();
    await screen.findByRole("textbox");
    act(() => enterButton().focus());
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("Mode concentration");
    expect(tooltip.textContent).toContain("⇧⌘↩");
  });
});

describe("FocusMode: shortcut scoping", () => {
  it("is a page handler: it wins over a global one, and is suspended while a modal is open", async () => {
    const global = vi.fn();
    const onChange = vi.fn();
    const view = (open: boolean) => (
      <>
        <Listener />
        <Handler id="focus_mode" run={global} />
        <Modal open={open} />
        <FocusMode value={DOC} onChange={onChange} ariaLabel="Note" />
      </>
    );
    const { container, rerender } = render(view(false));
    await screen.findByRole("textbox");
    pressFocusChord();
    expect(isOn(container)).toBe(true);
    expect(global).not.toHaveBeenCalled();

    rerender(view(true));
    pressFocusChord();
    expect(isOn(container)).toBe(true);
    rerender(view(false));
    pressFocusChord();
    expect(isOn(container)).toBe(false);
  });

  it("with several FocusMode, acts on the one holding the focus, else the first mounted", async () => {
    const { container } = render(
      <>
        <Listener />
        <FocusMode value={DOC} ariaLabel="Première" />
        <FocusMode value={DOC} ariaLabel="Seconde" />
      </>,
    );
    const second = await screen.findByRole("textbox", { name: "Seconde" });
    const [one, two] = Array.from(container.querySelectorAll<HTMLElement>(".harvey-focus"));
    act(() => second.focus());
    pressFocusChord(second);
    expect(two?.hasAttribute("data-active")).toBe(true);
    expect(one?.hasAttribute("data-active")).toBe(false);
    // The one that is on is the target, wherever the focus is.
    act(() => (document.activeElement as HTMLElement).blur());
    pressFocusChord();
    expect(two?.hasAttribute("data-active")).toBe(false);
    // Leaving put the focus back in the second editor; with no focus inside either, the first mounted is the target.
    expect(document.activeElement).toBe(second);
    act(() => second.blur());
    pressFocusChord();
    expect(one?.hasAttribute("data-active")).toBe(true);
    await fullscreenSettled(container);
  });

  it("while on, go.*, toggle_sidebar and new do nothing, from the keys and the menu; ⌘K still works", async () => {
    const go = vi.fn();
    const sidebar = vi.fn();
    const search = vi.fn();
    const plus = vi.fn();
    render(
      <>
        <Listener />
        <Handler id="go.dashboard" run={go} />
        <Handler id="toggle_sidebar" run={sidebar} />
        <Handler id="search" run={search} />
        <Handler id="new" run={plus} />
        <FocusMode value={DOC} ariaLabel="Note" />
      </>,
    );
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    expect(dispatchShortcut("go.dashboard", "menu")).toBe(false);
    fireEvent.keyDown(document.body, { key: "s", metaKey: true, ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "n", metaKey: true });
    expect(dispatchShortcut("new", "menu")).toBe(false);
    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    expect(go).not.toHaveBeenCalled();
    expect(sidebar).not.toHaveBeenCalled();
    expect(plus).not.toHaveBeenCalled();
    expect(search).toHaveBeenCalledTimes(1);

    fireEvent.click(exitButton());
    expect(dispatchShortcut("go.dashboard", "menu")).toBe(true);
    expect(go).toHaveBeenCalledTimes(1);
  });
});

describe("FocusMode: Échap", () => {
  async function entered() {
    const utils = setup();
    const box = await screen.findByRole("textbox", { name: "Note" });
    fireEvent.click(enterButton());
    return { ...utils, box };
  }

  it("leaves from the editor, from the bar, and from the body after the editor was blurred", async () => {
    const { container, box } = await entered();
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(isOn(container)).toBe(false);
    expect(document.activeElement).toBe(box);

    fireEvent.click(enterButton());
    fireEvent.keyDown(exitButton(), { key: "Escape" });
    expect(isOn(container)).toBe(false);

    fireEvent.click(enterButton());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(isOn(container)).toBe(false);
  });

  it("does nothing during an IME composition", async () => {
    const { container, box } = await entered();
    fireEvent.keyDown(box, { key: "Escape", isComposing: true });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 229 });
    expect(isOn(container)).toBe(true);
    await fullscreenSettled(container);
  });

  it("lets an open menu or overlay take it first; the next Échap leaves", async () => {
    const { container, box } = await entered();
    for (const markup of [
      '<div class="harvey-menu harvey-slash-menu"></div>',
      '<div role="toolbar" data-harvey-toolbar=""></div>',
      '<div class="harvey-link-popover"></div>',
      '<div role="menu"></div>',
      // #51: the `@` menu and the date picker (a dialog in a Radix popover).
      '<div class="harvey-menu harvey-mention-menu"><div role="listbox"></div></div>',
      '<div data-radix-popper-content-wrapper=""><div data-slot="popover-content" class="harvey-picker-popover"><div class="harvey-picker" role="dialog"></div></div></div>',
      '<div role="dialog"></div>',
    ]) {
      const overlay = document.createElement("div");
      overlay.innerHTML = markup;
      document.body.append(overlay);
      fireEvent.keyDown(box, { key: "Escape" });
      expect(isOn(container)).toBe(true);
      overlay.remove();
    }
    fireEvent.keyDown(box, { key: "Escape" });
    expect(isOn(container)).toBe(false);
  });

  it("does nothing when the key was already used (defaultPrevented), or outside the layer (a modal)", async () => {
    const used = (event: KeyboardEvent) => event.preventDefault();
    window.addEventListener("keydown", used, true);
    const { container, box } = await entered();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(isOn(container)).toBe(true);
    window.removeEventListener("keydown", used, true);

    const modal = document.createElement("input");
    document.body.append(modal);
    fireEvent.keyDown(modal, { key: "Escape" });
    expect(isOn(container)).toBe(true);
    modal.remove();
    await fullscreenSettled(container);
  });
});

describe("FocusMode: the editor is never remounted", () => {
  it("keeps the instance, DOM node, content, selection and undo history; onChange still flows; the host ref stays", async () => {
    const hostRef = vi.fn<(handle: RichTextEditorHandle | null) => void>();
    const { container, onChange } = setup({ ref: hostRef });
    const box = await screen.findByRole("textbox", { name: "Note" });
    const view = viewOf(box);
    const editorRoot = container.querySelector(".harvey-editor");

    typeAtEnd(box, " juste avant");
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4))));

    fireEvent.click(enterButton());
    expect(screen.getByRole("textbox", { name: "Note" })).toBe(box);
    expect(viewOf(box)).toBe(view);
    expect(container.querySelector(".harvey-editor")).toBe(editorRoot);
    expect(box.textContent).toContain("juste avant");
    expect(view.state.selection.from).toBe(4);
    expect(document.activeElement).toBe(box);

    onChange.mockClear();
    typeAtEnd(box, " pendant");
    await waitFor(() => expect(onChange).toHaveBeenCalled());

    fireEvent.click(exitButton());
    expect(viewOf(box)).toBe(view);
    expect(document.activeElement).toBe(box);
    expect(box.textContent).toContain("pendant");
    // The undo stack crossed both toggles: ⌘Z takes back the text typed inside focus mode.
    // jsdom is not a Mac: ProseMirror's `Mod` is Ctrl there.
    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(box.textContent).not.toContain("pendant");

    expect(hostRef).not.toHaveBeenCalledWith(null);
    expect(new Set(hostRef.mock.calls.map(([handle]) => handle)).size).toBe(1);
    // The reply to the exit changes nothing visible.
    await waitFor(() => expect(fullscreenCalls).toEqual([true, false]));
    await act(async () => {});
  });
});

describe("FocusMode: native full screen", () => {
  it("asks Rust on enter and on exit; the settled event drives the bar layout", async () => {
    const { container } = setup();
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    await waitFor(() => expect(fullscreenCalls).toEqual([true]));
    await waitFor(() => expect(layer(container)).toHaveAttribute("data-fullscreen"));
    expect(screen.getByRole("group", { name: "Barre du document" })).not.toHaveAttribute("data-tauri-drag-region");

    // The user leaves native full screen by the green button: focus mode stays, fallback layout (draggable bar).
    await act(() => events.focusFullscreenChanged.emit({ fullscreen: false }));
    expect(isOn(container)).toBe(true);
    expect(layer(container)).not.toHaveAttribute("data-fullscreen");
    expect(screen.getByRole("group", { name: "Barre du document" })).toHaveAttribute("data-tauri-drag-region");

    fireEvent.click(exitButton());
    await waitFor(() => expect(fullscreenCalls).toEqual([true, false]));
  });

  it("a requested transition with no settled event within 2 s means refused: fallback layout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fullscreenReply = (enter) => ({ fullscreen: enter, transition: true });
      const { container } = setup();
      await screen.findByRole("textbox");
      fireEvent.click(enterButton());
      await waitFor(() => expect(layer(container)).toHaveAttribute("data-fullscreen-transition"));
      expect(layer(container)).toHaveAttribute("data-fullscreen");
      // Flush the passive effect that arms the settle timer: under load it can still be pending here.
      await act(async () => {});
      act(() => vi.advanceTimersByTime(FULLSCREEN_SETTLE_TIMEOUT_MS));
      expect(layer(container)).not.toHaveAttribute("data-fullscreen");
      expect(layer(container)).not.toHaveAttribute("data-fullscreen-transition");
      expect(screen.getByRole("group", { name: "Barre du document" })).toHaveAttribute("data-tauri-drag-region");
      // A later event still corrects it.
      await act(() => events.focusFullscreenChanged.emit({ fullscreen: true }));
      expect(layer(container)).toHaveAttribute("data-fullscreen");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a settled event in time keeps the full-screen layout; no transition means no wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fullscreenReply = (enter) => ({ fullscreen: enter, transition: true });
      const { container } = setup();
      await screen.findByRole("textbox");
      fireEvent.click(enterButton());
      await waitFor(() => expect(layer(container)).toHaveAttribute("data-fullscreen-transition"));
      await act(() => events.focusFullscreenChanged.emit({ fullscreen: true }));
      act(() => vi.advanceTimersByTime(FULLSCREEN_SETTLE_TIMEOUT_MS));
      expect(layer(container)).toHaveAttribute("data-fullscreen");
      fireEvent.click(exitButton());

      // Already in full screen (the user's): nothing requested, nothing awaited.
      fullscreenReply = () => ({ fullscreen: true, transition: false });
      fireEvent.click(enterButton());
      await waitFor(() => expect(layer(container)).toHaveAttribute("data-fullscreen"));
      expect(layer(container)).not.toHaveAttribute("data-fullscreen-transition");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the requests to Rust in toggle order, each after the previous one answered", async () => {
    let release: () => void = () => {};
    fullscreenReply = (enter) =>
      enter
        ? new Promise((resolve) => {
            release = () => resolve({ fullscreen: true, transition: true });
          })
        : { fullscreen: false, transition: true };
    setup();
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    fireEvent.click(exitButton());
    await waitFor(() => expect(fullscreenCalls).toEqual([true]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fullscreenCalls).toEqual([true]);
    release();
    await waitFor(() => expect(fullscreenCalls).toEqual([true, false]));
  });

  it("ignores a refusal or a failure: the layout alone is the mode, only the error kind is logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fullscreenReply = () => {
      throw { kind: "internal" };
    };
    const { container } = setup();
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    await waitFor(() => expect(warn).toHaveBeenCalledWith("window_focus_fullscreen: internal"));
    expect(isOn(container)).toBe(true);
    expect(layer(container)).not.toHaveAttribute("data-fullscreen");
    fireEvent.click(exitButton());
    expect(isOn(container)).toBe(false);
  });

  it("a command that throws outright is ignored too", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fullscreenReply = () => {
      throw new Error("no window");
    };
    const { container } = setup();
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    await waitFor(() => expect(warn).toHaveBeenCalledWith("window_focus_fullscreen: internal"));
    expect(isOn(container)).toBe(true);
  });

  it("leaves native full screen when unmounted while on, silently", async () => {
    const { unmount } = setup();
    await screen.findByRole("textbox");
    fireEvent.click(enterButton());
    await waitFor(() => expect(fullscreenCalls).toEqual([true]));
    unmount();
    await waitFor(() => expect(fullscreenCalls).toEqual([true, false]));
  });
});

describe("FocusMode: caret", () => {
  it("scrolls the caret line to the centre after a toggle only when it is out of view", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    setup();
    const box = await screen.findByRole("textbox", { name: "Note" });
    act(() => box.focus());
    const rect = vi.spyOn(Range.prototype, "getBoundingClientRect");
    rect.mockReturnValue(new DOMRect(0, 100, 10, 20));
    fireEvent.click(enterButton());
    expect(scroll).not.toHaveBeenCalled();
    rect.mockReturnValue(new DOMRect(0, window.innerHeight + 500, 10, 20));
    fireEvent.click(exitButton());
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
  });
});

describe("FocusMode: announcements, bar and motion", () => {
  it("announces entering and leaving through the editor's polite live region", async () => {
    const { container } = setup();
    await screen.findByRole("textbox");
    const region = announcer(container);
    expect(region).toHaveAttribute("aria-live", "polite");
    fireEvent.click(enterButton());
    await waitFor(() => expect(region.textContent).toBe(ON));
    fireEvent.click(exitButton());
    await waitFor(() => expect(region.textContent).toBe(OFF));
  });

  it("an offline status or a notice keeps the bar visible after typing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = (status: NonNullable<FocusModeProps["status"]>) => (
        <FocusMode value={DOC} ariaLabel="Note" status={status} autosaveNotice={<div />} />
      );
      const { container, rerender } = render(view("offline"));
      const box = await screen.findByRole("textbox");
      fireEvent.click(enterButton());
      const bar = () => screen.getByRole("group", { name: "Barre du document" });
      fireEvent.keyDown(box, { key: "a" });
      act(() => vi.advanceTimersByTime(1100));
      expect(bar()).not.toHaveAttribute("data-hidden");

      rerender(view("saved"));
      fireEvent.keyDown(box, { key: "a" });
      act(() => vi.advanceTimersByTime(1100));
      expect(bar()).toHaveAttribute("data-hidden");

      // A notice appears: the bar shows again and stays.
      const slot = container.querySelector(".harvey-autosave-notice-slot") as HTMLElement;
      const notice = document.createElement("div");
      notice.className = "harvey-autosave-notice";
      await act(async () => slot.append(notice));
      await waitFor(() => expect(bar()).not.toHaveAttribute("data-hidden"));
      fireEvent.keyDown(box, { key: "a" });
      act(() => vi.advanceTimersByTime(1100));
      expect(bar()).not.toHaveAttribute("data-hidden");
    } finally {
      vi.useRealTimers();
    }
  });

  it("an exit tooltip still open when the mode ends does not hold the bar on the next entry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { container } = setup();
      const box = await screen.findByRole("textbox");
      fireEvent.click(enterButton());
      const bar = () => screen.getByRole("group", { name: "Barre du document" });
      act(() => exitButton().focus());
      await screen.findByRole("tooltip");
      // Left by the shortcut: the tooltip unmounts with the exit button, without reporting its close.
      pressFocusChord();
      expect(isOn(container)).toBe(false);
      pressFocusChord();
      expect(isOn(container)).toBe(true);
      fireEvent.keyDown(box, { key: "a" });
      act(() => vi.advanceTimersByTime(1100));
      expect(bar()).toHaveAttribute("data-hidden");
    } finally {
      vi.useRealTimers();
    }
  });
});

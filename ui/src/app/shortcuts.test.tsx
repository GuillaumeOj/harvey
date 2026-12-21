import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fr from "@/i18n/fr.json";
import { NAV_IDS } from "./nav";
import {
  chordOf,
  dispatchShortcut,
  formatChord,
  isEditableTarget,
  SHORTCUTS,
  type ShortcutId,
  type ShortcutScope,
  shortcutFor,
  useModalOpen,
  usePageFilter,
  usePageNew,
  useShortcutHandler,
  useShortcutListener,
  useSuppressedShortcuts,
} from "./shortcuts";

// Tests share the module's 100 ms menu/keyboard guard, so each one starts a second later than the last.
let clock = 1_000_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock += 10_000;
  vi.setSystemTime(clock);
});
afterEach(() => vi.useRealTimers());

const press = (keys: string) => userEvent.setup({ delay: null }).keyboard(keys);

/** Mounts the listener plus handlers; returns the spies. */
function mount(handlers: Array<[ShortcutId, ShortcutScope?]>) {
  const spies = new Map<string, ReturnType<typeof vi.fn>>();
  const view = renderHook(() => {
    useShortcutListener();
    for (const [id, scope] of handlers) {
      const spy = vi.fn();
      spies.set(`${id}:${scope ?? "global"}`, spy);
      // biome-ignore lint/correctness/useHookAtTopLevel: the list is fixed per test
      useShortcutHandler(id, spy, scope);
    }
  });
  return { spies, view };
}

describe("registry", () => {
  it("lists the defaults with a catalog label and a help-sheet group", () => {
    expect(SHORTCUTS.map((s) => s.id)).toEqual([
      "search",
      "settings",
      "toasts",
      "shortcuts_help",
      "new",
      "timer_toggle",
      "filter",
      "focus_mode",
      "toggle_sidebar",
      ...NAV_IDS.map((id) => `go.${id}`),
    ]);
    for (const def of SHORTCUTS) {
      expect(Object.hasOwn(fr, def.labelKey)).toBe(true);
      expect(Object.hasOwn(fr, `shortcuts.group.${def.group}`)).toBe(true);
    }
  });

  it("has unique chords, ⌘1…⌘9 in sidebar order, and only ⌘K, ⌘,, ⌥⌘T and ⇧⌘↩ allowed in editable targets", () => {
    expect(new Set(SHORTCUTS.map((s) => s.chord)).size).toBe(SHORTCUTS.length);
    expect(SHORTCUTS.filter((s) => s.id.startsWith("go.")).map((s) => s.chord)).toEqual(
      NAV_IDS.map((_, i) => `Mod+${i + 1}`),
    );
    expect(SHORTCUTS.filter((s) => s.allowInEditable).map((s) => s.id)).toEqual([
      "search",
      "settings",
      "toasts",
      "focus_mode",
    ]);
  });

  it("formats chords in macOS notation", () => {
    expect(formatChord("Mod+K")).toBe("⌘K");
    expect(formatChord("Ctrl+Mod+S")).toBe("⌃⌘S");
    expect(formatChord("Mod+,")).toBe("⌘,");
    expect(formatChord("Mod+/")).toBe("⌘/");
    expect(formatChord("Mod+Shift+Z")).toBe("⇧⌘Z");
    expect(formatChord("Alt+Mod+H")).toBe("⌥⌘H");
    expect(chordOf("go.clients")).toBe("⌘2");
    expect(chordOf("toggle_sidebar")).toBe("⌃⌘S");
    expect(formatChord("Shift+Mod+Enter")).toBe("⇧⌘↩");
    expect(chordOf("focus_mode")).toBe("⇧⌘↩");
  });

  it("matches a keydown exactly (extra modifiers do not match)", () => {
    const key = (init: KeyboardEventInit) => shortcutFor(new KeyboardEvent("keydown", init))?.id;
    expect(key({ key: "k", metaKey: true })).toBe("search");
    expect(key({ key: "K", metaKey: true })).toBe("search");
    expect(key({ key: "k", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(key({ key: "k" })).toBeUndefined();
    expect(key({ key: "s", metaKey: true, ctrlKey: true })).toBe("toggle_sidebar");
    expect(key({ key: "s", metaKey: true })).toBeUndefined();
    expect(key({ key: "Enter", metaKey: true, shiftKey: true })).toBe("focus_mode");
    expect(key({ key: "Enter", metaKey: true })).toBeUndefined();
    expect(key({ key: "9", metaKey: true })).toBe("go.agenda");
  });

  it('matches ⌥⌘T by physical key (⌥T types "†" on a Mac) and keeps ⌘T for the timer', () => {
    const key = (init: KeyboardEventInit) => shortcutFor(new KeyboardEvent("keydown", init))?.id;
    expect(key({ key: "†", code: "KeyT", metaKey: true, altKey: true })).toBe("toasts");
    expect(key({ key: "t", metaKey: true, altKey: true })).toBe("toasts");
    expect(key({ key: "t", metaKey: true })).toBe("timer_toggle");
    expect(key({ key: "†", code: "KeyT", altKey: true })).toBeUndefined();
    expect(formatChord("Alt+Mod+T")).toBe("⌥⌘T");
  });

  it("matches AZERTY: digits by physical key, and `/` typed with Shift", () => {
    const key = (init: KeyboardEventInit) => shortcutFor(new KeyboardEvent("keydown", init))?.id;
    expect(key({ key: "&", code: "Digit1", metaKey: true })).toBe("go.dashboard");
    expect(key({ key: "1", code: "Digit1", metaKey: true, shiftKey: true })).toBe("go.dashboard");
    expect(key({ key: "!", code: "Digit1", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(key({ key: "/", code: "Slash", metaKey: true, shiftKey: true })).toBe("shortcuts_help");
  });
});

describe("keyboard dispatch", () => {
  it("runs a global handler and prevents the default", async () => {
    const { spies } = mount([["search"]]);
    const event = new KeyboardEvent("keydown", { key: "k", metaKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await press("{Meta>}k{/Meta}");
    expect(spies.get("search:global")).toHaveBeenCalledTimes(2);
  });

  it("swallows a chord with no handler (no beep, no menu)", async () => {
    mount([]);
    const event = new KeyboardEvent("keydown", { key: "t", metaKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("ignores keys that are not registered and events a child already handled", () => {
    const { spies } = mount([["search"]]);
    const plain = new KeyboardEvent("keydown", { key: "x", metaKey: true, cancelable: true });
    window.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    const handled = new KeyboardEvent("keydown", { key: "k", metaKey: true, cancelable: true });
    handled.preventDefault();
    window.dispatchEvent(handled);
    expect(spies.get("search:global")).not.toHaveBeenCalled();
  });

  it("does not repeat while a key is held, but still blocks the default", () => {
    const { spies } = mount([["search"]]);
    const held = new KeyboardEvent("keydown", { key: "k", metaKey: true, repeat: true, cancelable: true });
    window.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    expect(spies.get("search:global")).not.toHaveBeenCalled();
  });

  it("calls the latest handler after a re-render", () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = renderHook(
      ({ handler }) => {
        useShortcutListener();
        useShortcutHandler("search", handler);
      },
      { initialProps: { handler: first } },
    );
    view.rerender({ handler: second });
    dispatchShortcut("search", "keyboard");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("stops after unmount", () => {
    const { spies, view } = mount([["search"]]);
    view.unmount();
    expect(dispatchShortcut("search", "keyboard")).toBe(false);
    expect(spies.get("search:global")).not.toHaveBeenCalled();
  });
});

const spies = { search: vi.fn(), settings: vi.fn(), newItem: vi.fn(), goClients: vi.fn() };

function Field() {
  useShortcutListener();
  useShortcutHandler("search", spies.search);
  useShortcutHandler("settings", spies.settings);
  useShortcutHandler("new", spies.newItem);
  useShortcutHandler("go.clients", spies.goClients);
  return (
    <>
      <input aria-label="champ" />
      <textarea aria-label="zone" />
      <div contentEditable suppressContentEditableWarning>
        <p>texte</p>
      </div>
      <input type="checkbox" aria-label="case" />
    </>
  );
}
describe("editable targets", () => {
  beforeEach(() => {
    for (const spy of Object.values(spies)) spy.mockClear();
  });

  it("fires only ⌘K and ⌘, in an input, and still blocks the default of the others", async () => {
    render(<Field />);
    await userEvent.click(screen.getByLabelText("champ"));
    await press("{Meta>}k{/Meta}");
    await press("{Meta>},{/Meta}");
    await press("{Meta>}n{/Meta}");
    await press("{Meta>}2{/Meta}");
    expect(spies.search).toHaveBeenCalledTimes(1);
    expect(spies.settings).toHaveBeenCalledTimes(1);
    expect(spies.newItem).not.toHaveBeenCalled();
    expect(spies.goClients).not.toHaveBeenCalled();
    const blocked = new KeyboardEvent("keydown", { key: "n", metaKey: true, cancelable: true, bubbles: true });
    screen.getByLabelText("champ").dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);
  });

  it("treats a textarea and a contenteditable (and its children) as editable", async () => {
    render(<Field />);
    await userEvent.click(screen.getByLabelText("zone"));
    await press("{Meta>}n{/Meta}");
    screen.getByText("texte").focus();
    screen.getByText("texte").dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true }));
    expect(spies.newItem).not.toHaveBeenCalled();
  });

  it("fires everything on a checkbox or the page", async () => {
    render(<Field />);
    await userEvent.click(screen.getByLabelText("case"));
    await press("{Meta>}n{/Meta}");
    expect(spies.newItem).toHaveBeenCalledTimes(1);
  });

  it("classifies targets", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(document.body)).toBe(false);
    expect(isEditableTarget(document.createElement("select"))).toBe(true);
    const input = document.createElement("input");
    input.type = "search";
    expect(isEditableTarget(input)).toBe(true);
  });
});

describe("scopes", () => {
  it("lets a page handler win over the global one, and gives it back on unmount", () => {
    const globalNew = vi.fn();
    const pageNew = vi.fn();
    const g = renderHook(() => useShortcutHandler("new", globalNew));
    const p = renderHook(() => usePageNew(pageNew));
    dispatchShortcut("new", "keyboard");
    expect(pageNew).toHaveBeenCalledTimes(1);
    expect(globalNew).not.toHaveBeenCalled();
    p.unmount();
    dispatchShortcut("new", "keyboard");
    expect(globalNew).toHaveBeenCalledTimes(1);
    g.unmount();
  });

  it("suspends page and global handlers while a modal is open, except ⌘,", () => {
    const search = vi.fn();
    const settings = vi.fn();
    const filter = vi.fn();
    const modalSearch = vi.fn();
    renderHook(() => {
      useShortcutHandler("search", search);
      useShortcutHandler("settings", settings);
      useShortcutHandler("filter", filter, "page");
    });
    const open = renderHook(() => useShortcutHandler("search", modalSearch, "modal"));
    expect(dispatchShortcut("search", "keyboard")).toBe(true);
    expect(modalSearch).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
    expect(dispatchShortcut("filter", "keyboard")).toBe(false);
    expect(filter).not.toHaveBeenCalled();
    expect(dispatchShortcut("settings", "keyboard")).toBe(true);
    expect(settings).toHaveBeenCalledTimes(1);
    open.unmount();
    expect(dispatchShortcut("filter", "keyboard")).toBe(true);
  });

  it("counts useModalOpen(true) as a modal, and releases it when closed", () => {
    const filter = vi.fn();
    renderHook(() => useShortcutHandler("filter", filter, "page"));
    const modal = renderHook(({ open }) => useModalOpen(open), { initialProps: { open: true } });
    expect(dispatchShortcut("filter", "keyboard")).toBe(false);
    modal.rerender({ open: false });
    expect(dispatchShortcut("filter", "keyboard")).toBe(true);
    modal.unmount();
  });
});

function Page({ fieldRef }: { fieldRef: RefObject<HTMLInputElement | null> }) {
  usePageFilter(fieldRef);
  return <input ref={fieldRef} defaultValue="abc" aria-label="filtre" />;
}

describe("page helpers", () => {
  it("usePageFilter focuses and selects the field, and does nothing without one", () => {
    const ref = createRef<HTMLInputElement>();
    const { unmount } = render(<Page fieldRef={ref} />);
    dispatchShortcut("filter", "keyboard");
    const input = screen.getByLabelText<HTMLInputElement>("filtre");
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(3);
    unmount();
    const empty = createRef<HTMLInputElement>();
    renderHook(() => usePageFilter(empty));
    expect(() => dispatchShortcut("filter", "keyboard")).not.toThrow();
  });
});

describe("suppressed shortcuts", () => {
  it("run no handler while held, by keyboard or menu, and come back when the last holder lets go", () => {
    const go = vi.fn();
    const search = vi.fn();
    renderHook(() => {
      useShortcutListener();
      useShortcutHandler("go.dashboard", go);
      useShortcutHandler("search", search);
    });
    const first = renderHook(({ on }) => useSuppressedShortcuts(["go.dashboard"], on), { initialProps: { on: true } });
    const second = renderHook(() => useSuppressedShortcuts(["go.dashboard"]));
    const press = () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", metaKey: true, bubbles: true, cancelable: true }),
      );
    // Still owned: the keystroke is prevented, so WebKit does not hand it to the native menu.
    expect(press()).toBe(false);
    expect(dispatchShortcut("go.dashboard", "menu")).toBe(false);
    expect(dispatchShortcut("search", "keyboard")).toBe(true);
    first.rerender({ on: false });
    expect(dispatchShortcut("go.dashboard", "keyboard")).toBe(false);
    second.unmount();
    expect(dispatchShortcut("go.dashboard", "keyboard")).toBe(true);
    expect(go).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("an empty list holds nothing", () => {
    const go = vi.fn();
    renderHook(() => {
      useShortcutHandler("go.dashboard", go);
      useSuppressedShortcuts([]);
    });
    expect(dispatchShortcut("go.dashboard", "keyboard")).toBe(true);
  });
});

describe("menu origin", () => {
  it("runs the same handler as a keystroke", () => {
    const toggle = vi.fn();
    renderHook(() => useShortcutHandler("toggle_sidebar", toggle));
    expect(dispatchShortcut("toggle_sidebar", "menu")).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("drops a menu event within 100 ms of the keystroke, and runs it after", () => {
    const help = vi.fn();
    renderHook(() => {
      useShortcutListener();
      useShortcutHandler("shortcuts_help", help);
    });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", metaKey: true, bubbles: true }));
    vi.setSystemTime(clock + 99);
    expect(dispatchShortcut("shortcuts_help", "menu")).toBe(false);
    expect(help).toHaveBeenCalledTimes(1);
    vi.setSystemTime(clock + 100);
    expect(dispatchShortcut("shortcuts_help", "menu")).toBe(true);
    expect(help).toHaveBeenCalledTimes(2);
  });

  it("only guards the same id, and never guards keyboard after keyboard", () => {
    const a = vi.fn();
    const b = vi.fn();
    renderHook(() => {
      useShortcutListener();
      useShortcutHandler("search", a);
      useShortcutHandler("new", b);
    });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    expect(dispatchShortcut("new", "menu")).toBe(true);
    expect(dispatchShortcut("search", "keyboard")).toBe(true);
  });

  it("drops the menu echo of a chord the keyboard swallowed (editable target, key repeat)", () => {
    const newItem = vi.fn();
    const timer = vi.fn();
    renderHook(() => {
      useShortcutListener();
      useShortcutHandler("new", newItem);
      useShortcutHandler("timer_toggle", timer);
    });
    const input = render(<input aria-label="champ" />).container.querySelector("input");
    input?.focus();
    input?.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true, cancelable: true }));
    expect(dispatchShortcut("new", "menu")).toBe(false);
    document.body.focus();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "t", metaKey: true, repeat: true, bubbles: true, cancelable: true }),
    );
    expect(dispatchShortcut("timer_toggle", "menu")).toBe(false);
    expect(newItem).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    vi.setSystemTime(clock + 100);
    expect(dispatchShortcut("new", "menu")).toBe(true);
    expect(dispatchShortcut("timer_toggle", "menu")).toBe(true);
  });

  it("skips the editable check (a menu click always runs) and obeys the modal rules", () => {
    const newItem = vi.fn();
    render(<input aria-label="champ" />)
      .container.querySelector("input")
      ?.focus();
    renderHook(() => useShortcutHandler("new", newItem));
    expect(dispatchShortcut("new", "menu")).toBe(true);
    renderHook(() => useModalOpen(true));
    expect(dispatchShortcut("new", "menu")).toBe(false);
    expect(newItem).toHaveBeenCalledTimes(1);
  });
});

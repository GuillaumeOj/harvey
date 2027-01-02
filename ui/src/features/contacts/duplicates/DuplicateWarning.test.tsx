import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FORM_BANNER_ATTRIBUTE } from "@/components/ui-kit/FormBanner";
import type { DuplicateCandidate } from "@/lib/ipc";
import { duplicateCandidate } from "@/test/contacts";
import { DuplicateChecking } from "./DuplicateChecking";
import { DuplicateWarning, type DuplicateWarningProps } from "./DuplicateWarning";

const candidate = (over: Partial<DuplicateCandidate> = {}) =>
  duplicateCandidate({ criteria: ["email", "phone"], ...over });

const three = [
  candidate(),
  candidate({ id: "b", display_name: "Helene Aubry", criteria: ["phone"] }),
  candidate({ id: "c", display_name: "Aubry SAS", kind: "company", criteria: ["siren"], archived: true }),
];

const panel = (props: Partial<DuplicateWarningProps> = {}) => (
  <DuplicateWarning candidates={[candidate()]} onOpen={() => {}} {...props} />
);

describe("DuplicateWarning", () => {
  it("shows nothing but an empty live region without candidates", () => {
    const { container } = render(panel({ candidates: [] }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(container.children).toHaveLength(1);
  });

  it("announces the title when candidates appear and when their number changes", () => {
    const view = render(panel({ candidates: [] }));
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    view.rerender(panel());
    expect(region).toHaveTextContent("Un contact semblable existe déjà");
    view.rerender(panel({ candidates: three }));
    expect(region).toHaveTextContent("3 contacts semblables existent déjà");
  });

  it("lists each candidate with its criteria and its archived badge", () => {
    render(panel({ candidates: three }));
    const rows = within(screen.getByRole("list", { name: "3 contacts semblables existent déjà" })).getAllByRole(
      "listitem",
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Même courriel · Même téléphone");
    expect(rows[1]).toHaveTextContent("Même téléphone");
    expect(rows[2]).toHaveTextContent("Même SIREN");
    expect(rows.map((row) => row.textContent?.includes("Archivée"))).toEqual([false, false, true]);
  });

  it("opens a candidate, and offers no « Utiliser ce contact » without onUse", () => {
    const onOpen = vi.fn();
    render(panel({ onOpen }));
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir la fiche : Hélène Aubry" }));
    expect(onOpen).toHaveBeenCalledWith(candidate());
    expect(screen.queryByText("Utiliser ce contact")).not.toBeInTheDocument();
  });

  it("offers « Utiliser ce contact » first when the caller takes it", () => {
    const onUse = vi.fn();
    const onOpen = vi.fn();
    render(panel({ onUse, onOpen }));
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Utiliser ce contact : Hélène Aubry",
      "Ouvrir la fiche : Hélène Aubry",
    ]);
    for (const button of buttons) {
      expect(button).toHaveAttribute("type", "button");
      fireEvent.click(button);
    }
    expect(onUse).toHaveBeenCalledWith(candidate());
    expect(onOpen).toHaveBeenCalledWith(candidate());
  });

  it("swaps the icon for a spinner while checking", () => {
    const view = render(panel());
    expect(view.container.querySelector(".animate-spin")).toBeNull();
    view.rerender(panel({ checking: true }));
    expect(view.container.querySelector(".animate-spin")).not.toBeNull();
  });

  it("leaves the focus where it is", () => {
    const view = render(<input aria-label="Nom" />);
    screen.getByRole("textbox").focus();
    view.rerender(
      <>
        <input aria-label="Nom" />
        {panel()}
      </>,
    );
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("has no axe violation, with and without « Utiliser ce contact »", async () => {
    for (const onUse of [undefined, () => {}]) {
      const view = render(
        <main>
          {panel({ candidates: three, onUse })}
          <DuplicateChecking />
        </main>,
      );
      const result = await act(() => axe.run(view.baseElement, { rules: { "color-contrast": { enabled: false } } }));
      expect(result.violations).toEqual([]);
      view.unmount();
    }
  });
});

describe("DuplicateWarning scrolling", () => {
  afterEach(() => vi.restoreAllMocks());

  const box = (y: number, h: number) => ({ top: y, bottom: y + h, height: h }) as DOMRect;

  /** The panel and a focused field, before or after it, in a scrolling body. */
  function mount(field: "before" | "after") {
    const input = <input aria-label="Nom" />;
    const tree = (candidates: DuplicateCandidate[]) => (
      <section style={{ overflowY: "auto", paddingBottom: "24px" }}>
        {field === "before" && input}
        <DuplicateWarning candidates={candidates} onOpen={() => {}} />
        {field === "after" && input}
      </section>
    );
    const view = render(tree([]));
    screen.getByRole("textbox").focus();
    return {
      scroller: view.container.querySelector("section") as HTMLElement,
      show: (candidates: DuplicateCandidate[]) => view.rerender(tree(candidates)),
    };
  }

  /** A scrolling body 100 to 500, the panel and its first row where each case says. */
  function layout({ top, height, field = 400 }: { top: number; height: number; field?: number }) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(this: Element) {
      if (this.tagName === "SECTION") return box(100, 400);
      if (this.tagName === "INPUT") return box(field, 36);
      if (this.tagName === "LI") return box(top + 30, 60);
      return box(top, height);
    });
    return mount("before");
  }

  it("shows the whole panel, once", () => {
    const { scroller, show } = layout({ top: 450, height: 120 });
    show([candidate()]);
    expect(scroller.scrollTop).toBe(94);
    show(three);
    expect(scroller.scrollTop).toBe(94);
  });

  it("does not scroll a panel already in view", () => {
    const { scroller, show } = layout({ top: 200, height: 120 });
    show([candidate()]);
    expect(scroller.scrollTop).toBe(0);
  });

  it("shows the title and first row of a panel too tall", () => {
    const { scroller, show } = layout({ top: 450, height: 600 });
    show(three);
    expect(scroller.scrollTop).toBe(40);
  });

  it("keeps the focused field in view", () => {
    const { scroller, show } = layout({ top: 450, height: 300, field: 130 });
    show(three);
    expect(scroller.scrollTop).toBe(26);
  });

  it.each([
    ["keeps an error in view when no field has the focus", false, 110, 6],
    ["shows the panel rather than an error while a field is being typed in", true, 110, 94],
    ["shows the panel when the error is already scrolled out of view", false, 20, 94],
  ])("%s", (_label, typing, top, scrolled) => {
    const { scroller, show } = layout({ top: 450, height: 120 });
    const error = document.createElement("p");
    error.setAttribute(FORM_BANNER_ATTRIBUTE, "");
    error.getBoundingClientRect = () => ({ top, bottom: top + 44, height: 44 }) as DOMRect;
    scroller.prepend(error);
    if (!typing) screen.getByRole("textbox").blur();
    show([candidate()]);
    expect(scroller.scrollTop).toBe(scrolled);
  });

  /** A field after the panel, 300 px down the page, pushed by the height of the panel and by what is scrolled. */
  function layoutBefore({ anchored = false }: { anchored?: boolean } = {}) {
    const ROW = 60;
    const GAP = 16;
    const rows = () => document.querySelectorAll("li").length;
    const shift = () => (rows() > 0 ? rows() * ROW + GAP : 0);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(this: Element) {
      const scrolled = document.querySelector("section")?.scrollTop ?? 0;
      if (this.tagName === "SECTION") return box(100, 400);
      if (this.tagName === "INPUT") return box(300 + (anchored ? 0 : shift()) - scrolled, 36);
      return box(284 - scrolled, rows() * ROW);
    });
    return mount("after");
  }

  it("does not move a focused field after the panel, when it appears, changes size or goes", () => {
    const { scroller, show } = layoutBefore();
    const steps: [DuplicateCandidate[], number][] = [
      [[candidate()], 76],
      [three, 196],
      [[candidate()], 76],
      [[], 0],
    ];
    for (const [candidates, scrolled] of steps) {
      show(candidates);
      expect(scroller.scrollTop).toBe(scrolled);
      expect(screen.getByRole("textbox").getBoundingClientRect().top).toBe(300);
    }
  });

  it("does not move the field whose list is open, the focus being in the list", () => {
    const { scroller, show } = layoutBefore();
    const field = screen.getByRole("textbox");
    field.setAttribute("aria-expanded", "true");
    field.setAttribute("aria-controls", "open-list");
    render(
      <div id="open-list">
        <button type="button">Option</button>
      </div>,
    );
    screen.getByRole("button", { name: "Option" }).focus();
    show([candidate()]);
    expect(scroller.scrollTop).toBe(76);
    expect(field.getBoundingClientRect().top).toBe(300);
  });

  it("corrects nothing when the browser already kept the field in place", () => {
    const { scroller, show } = layoutBefore({ anchored: true });
    show([candidate()]);
    expect(scroller.scrollTop).toBe(0);
  });

  it("does not scroll for the focus inside the panel", () => {
    const { scroller, show } = layoutBefore();
    show([candidate()]);
    screen.getByRole("button").focus();
    const { scrollTop } = scroller;
    show(three);
    expect(scroller.scrollTop).toBe(scrollTop);
  });

  it("does nothing outside a scrolling body", () => {
    render(panel());
    expect(screen.getByRole("list")).toBeInTheDocument();
  });
});

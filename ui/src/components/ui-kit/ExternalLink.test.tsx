import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExternalLink } from "./ExternalLink";

let urls: string[] = [];

beforeEach(() => {
  urls = [];
  mockIPC((cmd, args) => {
    if (cmd === "link_open") urls.push((args as { url: string }).url);
    return null;
  });
});
afterEach(() => clearMocks());

const URL = "https://exemple.test/dossier";

/** Fires `event` and says whether the default navigation was prevented. */
function prevented(event: Event, target: Element): boolean {
  fireEvent(target, event);
  return event.defaultPrevented;
}

describe("ExternalLink", () => {
  it.each([
    ["click", {}],
    ["⌘-click", { metaKey: true }],
  ])("opens through link_open on %s and never navigates", (_name, init) => {
    render(<ExternalLink href={URL}>Portail</ExternalLink>);
    const link = screen.getByRole("link");
    expect(prevented(createEvent.click(link, init), link)).toBe(true);
    expect(urls).toEqual([URL]);
  });

  it("opens on Enter", async () => {
    render(<ExternalLink href={URL}>Portail</ExternalLink>);
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole("link")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(urls).toEqual([URL]);
  });

  it("opens on a middle click, not on the right button's auxclick", () => {
    render(<ExternalLink href={URL}>Portail</ExternalLink>);
    const link = screen.getByRole("link");
    const auxClick = (button: number) => new MouseEvent("auxclick", { bubbles: true, cancelable: true, button });
    expect(prevented(auxClick(2), link)).toBe(true);
    expect(urls).toEqual([]);
    expect(prevented(auxClick(1), link)).toBe(true);
    expect(urls).toEqual([URL]);
  });

  it("an https link carries a hidden icon and says it opens the browser; the URL is its default text", () => {
    render(<ExternalLink href={URL} />);
    const link = screen.getByRole("link", { name: /dossier\s*\(ouvre le navigateur\)$/ });
    expect(link).toHaveTextContent(`${URL} (ouvre le navigateur)`, { normalizeWhitespace: false });
    expect(link).toHaveAttribute("href", URL);
    expect(link).not.toHaveAttribute("title");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(link).toHaveClass("inline", "wrap-anywhere");
  });

  it("keeps the last character of a text label on the icon's line", () => {
    render(<ExternalLink href={URL}>Portail é</ExternalLink>);
    const link = screen.getByRole("link");
    const together = link.querySelector("svg")?.parentElement;
    expect(together).toHaveClass("whitespace-nowrap");
    expect(together?.textContent).toBe("é");
    expect(link).toHaveTextContent("Portail é (ouvre le navigateur)");
  });

  it("thickens its underline on its own hover only, not on the hover of a row around it", () => {
    render(<ExternalLink href={URL}>Portail</ExternalLink>);
    const link = screen.getByRole("link");
    expect(link).toHaveClass("group/link");
    expect(link).not.toHaveClass("group");
    expect(link.firstElementChild).toHaveClass("group-hover/link:decoration-2", "group-active/link:decoration-2");
  });

  it("leaves the screen-reader suffix and the word joiner out of a copy", () => {
    render(
      <ExternalLink href={URL}>
        <em>Portail</em>
      </ExternalLink>,
    );
    expect(screen.getByText("(ouvre le navigateur)")).toHaveClass("select-none");
    expect(screen.getByRole("link").querySelector('[aria-hidden="true"]:not(svg)')).toHaveClass("select-none");
  });

  it("glues the icon to a label that is not a string", () => {
    render(
      <ExternalLink href={URL}>
        <em>Portail</em>
      </ExternalLink>,
    );
    expect(screen.getByRole("link").querySelector("svg")?.parentElement?.textContent).toBe("\u2060");
  });

  it.each(["mailto:contact@exemple.test", "tel:+33199001234", "harvey://matter/x"])("%s has no icon", (href) => {
    render(<ExternalLink href={href}>Contact</ExternalLink>);
    const link = screen.getByRole("link", { name: "Contact" });
    expect(link.querySelector("svg")).toBeNull();
  });

  it("alone on a line: cut text, the URL as tooltip, the caller's classes", () => {
    render(<ExternalLink href={URL} truncate className="corps" />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("title", URL);
    expect(link).toHaveClass("inline-flex", "max-w-full", "corps");
    expect(link.firstElementChild).toHaveClass("truncate", "min-w-0");
  });
});

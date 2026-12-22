// Selector convention (docs/testing-e2e.md): locate elements by accessible role + name, by label,
// or by data-testid (kebab-case, `<area>-<thing>`). Never by CSS class or DOM structure:
// those change with every restyle and say nothing about what the user sees.
//
// Each helper returns a string for `$()` / `$$()`. The server offers no role/name locator, so the
// strings are plain xpath/css (works on any W3C driver) or WebdriverIO's client-side `aria/` strategy.

/** Elements whose implicit (tag) role is the key; an explicit `role` attribute always counts too. */
const IMPLICIT_TAGS: Record<string, readonly string[]> = {
  button: ["button"],
  heading: ["h1", "h2", "h3", "h4", "h5", "h6"],
  textbox: ["input", "textarea"],
  link: ["a"],
  navigation: ["nav"],
  main: ["main"],
};

function xpathLiteral(text: string): string {
  if (!text.includes('"')) return `"${text}"`;
  const parts = text.split('"').map((part) => `"${part}"`);
  return `concat(${parts.join(`, '"', `)})`;
}

/** Accessible role + name, e.g. `byRole("button", "Commencer")`. Name = aria-label or own text. */
export function byRole(role: string, name: string): string {
  const literal = xpathLiteral(name);
  const tags = (IMPLICIT_TAGS[role] ?? []).map((tag) => `self::${tag}`);
  const roleTest = [`@role=${xpathLiteral(role)}`, ...tags].join(" or ");
  return `//*[(${roleTest}) and (@aria-label=${literal} or normalize-space(.)=${literal})]`;
}

/** Element by its accessible name or label, e.g. `byLabel("e2e-probe")` (WebdriverIO `aria/` strategy). */
export function byLabel(text: string): string {
  return `aria/${text}`;
}

/** `data-testid` attribute, e.g. `byTestId("app-info")`. */
export function byTestId(id: string): string {
  return `[data-testid="${id}"]`;
}

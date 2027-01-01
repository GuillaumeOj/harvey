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
  // A `section` is a region only once it has a name.
  region: ["section[@aria-label or @aria-labelledby]"],
};

function xpathLiteral(text: string): string {
  if (!text.includes('"')) return `"${text}"`;
  const parts = text.split('"').map((part) => `"${part}"`);
  return `concat(${parts.join(`, '"', `)})`;
}

function roleTest(role: string): string {
  const tags = (IMPLICIT_TAGS[role] ?? []).map((tag) => `self::${tag}`);
  return [`@role=${xpathLiteral(role)}`, ...tags].join(" or ");
}

/** Accessible role + name, e.g. `byRole("button", "Commencer")`. Name = aria-label or own text. */
export function byRole(role: string, name: string): string {
  const literal = xpathLiteral(name);
  return `//*[(${roleTest(role)}) and (@aria-label=${literal} or normalize-space(.)=${literal})]`;
}

/** Like `byRole`, for a name that ends with a value (a date, a key chord). */
export function byRoleStartingWith(role: string, prefix: string): string {
  const literal = xpathLiteral(prefix);
  const name = `starts-with(@aria-label, ${literal}) or (not(@aria-label) and starts-with(normalize-space(.), ${literal}))`;
  return `//*[(${roleTest(role)}) and (${name})]`;
}

/** The element of a role whose `value` is `value`: to pick the option of an exact record, when names can be the same. */
export function byRoleAndValue(role: string, value: string): string {
  return `//*[(${roleTest(role)}) and @value=${xpathLiteral(value)}]`;
}

/** An element of a role that shows `text` in one of its parts, e.g. a table row by one of its cells. */
export function byRoleContaining(role: string, text: string): string {
  return `//*[(${roleTest(role)}) and .//*[normalize-space(.)=${xpathLiteral(text)}]]`;
}

/** The control of a `<label>`. A label may go on with a mark, e.g. « (facultatif) ». */
export function byField(label: string): string {
  const name = `normalize-space(.)=${xpathLiteral(label)} or starts-with(normalize-space(.), ${xpathLiteral(`${label}(`)})`;
  return `//*[@id=//label[${name}]/@for]`;
}

/** `selector` (one of the xpath ones here), looked for inside the elements of `container` only. */
export function within(container: string, selector: string): string {
  return `${container}${selector}`;
}

const innermost = (test: string) => `//*[${test} and not(.//*[${test}])]`;

/** The innermost element that shows exactly `text`. */
export function byText(text: string): string {
  return innermost(`normalize-space(.)=${xpathLiteral(text)}`);
}

/** The innermost element whose text starts with `prefix`. */
export function byTextStartingWith(prefix: string): string {
  return innermost(`starts-with(normalize-space(.), ${xpathLiteral(prefix)})`);
}

/** Element by its accessible name or label, e.g. `byLabel("e2e-probe")` (WebdriverIO `aria/` strategy). */
export function byLabel(text: string): string {
  return `aria/${text}`;
}

/** `data-testid` attribute, e.g. `byTestId("app-info")`. */
export function byTestId(id: string): string {
  return `[data-testid="${id}"]`;
}

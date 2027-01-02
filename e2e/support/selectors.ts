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
  radio: ['input[@type="radio"]'],
  link: ["a"],
  navigation: ["nav"],
  main: ["main"],
  listitem: ["li"],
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

/** The name of an element: its `aria-label`, or its text when it has none. Not `aria-labelledby`: `byRoleLabelledBy`. */
const NAME = "normalize-space(@aria-label | self::*[not(@aria-label)])";

/** Accessible role + name, e.g. `byRole("button", "Commencer")`. */
export function byRole(role: string, name: string): string {
  return `//*[(${roleTest(role)}) and ${NAME}=${xpathLiteral(name)}]`;
}

/** Like `byRole`, for a name that ends with a value (a date, a key chord). */
export function byRoleStartingWith(role: string, prefix: string): string {
  return `//*[(${roleTest(role)}) and starts-with(${NAME}, ${xpathLiteral(prefix)})]`;
}

/** Like `byRole`, for an element that another one names (`aria-labelledby`), e.g. a group of Réglages by its title. */
export function byRoleLabelledBy(role: string, title: string): string {
  return `//*[(${roleTest(role)}) and @aria-labelledby=//*[normalize-space(.)=${xpathLiteral(title)}]/@id]`;
}

/** The element of a role whose `value` is `value`: to pick the option of an exact record, when names can be the same. */
export function byRoleAndValue(role: string, value: string): string {
  return `//*[(${roleTest(role)}) and @value=${xpathLiteral(value)}]`;
}

/** Predicates: each of `texts` is shown by a part of the element. A no-break space (« 732 829 320 ») counts as a space. */
function showing(texts: readonly string[]): string {
  const name = 'normalize-space(translate(., "\u00a0\u202f", "  "))';
  // In `texts` too: many labels have one (« Erreur : »).
  const spaced = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
  return texts.map((text) => `[.//*[${name}=${xpathLiteral(spaced(text))}]]`).join("");
}

/** An element of a role that shows each of `texts` in one of its parts, e.g. a table row by several of its cells. */
export function byRoleShowing(role: string, ...texts: readonly string[]): string {
  return `//*[${roleTest(role)}]${showing(texts)}`;
}

/** The title of a page, its only `h1`. The headings of its cards can have the name of another page (« Sociétés »). */
export function byPageTitle(title: string): string {
  return `//h1[normalize-space(.)=${xpathLiteral(title)}]`;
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

/** `byTestId` in xpath, to go on with `within`, for an element that shows each of `texts` in one of its parts. */
export function byTestIdShowing(id: string, ...texts: readonly string[]): string {
  return `//*[@data-testid=${xpathLiteral(id)}]${showing(texts)}`;
}

/** The elements of an xpath `selector` that hold one of the xpath `inner`. */
export function having(selector: string, inner: string): string {
  return `${selector}[.${inner}]`;
}

/** An element with `text` as a text of its own, beside other elements. `byText` wants it to have no other text. */
export function byOwnText(text: string): string {
  return `//*[text()[normalize-space(.)=${xpathLiteral(text)}]]`;
}

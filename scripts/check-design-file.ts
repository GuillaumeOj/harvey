#!/usr/bin/env bun
// check-design-file: the organisation rules of Harvey.figcraft that a program can check (docs/design-file.md).
// Contract: .orchestrator/features/refactor-figcraft-file/api-contract.md. Run by hand: the file is not in the repo.
// Reads only. No third-party dependency (node built-ins, and `unzip` to read the .figcraft zip).

import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const USAGE = "usage: bun scripts/check-design-file.ts <path to a .figcraft file>";

const DIVIDER_PREFIX = "--- ";

/**
 * The pages in their order, by group. In the file, a `--- <Group>` divider page opens each named group. On the pages of a
 * `screen` group, every top-level layer is a section and frames come in light/dark pairs.
 */
const GROUPS: readonly { name?: string; screen?: true; pages: readonly string[] }[] = [
  { pages: ["Read me"] },
  { name: "Foundations", pages: ["Brand guide", "App icon", "Components", "UI kit"] },
  {
    name: "Main window",
    screen: true,
    pages: ["App shell", "Dashboard", "Clients", "Prospects", "Matters", "People", "Companies", "Links"],
  },
  {
    name: "Editor",
    screen: true,
    pages: ["Editor · Writing", "Editor · Mentions and dates", "Editor · Autosave", "Editor · Focus mode"],
  },
  {
    name: "Settings window",
    screen: true,
    pages: [
      "Settings · Window",
      "Settings · General",
      "Settings · Choice lists",
      "Settings · Numbering",
      "Settings · Backup",
      "Settings · Startup",
      "Settings · About",
    ],
  },
  { name: "Onboarding", screen: true, pages: ["Onboarding"] },
  { name: "Drafts and archive", pages: ["Low-fi · Editor", "Low-fi · Mentions and dates", "Archive"] },
];

const PAGES: readonly string[] = GROUPS.flatMap(({ name, pages }) =>
  name ? [`${DIVIDER_PREFIX}${name}`, ...pages] : pages,
);
const SCREEN_GROUPS: ReadonlySet<string> = new Set(
  GROUPS.flatMap(({ name, screen }) => (screen && name ? [name] : [])),
);
/** The pages of the screen groups, and UI kit, which follows the same rules. */
const SCREEN_PAGES: ReadonlySet<string> = new Set([
  "UI kit",
  ...GROUPS.flatMap(({ screen, pages }) => (screen ? pages : [])),
]);

const COMPONENTS_PAGE = "Components";

/**
 * Section of the Components page -> name prefixes of its masters. A prefix ending in `/` matches the names that start
 * with it; any other one matches the name itself and `<prefix> / …`.
 */
const SECTIONS: Readonly<Record<string, readonly string[]>> = {
  "Icons · Lucide": ["Icon /"],
  "App icon": ["Icône Harvey /"],
  "Controls and forms": ["Control /", "Button /", "Checkbox", "Radio", "Icon button", "Keycap", "Form /", "Link /"],
  "Menus, tooltips, toasts and pickers": ["Menu /", "Tooltip", "Toast /", "Date picker /"],
  "Tables, badges and illustrations": ["Table row", "Status badge", "Illustration /"],
  "Window and settings": ["Window /", "Settings /"],
  "Choice lists": ["Ref /"],
  Editor: ["Editor /", "Chip /"],
  Onboarding: ["Onboarding /"],
  "Records and combobox": ["Record /", "Combobox"],
  "Clients and prospects": ["Client /"],
  Matters: ["Matter /"],
};

export interface Layer {
  id: number;
  name: string;
  type: string;
  parent?: number;
  children?: number[];
  /** `[a, b, c, d, x, y]`, absent at the origin. */
  transform?: number[];
  width?: number;
  height?: number;
  /** For an instance: the id of its master. */
  component?: number;
}

export interface Doc {
  pages: number[];
  nodes: Record<string, Layer>;
}

export type Rule =
  | "page-order"
  | "page-unknown"
  | "page-name"
  | "master-place"
  | "master-section"
  | "instance-link"
  | "loose-frame"
  | "overlap"
  | "theme-pair";

const WARNINGS: ReadonlySet<Rule> = new Set<Rule>(["page-unknown", "theme-pair"]);

export interface Problem {
  level: "error" | "warning";
  rule: Rule;
  page: string;
  layer: string;
  /** Absent for a page that is missing from the file. */
  id: number | undefined;
  message: string;
}

export interface Result {
  code: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

type Report = (rule: Rule, page: string, layer: { name: string; id?: number }, message: string) => void;

interface Page {
  layer: Layer;
  screen: boolean;
}

const childrenOf = (doc: Doc, layer: Layer): Layer[] => (layer.children ?? []).flatMap((id) => doc.nodes[id] ?? []);

const isMaster = (layer: Layer): boolean => layer.type === "component" || layer.type === "componentSet";

const isDivider = (page: Layer): boolean => page.name.startsWith("-") && !page.children?.length;

/** A longest increasing subsequence of distinct `values`: the listed pages that are already in order. */
function longestIncreasing(values: readonly number[]): Set<number> {
  const runs: number[][] = [];
  let best: number[] = [];
  for (const value of values) {
    let head: number[] = [];
    for (const run of runs) {
      if ((run.at(-1) ?? value) < value && run.length > head.length) head = run;
    }
    const run = [...head, value];
    runs.push(run);
    if (run.length > best.length) best = run;
  }
  return new Set(best);
}

/**
 * Page rules. Returns each page and whether it is a screen page: by the list for a known page (it may be misplaced in the
 * file), by the divider above it for an unknown one.
 */
function checkPages(doc: Doc, report: Report): Page[] {
  const pages: Page[] = [];
  /** The first occurrence of each listed page, by its place in the list, in the order of the file. */
  const listed = new Map<number, Layer>();
  let group: string | undefined;
  for (const id of doc.pages) {
    const layer = doc.nodes[id];
    if (!layer) throw new Error(`page ${id} is not in "nodes"`);
    const { name } = layer;
    const index = PAGES.indexOf(name);
    const divider = isDivider(layer);
    const listedDivider = index !== -1 && name.startsWith(DIVIDER_PREFIX);
    // A listed divider opens its group even with layers on it, which is reported below.
    if (divider || listedDivider) group = name.replace(/^-+\s*/, "");
    if (/#\d+/.test(name)) report("page-name", name, layer, "the name holds an issue number");

    if (index === -1) {
      report("page-unknown", name, layer, "not in the page list: add it there and to docs/design-file.md");
      if (!divider && group === undefined) report("page-order", name, layer, "not inside a group");
      pages.push({ layer, screen: SCREEN_GROUPS.has(group ?? "") });
      continue;
    }
    pages.push({ layer, screen: SCREEN_PAGES.has(name) });
    if (listed.has(index)) {
      report("page-order", name, layer, "present more than once");
      continue;
    }
    if (listedDivider && !divider) report("page-order", name, layer, "a divider must be empty");
    listed.set(index, layer);
  }
  // One moved page is one problem, not one for every page it jumped over.
  const ordered = longestIncreasing([...listed.keys()]);
  for (const [index, layer] of listed) {
    if (ordered.has(index)) continue;
    const place = index === 0 ? "it must be the first page" : `it goes after "${PAGES[index - 1]}"`;
    report("page-order", layer.name, layer, `out of order: ${place}`);
  }
  for (const [index, name] of PAGES.entries()) {
    if (!listed.has(index)) report("page-order", name, { name }, "missing");
  }
  return pages;
}

function expectedSection(name: string): string | undefined {
  const matches = (prefix: string) =>
    prefix.endsWith("/") ? name.startsWith(prefix) : name === prefix || name.startsWith(`${prefix} /`);
  return Object.keys(SECTIONS).find((section) => SECTIONS[section]?.some(matches));
}

/** What is wrong with the place of a master, given the sections around it. */
function masterProblem(page: string, master: string, sections: readonly string[]): [Rule, string] | undefined {
  if (page !== COMPONENTS_PAGE) return ["master-place", `a master must be on the ${COMPONENTS_PAGE} page`];
  const expected = expectedSection(master);
  if (expected === undefined) return ["master-section", "unknown name prefix"];
  if (!sections.includes(expected)) return ["master-section", `belongs in the section "${expected}"`];
  return undefined;
}

/** Master and instance rules, over every layer of a page. */
function checkLinks(doc: Doc, page: Layer, reachable: Set<number>, report: Report): void {
  const visit = (layer: Layer, parent: Layer, sections: readonly string[]): void => {
    // The variants of a set go where the set goes: only the set is reported.
    if (isMaster(layer) && parent.type !== "componentSet") {
      const problem = masterProblem(page.name, layer.name, sections);
      if (problem) report(problem[0], page.name, layer, problem[1]);
    }
    if (layer.type === "instance") {
      const master = layer.component;
      if (master === undefined || !reachable.has(master) || doc.nodes[master]?.type !== "component") {
        report("instance-link", page.name, layer, `its master (${master ?? "none"}) is not a component of the file`);
      }
    }
    const inside = layer.type === "section" ? [...sections, layer.name] : sections;
    for (const child of childrenOf(doc, layer)) visit(child, layer, inside);
  };
  for (const child of childrenOf(doc, page)) visit(child, page, []);
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function boxOf({ transform, width = 0, height = 0 }: Layer): Box {
  const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = transform ?? [];
  const xs = [0, a * width, c * height, a * width + c * height];
  const ys = [0, b * width, d * height, b * width + d * height];
  return {
    left: x + Math.min(...xs),
    top: y + Math.min(...ys),
    right: x + Math.max(...xs),
    bottom: y + Math.max(...ys),
  };
}

function checkOverlaps(page: string, siblings: Layer[], report: Report): void {
  // Layers that only touch do not overlap; the margin absorbs floating point noise.
  const margin = 0.01;
  const boxes = siblings.map((layer) => ({ layer, box: boxOf(layer) }));
  for (const [i, { layer, box }] of boxes.entries()) {
    for (const other of boxes.slice(i + 1)) {
      const width = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
      const height = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
      if (width > margin && height > margin) {
        report("overlap", page, layer, `overlaps "${other.layer.name}" (${other.layer.id})`);
      }
    }
  }
}

function checkThemePairs(page: string, frames: Layer[], report: Report): void {
  const names = new Set(frames.map((frame) => frame.name.toLowerCase()));
  for (const frame of frames) {
    const match = /^(.*[ \-/·])(light|dark)$/i.exec(frame.name);
    if (!match) continue;
    const [, stem = "", theme = ""] = match;
    const twin = theme.toLowerCase() === "light" ? "dark" : "light";
    if (!names.has(`${stem}${twin}`.toLowerCase())) {
      report("theme-pair", page, frame, `no "${twin}" twin in its section`);
    }
  }
}

/** Overlaps and theme pairs inside each section of a page, nested sections included. */
function checkSections(doc: Doc, page: string, layer: Layer, screen: boolean, report: Report): void {
  for (const section of childrenOf(doc, layer).filter((child) => child.type === "section")) {
    const frames = childrenOf(doc, section).filter((child) => child.type === "frame");
    checkOverlaps(page, frames, report);
    if (screen) checkThemePairs(page, frames, report);
    checkSections(doc, page, section, screen, report);
  }
}

function reachableIds(doc: Doc): Set<number> {
  const ids = new Set<number>(doc.pages);
  // A Set iterates over what is added during the loop, so this walks the whole tree.
  for (const id of ids) {
    for (const child of doc.nodes[id]?.children ?? []) ids.add(child);
  }
  return ids;
}

/** Every problem of the document, page rules first. */
export function check(doc: Doc): Problem[] {
  const problems: Problem[] = [];
  const report: Report = (rule, page, layer, message) => {
    const level = WARNINGS.has(rule) ? "warning" : "error";
    problems.push({ level, rule, page, layer: layer.name, id: layer.id, message });
  };
  const pages = checkPages(doc, report);
  const reachable = reachableIds(doc);
  for (const { layer: page, screen } of pages) {
    const top = childrenOf(doc, page);
    checkLinks(doc, page, reachable, report);
    if (screen) {
      for (const layer of top.filter((child) => child.type !== "section")) {
        report("loose-frame", page.name, layer, "a top-level layer of a screen page must be a section");
      }
    }
    checkOverlaps(page.name, top, report);
    checkSections(doc, page.name, page, screen, report);
  }
  return problems;
}

/**
 * `unzip` does not only open the name it is given: it reads it as a pattern (`[1]` matches `1`), and tries `<name>.zip`
 * when it cannot open it. So it gets a link with a plain name, alone in its folder.
 */
async function unzipDocument(path: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "check-design-file-link-"));
  try {
    const link = join(folder, "design.figcraft");
    await symlink(resolve(path), link);
    const unzip = Bun.spawn(["unzip", "-p", link, "document.json"], { stdout: "pipe", stderr: "pipe" });
    const [text, errors, code] = await Promise.all([
      new Response(unzip.stdout).text(),
      new Response(unzip.stderr).text(),
      unzip.exited,
    ]);
    if (code !== 0) throw new Error(`cannot read ${path}: ${errors.trim() || `unzip exit ${code}`}`);
    return text;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function readDocument(path: string): Promise<Doc> {
  const text = await unzipDocument(path);
  const doc = JSON.parse(text) as Partial<Doc> | null;
  if (!Array.isArray(doc?.pages) || typeof doc.nodes !== "object" || doc.nodes === null) {
    throw new Error(`${path}: document.json has no "pages" and "nodes"`);
  }
  return doc as Doc;
}

/**
 * Names come from a shared file and may hold line breaks or terminal escape sequences: one problem stays on one line,
 * and no control character reaches the terminal.
 */
const oneLine = (text: string): string => text.replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ").replace(/\p{Cc}/gu, "\uFFFD");

function format({ level, rule, page, layer, id, message }: Problem): string {
  return oneLine(`${level}  ${rule}  ${page} › ${layer} (${id ?? "-"})  ${message}`);
}

export async function run(argv: string[]): Promise<Result> {
  const [path, ...rest] = argv;
  if (path === undefined || rest.length > 0) return { code: 2, stdout: "", stderr: `${USAGE}\n` };
  try {
    const problems = check(await readDocument(path));
    const errors = problems.filter((problem) => problem.level === "error").length;
    const summary = `check-design-file: ${errors} errors, ${problems.length - errors} warnings`;
    return { code: errors > 0 ? 1 : 0, stdout: `${[...problems.map(format), summary].join("\n")}\n`, stderr: "" };
  } catch (error) {
    // Exit 1 means "the file breaks a rule": anything unexpected is 2.
    const message = error instanceof Error ? error.message : String(error);
    return { code: 2, stdout: "", stderr: `check-design-file: ${message}\n` };
  }
}

if (import.meta.main) {
  const result = await run(Bun.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  // Not process.exit(): it can cut a long report written to a pipe.
  process.exitCode = result.code;
}

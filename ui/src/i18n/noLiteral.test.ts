// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * No visible French (or English) literal outside the catalog (spec decision 10): JSX text with a letter, and string
 * literals in the attributes a screen reader or a tooltip shows. Parses every `src/**\/*.tsx` that is not a test.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));
const ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "alt", "aria-description"]);
const HAS_LETTER = /\p{L}/u;

/**
 * Files still on the pre-shell scaffold; the shell task (#40, task 5) replaces `App.tsx` and deletes this entry.
 */
const LEGACY = new Set(["App.tsx"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [path] : [];
  });
}

/** The visible-literal findings of one source text, as `line: text`. */
function findLiterals(fileName: string, text: string): string[] {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, value: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${line + 1}: ${value.trim()}`);
  };
  const stringOf = (node: ts.Node | undefined): string | undefined =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && HAS_LETTER.test(node.text)) report(node, node.text);
    if (ts.isJsxAttribute(node) && ATTRIBUTES.has(node.name.getText(file))) {
      const init = node.initializer;
      const value = stringOf(init) ?? (init && ts.isJsxExpression(init) ? stringOf(init.expression) : undefined);
      if (value !== undefined) report(node, `${node.name.getText(file)}="${value}"`);
    }
    // A string literal inside JSX braces is visible text too: {"Bonjour"}.
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) {
      const value = stringOf(node.expression);
      if (value !== undefined && HAS_LETTER.test(value)) report(node, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("findLiterals", () => {
  const scan = (code: string) => findLiterals("x.tsx", code);

  it("flags JSX text with a letter, but not punctuation, entities or whitespace", () => {
    expect(scan("const a = <p>Bonjour</p>;")).toEqual(["1: Bonjour"]);
    expect(scan("const a = <p>{t('x')} · {t('y')}</p>;")).toEqual([]);
    expect(scan("const a = <p>\n  {t('x')}\n</p>;")).toEqual([]);
    expect(scan("const a = <p>—</p>;")).toEqual([]);
  });

  it("flags text with accents and in the middle of expressions", () => {
    expect(scan("const a = <p>{t('x')} é</p>;")).toEqual(["1: é"]);
  });

  it("flags literal accessible attributes, in quotes or braces, and lets expressions through", () => {
    expect(scan('const a = <button aria-label="Fermer" />;')).toEqual(['1: aria-label="Fermer"']);
    expect(scan("const a = <input placeholder={'Rechercher'} />;")).toEqual(['1: placeholder="Rechercher"']);
    expect(scan("const a = <img alt={`Logo`} title='Harvey' />;")).toHaveLength(2);
    expect(scan("const a = <input placeholder={t('search.placeholder')} aria-label={label} />;")).toEqual([]);
  });

  it("does not look at other attributes", () => {
    expect(scan('const a = <div className="flex" data-testid="app-info" role="status" />;')).toEqual([]);
  });

  it("flags a string literal in braces among the children", () => {
    expect(scan("const a = <p>{'Bonjour'}</p>;")).toEqual(["1: Bonjour"]);
    expect(scan("const a = <p>{'·'}</p>;")).toEqual([]);
  });
});

describe("no visible literal outside the catalog", () => {
  const files = sourceFiles(SRC).map((path) => [relative(SRC, path).split(sep).join("/"), path] as const);

  it("scans the component sources, the vendored ones included", () => {
    const names = files.map(([name]) => name);
    expect(names).toContain("components/ui/button.tsx");
    expect(names).toContain("startup/ErrorScreen.tsx");
    expect(names.some((name) => name.includes(".test."))).toBe(false);
  });

  for (const [name, path] of files) {
    it(name, () => {
      if (LEGACY.has(name)) return;
      expect(findLiterals(name, readFileSync(path, "utf8"))).toEqual([]);
    });
  }
});

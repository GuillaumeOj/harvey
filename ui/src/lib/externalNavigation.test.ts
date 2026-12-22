// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The webview never leaves the app (#48): no `window.open`, and no `<a href>` but `<ExternalLink>`, whose activation
 * goes through `openLink`. In-app navigation uses the router's `<Link>`. Parses every `src/**` source but the tests.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));

/** Files allowed to do one of these, each with its reason. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "components/ui-kit/ExternalLink.tsx": "the one anchor: every activation is prevented and goes through openLink",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function findings(fileName: string, text: string): string[] {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => {
    found.push(`${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${what}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(file).replace(/\?\./g, ".");
      if (/^(?:window|globalThis|self)(?:\.open|\.?\[["']open["']\])$/.test(callee)) report(node, "window.open");
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      // A spread may carry an `href`.
      const linking = node.attributes.properties.some(
        (a) => ts.isJsxSpreadAttribute(a) || a.name.getText(file) === "href",
      );
      if (node.tagName.getText(file) === "a" && linking) report(node, "<a href>");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("the source guard", () => {
  it("catches window.open and raw anchors, and lets the rest through", () => {
    const scan = (code: string) => findings("x.tsx", code);
    expect(scan("window.open(url); globalThis?.open(url); window['open'](url); self?.['open'](url);")).toHaveLength(4);
    expect(scan('const a = <a onClick={() => go()} href="https://x.test">x</a>;')).toEqual(["1: <a href>"]);
    expect(scan("const a = <a {...props} />;")).toEqual(["1: <a href>"]);
    expect(scan('dialog.open(); open(); const a = <Link to="/x" />; const b = <a name="x" />;')).toEqual([]);
  });

  const files = sourceFiles(SRC).map((path) => [relative(SRC, path).split(sep).join("/"), path] as const);

  it("scans the sources, and every exception still exists", () => {
    const names = files.map(([name]) => name);
    expect(names).toContain("lib/open-link.ts");
    for (const name of Object.keys(EXCEPTIONS)) expect(names).toContain(name);
  });

  it("finds nothing outside the exceptions", () => {
    const found = files
      .filter(([name]) => !Object.hasOwn(EXCEPTIONS, name))
      .flatMap(([name, path]) => findings(name, readFileSync(path, "utf8")).map((hit) => `${name}:${hit}`));
    expect(found).toEqual([]);
  });
});

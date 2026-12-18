import { describe, expect, it } from "vitest";
import { CODE_THEME, createHarveyHighlighter, GRAMMARS } from "./code-highlighter";
import { CODE_LANGUAGE_KEYS } from "./schema";

describe("code highlighter", () => {
  it("has one grammar per code language, `text` aside", () => {
    expect(Object.keys(GRAMMARS).sort()).toEqual(CODE_LANGUAGE_KEYS.filter((key) => key !== "text").sort());
  });

  it("every grammar module exists and is a Shiki grammar", async () => {
    for (const [key, load] of Object.entries(GRAMMARS)) {
      const grammars = (await load()).default as { name: string }[];
      expect(
        grammars.map((grammar) => grammar.name),
        key,
      ).toContain(key);
    }
  }, 30_000);

  it("loads the css-variables theme only, so BlockNote passes it to Shiki as is", async () => {
    const highlighter = await createHarveyHighlighter();
    expect(highlighter.getLoadedThemes()).toEqual([CODE_THEME]);
  });

  it("colours tokens with the --shiki-* variables theme.css maps to the list palette", async () => {
    const highlighter = await createHarveyHighlighter();
    await highlighter.loadLanguage("json");
    const { tokens } = highlighter.codeToTokens('{ "a": "b", "n": 1 }', { lang: "json", theme: CODE_THEME });
    const colours = new Set(tokens.flat().map((token) => token.color));
    expect(colours).toContain("var(--shiki-token-keyword)");
    expect(colours).toContain("var(--shiki-token-string-expression)");
    expect(colours).toContain("var(--shiki-token-constant)");
    for (const colour of colours) expect(colour).toMatch(/^var\(--shiki-[a-z-]+\)$/);
  });
});

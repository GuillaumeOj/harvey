import { describe, expect, it } from "vitest";
import { canOpenMentionMenu } from "./menu-open";

describe("canOpenMentionMenu", () => {
  it.each([
    ["", true],
    ["@", true],
    ["Voir ", true],
    ["Voir @", true],
    ["(", true],
    ["« ", true],
    ["a\ufffc", false],
    ["ab", false],
    ["a@b.fr", false],
    ["jean@", false],
    ["x.", false],
  ])("%j → %s", (before, expected) => expect(canOpenMentionMenu(before)).toBe(expected));
});

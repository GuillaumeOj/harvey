import { afterEach, describe, expect, it, vi } from "vitest";
import { clipboardPreview, copyText, elideDataUris, PREVIEW_MAX_CHARS, utf8Length } from "./clipboard";

describe("utf8Length", () => {
  it("counts UTF-8 bytes like TextEncoder", () => {
    for (const text of [
      "",
      "abc",
      "Société — 1 000 €",
      "日本語",
      "emoji 😀 ok",
      "\u{1F600}",
      "\uD800é",
      "a\uDC00",
      "\uD800",
    ]) {
      expect(utf8Length(text), text).toBe(new TextEncoder().encode(text).byteLength);
    }
  });
});

describe("elideDataUris", () => {
  it("replaces each data: URI by its size, in attributes, CSS and text", () => {
    const png = `data:image/png;base64,${"A".repeat(5000)}`;
    const html = `<p><img src="${png}" width="10"></p><div style="background:url(data:image/gif;base64,R0lG)">x</div>`;
    const out = elideDataUris(html);
    expect(out).toBe(
      `<p><img src="data:… (${png.length} o)" width="10"></p><div style="background:url(data:… (26 o))">x</div>`,
    );
    expect(out).not.toContain("AAAA");
  });

  it("keeps the escaped quote that closes a CSS url() in a serialised style attribute", () => {
    const html = '<div style="background-image: url(&quot;data:image/gif;base64,R0lG&quot;);">x</div>';
    expect(elideDataUris(html)).toBe('<div style="background-image: url(&quot;data:… (26 o)&quot;);">x</div>');
  });

  it("leaves words ending in data alone", () => {
    expect(elideDataUris("metadata: x, Data: y")).toBe("metadata: x, Data: y");
  });
});

describe("clipboardPreview", () => {
  it("keeps short text as is (after elision)", () => {
    expect(clipboardPreview("<p>court</p>")).toBe("<p>court</p>");
  });

  it("truncates to the maximum and says how much is left out", () => {
    const long = "x".repeat(PREVIEW_MAX_CHARS + 1234);
    const preview = clipboardPreview(long);
    expect(preview.startsWith("x".repeat(PREVIEW_MAX_CHARS))).toBe(true);
    expect(preview).toContain("tronqué : 1234 caractères de plus");
    expect(preview.length).toBeLessThan(PREVIEW_MAX_CHARS + 100);
  });

  it("elides before truncating: a multi-MB image does not use up the preview", () => {
    const html = `<p><img src="data:image/png;base64,${"A".repeat(3_000_000)}"></p><p>texte après l'image</p>`;
    const preview = clipboardPreview(html);
    expect(preview).toContain("texte après l'image");
    expect(preview).not.toContain("tronqué");
  });
});

describe("copyText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the async Clipboard API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyText("abc")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("abc");
  });

  it("falls back to a selected textarea and execCommand when WebKit refuses", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("refusé")) } });
    let copied = "";
    const exec = vi.fn(() => {
      const area = document.activeElement as HTMLTextAreaElement | null;
      copied = document.querySelector("textarea")?.value ?? area?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    expect(await copyText("texte complet")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(copied).toBe("texte complet");
    expect(document.querySelector("textarea")).toBeNull();
  });
});

/**
 * What the « Presse-papiers » panel shows of a capture. A real clipboard can hold megabytes of HTML (a base64 image
 * inlined as a `data:` URI, a full inline `style` on every element): the panel never renders it whole. It shows a
 * bounded preview with every `data:` URI elided, and copies the elided text in full.
 */

/** Longest preview shown, in characters, after `data:` URIs are elided. */
export const PREVIEW_MAX_CHARS = 20_000;

/** UTF-8 size of `text` in bytes, without allocating an encoded copy (the raw HTML may be several MB). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      // A surrogate pair is one 4-byte code point (a lone surrogate is encoded as U+FFFD, 3 bytes).
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * A `data:` URI up to the quote, bracket or space that ends it in an attribute, in CSS or in text. `&` ends it too:
 * WebKit serialises a CSS `url("data:…")` inside a `style` attribute as `url(&quot;data:…&quot;)`.
 */
const DATA_URI = /\bdata:[^\s"'<>)&]+/gi;

/** Replaces every `data:` URI by `data:… (N o)`, N being its length (ASCII, so its size in bytes). */
export function elideDataUris(text: string): string {
  return text.replace(DATA_URI, (uri) => `data:… (${uri.length} o)`);
}

/** The preview the panel shows: `data:` URIs elided, then cut at `max` characters with a note of what is left out. */
export function clipboardPreview(text: string, max = PREVIEW_MAX_CHARS): string {
  const elided = elideDataUris(text);
  if (elided.length <= max) return elided;
  return `${elided.slice(0, max)}\n… (tronqué : ${elided.length - max} caractères de plus, copiez le texte complet)`;
}

/**
 * Copies `text`: the async Clipboard API first, then, if WebKit refuses it, a hidden textarea selected and copied with
 * `execCommand("copy")` (still inside the click's user gesture). False when both fail.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

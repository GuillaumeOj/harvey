import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToasts, resetToasts } from "@/components/ui-kit/toast/store";
import { openLink } from "./open-link";

let urls: string[] = [];
let failure: unknown = null;
let logs: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  urls = [];
  failure = null;
  logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => {}),
  );
  mockIPC((cmd, args) => {
    if (cmd !== "link_open") throw new Error(`unexpected command ${cmd}`);
    urls.push((args as { url: string }).url);
    if (failure) throw failure;
    return null;
  });
});

afterEach(() => {
  for (const log of logs) expect(log).not.toHaveBeenCalled();
  resetToasts();
  clearMocks();
  vi.restoreAllMocks();
});

const messages = () => getToasts().map((item) => `${item.kind}: ${item.message}`);

describe("openLink", () => {
  it("hands the trimmed URL to Rust and says nothing on success", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await expect(openLink("  https://exemple.test/dossier \n")).resolves.toBeUndefined();
    expect(urls).toEqual(["https://exemple.test/dossier"]);
    expect(messages()).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves the allowlist to Rust", async () => {
    await openLink("javascript:alert(1)");
    expect(urls).toEqual(["javascript:alert(1)"]);
  });

  it.each([
    [
      "a refused scheme",
      { kind: "validation", field: "url", key: "link.scheme_not_allowed" },
      "Ce lien ne peut pas être ouvert.\nHarvey ouvre les liens https, les adresses e-mail, les numéros de téléphone et les liens vers vos fiches.",
    ],
    ["a malformed link", { kind: "validation", field: "url", key: "link.invalid" }, "Ce lien n’est pas valide."],
    ["a link macOS could not open", { kind: "internal" }, "Ce lien n’a pas pu être ouvert."],
    ["a framework failure", "Command link_open not allowed", "Ce lien n’a pas pu être ouvert."],
  ])("shows an error toast without the URL for %s", async (_case, error, message) => {
    failure = error;
    await expect(openLink("https://exemple.test/secret")).resolves.toBeUndefined();
    expect(messages()).toEqual([`error: ${message}`]);
  });
});

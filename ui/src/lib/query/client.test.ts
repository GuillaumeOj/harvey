import { describe, expect, it } from "vitest";
import { IpcError } from "@/lib/ipc";
import { createQueryClient, shouldRetry } from "@/lib/query/client";

describe("createQueryClient", () => {
  it("sets the defaults", () => {
    const q = createQueryClient().getDefaultOptions().queries;
    expect(q?.staleTime).toBe(30_000);
    expect(q?.refetchOnWindowFocus).toBe(false);
    expect(q?.retry).toBe(shouldRetry);
  });
});

describe("shouldRetry", () => {
  it("retries storage and maintenance up to 3 times", () => {
    for (const kind of ["storage", "maintenance"] as const) {
      const e = new IpcError({ kind });
      expect(shouldRetry(0, e)).toBe(true);
      expect(shouldRetry(2, e)).toBe(true);
      expect(shouldRetry(3, e)).toBe(false);
    }
  });

  it("does not retry other errors", () => {
    expect(shouldRetry(0, new IpcError({ kind: "internal" }))).toBe(false);
    expect(shouldRetry(0, new Error("x"))).toBe(false);
  });
});

describe("createQueryClient network mode", () => {
  it("never pauses queries or writes on the webview's offline flag", () => {
    const defaults = createQueryClient().getDefaultOptions();
    expect(defaults.queries?.networkMode).toBe("always");
    expect(defaults.mutations?.networkMode).toBe("always");
  });
});

import { expect, it, vi } from "vitest";
import { databaseReplaced, onDatabaseReplaced, unwrapRecord } from "./databaseReplaced";

const ok = () => Promise.resolve({ status: "ok" as const, data: 1 });
const refused = () => Promise.resolve({ status: "error" as const, error: { kind: "storage" as const } });

it("tells those registered", () => {
  const listener = vi.fn();
  onDatabaseReplaced(listener);
  databaseReplaced();
  expect(listener).toHaveBeenCalledOnce();
});

it("passes the answers of the same database, and never those of a replaced one", async () => {
  await expect(unwrapRecord(ok())).resolves.toBe(1);
  await expect(unwrapRecord(refused())).rejects.toMatchObject({ error: { kind: "storage" } });
  const settled = vi.fn();
  void unwrapRecord(ok()).then(settled, settled);
  void unwrapRecord(refused()).then(settled, settled);
  databaseReplaced();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).not.toHaveBeenCalled();
  await expect(unwrapRecord(ok())).resolves.toBe(1);
});

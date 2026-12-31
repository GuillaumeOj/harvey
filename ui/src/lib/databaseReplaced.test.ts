import { expect, it, vi } from "vitest";
import { databaseReplaced, fromSameDatabase, onDatabaseReplaced } from "./databaseReplaced";

it("tells those registered, until they leave", () => {
  const listener = vi.fn();
  const leave = onDatabaseReplaced(listener);
  databaseReplaced();
  leave();
  databaseReplaced();
  expect(listener).toHaveBeenCalledOnce();
});

it("passes the answers of the same database, and never those of a replaced one", async () => {
  await expect(fromSameDatabase(Promise.resolve(1))).resolves.toBe(1);
  await expect(fromSameDatabase(Promise.reject(new Error("non")))).rejects.toThrow("non");
  const settled = vi.fn();
  void fromSameDatabase(Promise.resolve(1)).then(settled, settled);
  void fromSameDatabase(Promise.reject(new Error("non"))).then(settled, settled);
  databaseReplaced();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).not.toHaveBeenCalled();
  await expect(fromSameDatabase(Promise.resolve(2))).resolves.toBe(2);
});

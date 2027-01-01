import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fingerprint } from "./db-fingerprint.ts";
import { counterMark, liveCounter, setLiveCounter } from "./test-counter.ts";
import { dataDirWith, emptyFolder, removeFolders, run } from "./testing.ts";

const SCHEMA = `
  CREATE TABLE user (id TEXT PRIMARY KEY);
  INSERT INTO user VALUES ('u1');
  CREATE TABLE settings (
    key TEXT NOT NULL PRIMARY KEY, value_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id), updated_by TEXT NOT NULL REFERENCES user (id)
  ) STRICT;`;

afterAll(removeFolders);

describe("the live counter", () => {
  test("is null without a row, then what was set, twice", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    expect(await liveCounter(dataDir)).toBeNull();
    await setLiveCounter(dataDir, 3);
    expect(await liveCounter(dataDir)).toBe(3);
    await setLiveCounter(dataDir, 7);
    expect(await liveCounter(dataDir)).toBe(7);
    expect((await fingerprint(dataDir)).settings?.count).toBe(1);
  });

  test("changes no other column of an existing row", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    await setLiveCounter(dataDir, 3);
    await run(dataDir, "UPDATE settings SET updated_at = 'then';");
    const before = await fingerprint(dataDir);
    await setLiveCounter(dataDir, 3);
    expect(await fingerprint(dataDir)).toEqual(before);
  });

  test("refuses a value that is not a counter", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    for (const value of [-1, 1.5, Number.NaN]) await expect(setLiveCounter(dataDir, value)).rejects.toThrow();
    expect(await liveCounter(dataDir)).toBeNull();
  });

  test("fails on a missing database, and does not create one", async () => {
    const dataDir = await emptyFolder();
    await expect(setLiveCounter(dataDir, 1)).rejects.toThrow("no database");
    await expect(liveCounter(dataDir)).rejects.toThrow("no database");
    expect(existsSync(join(dataDir, "harvey.sqlite"))).toBe(false);
  });
});

describe("the mark", () => {
  test("is null without the file or the key, else its value", async () => {
    const dataDir = await emptyFolder();
    expect(await counterMark(dataDir)).toBeNull();
    const file = join(dataDir, "high-water-mark.json");
    await writeFile(file, JSON.stringify({ version: 1, marks: {} }));
    expect(await counterMark(dataDir)).toBeNull();
    await writeFile(file, JSON.stringify({ version: 1, marks: { "e2e:counter": 7 } }));
    expect(await counterMark(dataDir)).toBe(7);
  });
});

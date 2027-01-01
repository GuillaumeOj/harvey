import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { changedTables, fingerprint } from "./db-fingerprint.ts";
import { dataDirWith, emptyFolder, removeFolders, run } from "./testing.ts";

const SCHEMA = `
  CREATE TABLE person (id TEXT NOT NULL PRIMARY KEY, name TEXT, age);
  INSERT INTO person VALUES ('b', 'Éléonore', 41), ('a', 'Basile
Test', NULL);`;

afterAll(removeFolders);

/** The fingerprint of `person` when its only row holds `value`. */
async function hashOf(value: string): Promise<string> {
  const dataDir = await dataDirWith(`CREATE TABLE t (v); INSERT INTO t VALUES (${value});`);
  return (await fingerprint(dataDir)).t?.sha256 ?? "";
}

describe("fingerprint", () => {
  test("same data gives the same result, whatever the order of the inserts", async () => {
    const one = await fingerprint(await dataDirWith(SCHEMA));
    const other = await fingerprint(
      await dataDirWith(`
        CREATE TABLE person (id TEXT NOT NULL PRIMARY KEY, name TEXT, age);
        INSERT INTO person VALUES ('a', 'Basile
Test', NULL);
        INSERT INTO person VALUES ('b', 'Éléonore', 41);`),
    );
    expect(other).toEqual(one);
    expect(one.person?.count).toBe(2);
    expect(one.person?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("sees one changed cell and one deleted row", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    const before = await fingerprint(dataDir);

    await run(dataDir, "UPDATE person SET age = 42 WHERE id = 'b';");
    const changed = await fingerprint(dataDir);
    expect(changed.person?.count).toBe(2);
    expect(changed.person?.sha256).not.toBe(before.person?.sha256);

    await run(dataDir, "DELETE FROM person WHERE id = 'a';");
    const deleted = await fingerprint(dataDir);
    expect(deleted.person?.count).toBe(1);
    expect(deleted.person?.sha256).not.toBe(changed.person?.sha256);
  });

  test("tells NULL, empty text, 1, '1', 1.0 and a blob apart", async () => {
    const values = ["NULL", "''", "1", "'1'", "1.0", "x'31'", "x''", "'NULL'"];
    const hashes = await Promise.all(values.map(hashOf));
    expect(new Set(hashes).size).toBe(values.length);
  });

  test("reads a text past a NUL character", async () => {
    expect(await hashOf("'a' || char(0) || 'b'")).not.toBe(await hashOf("'a' || char(0) || 'c'"));
  });

  test("does not mix neighbouring cells, rows or columns", async () => {
    const of = async (sql: string) => (await fingerprint(await dataDirWith(sql))).t?.sha256;
    const first = await of("CREATE TABLE t (a, b); INSERT INTO t VALUES ('x,y', 'z');");
    expect(await of("CREATE TABLE t (a, b); INSERT INTO t VALUES ('x', 'y,z');")).not.toBe(first);
    expect(await of("CREATE TABLE t (a, c); INSERT INTO t VALUES ('x,y', 'z');")).not.toBe(first);
  });

  test("reads a composite key and a WITHOUT ROWID table in key order", async () => {
    const tables = (rows: string) => `
      CREATE TABLE link (a INTEGER, b INTEGER, note TEXT, PRIMARY KEY (b, a));
      CREATE TABLE tag (a INTEGER, b INTEGER, PRIMARY KEY (a, b)) WITHOUT ROWID;
      INSERT INTO link VALUES ${rows};
      INSERT INTO tag VALUES (2, 1), (1, 2);`;
    const one = await fingerprint(await dataDirWith(tables("(1, 2, 'x'), (2, 1, 'y')")));
    const other = await fingerprint(await dataDirWith(tables("(2, 1, 'y'), (1, 2, 'x')")));
    expect(other).toEqual(one);
    expect(one.tag?.count).toBe(2);
    expect(one.link?.count).toBe(2);
  });

  test("leaves out maintenance, sqlite_sequence, views, FTS5 and its shadow tables", async () => {
    const dataDir = await dataDirWith(`
      CREATE TABLE maintenance (id INTEGER PRIMARY KEY, generation INTEGER);
      CREATE TABLE change_log (id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT);
      INSERT INTO change_log (entity) VALUES ('person');
      CREATE VIRTUAL TABLE search USING fts5(text);
      INSERT INTO search VALUES ('Éléonore');
      CREATE VIEW entities AS SELECT entity FROM change_log;`);
    expect(Object.keys(await fingerprint(dataDir))).toEqual(["change_log"]);
  });

  test("leaves out the rows of exceptRows only", async () => {
    const dataDir = await dataDirWith(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT);
      INSERT INTO settings VALUES ('ui.sidebar', 'true'), (NULL, '0');`);
    const exceptRows = { settings: "key = 'e2e.counter'" };
    const before = await fingerprint(dataDir, { exceptRows });

    await run(dataDir, "INSERT INTO settings VALUES ('e2e.counter', '3');");
    expect(await fingerprint(dataDir, { exceptRows })).toEqual(before);
    // The row whose key is NULL is not left out with it.
    expect(before.settings?.count).toBe(2);
    expect((await fingerprint(dataDir)).settings?.count).toBe(3);
  });

  test("refuses exceptRows for a table it does not compare", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    await expect(fingerprint(dataDir, { exceptRows: { setting: "1" } })).rejects.toThrow('no compared table "setting"');
  });

  test("names the table of a failing read, and no content", async () => {
    const dataDir = await dataDirWith(SCHEMA);
    const failure = fingerprint(dataDir, { exceptRows: { person: "no_such_column = 1" } });
    await expect(failure).rejects.toThrow('cannot read table "person"');
    await expect(failure).rejects.not.toThrow("Éléonore");
  });

  test("reads a WAL database that another connection holds open, its last commit included", async () => {
    const dataDir = await emptyFolder();
    const writer = spawn("/usr/bin/sqlite3", ["-init", "/dev/null", "-batch", join(dataDir, "harvey.sqlite")]);
    // Listened for from the start: a writer that dies early must not leave the clean-up waiting.
    const exited = new Promise((done) => writer.once("exit", done));
    try {
      const ready = new Promise<void>((done, fail) => {
        writer.stdout.on("data", (chunk: Buffer) => chunk.toString().includes("ready") && done());
        writer.once("error", fail);
        writer.once("exit", (code) => fail(new Error(`sqlite3 exited with ${code}`)));
      });
      writer.stdin.write(
        "PRAGMA journal_mode = WAL;\nCREATE TABLE t (v);\nINSERT INTO t VALUES (1), (2);\n.print ready\n",
      );
      await ready;
      expect(existsSync(join(dataDir, "harvey.sqlite-wal"))).toBe(true);
      expect((await fingerprint(dataDir)).t?.count).toBe(2);
    } finally {
      writer.stdin.end();
      await exited;
    }
  });

  test("fails on a missing database, and does not create one", async () => {
    const dataDir = await emptyFolder();
    await expect(fingerprint(dataDir)).rejects.toThrow("cannot read the database");
    expect(existsSync(join(dataDir, "harvey.sqlite"))).toBe(false);
  });

  test("fails on a database without a table to compare", async () => {
    const dataDir = await dataDirWith("CREATE TABLE maintenance (id);");
    await expect(fingerprint(dataDir)).rejects.toThrow("no table to compare");
  });
});

describe("changedTables", () => {
  const two = { count: 2, sha256: "aa" };

  test("is empty for the same data", () => {
    expect(changedTables({ person: two }, { person: { ...two } })).toEqual([]);
  });

  test("names each table that differs, or that only one side has", () => {
    const before = { company: two, gone: two, person: two, user: two };
    const after = { company: { count: 2, sha256: "bb" }, added: two, person: { count: 3, sha256: "cc" }, user: two };
    expect(changedTables(before, after)).toEqual(["added", "company", "gone", "person"]);
  });
});

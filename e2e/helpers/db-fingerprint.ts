// What the database holds, table by table, to tell whether a restore gave back exactly the data of a backup.
// Errors name a table, never the content of a row.

import { createHash } from "node:crypto";
import { databaseIn, sqlite } from "./sqlite.ts";

export interface TableFingerprint {
  readonly count: number;
  readonly sha256: string;
}
export type Fingerprint = Readonly<Record<string, TableFingerprint>>;

interface Table {
  readonly table: string;
  /** 1 for `WITHOUT ROWID`. */
  readonly wr: number;
  readonly columns: readonly { readonly name: string; readonly cid: number; readonly pk: number }[];
}

// `type = 'table'` leaves out views, virtual tables and their shadow tables. `maintenance` changes with every restore
// and `sqlite_sequence` keeps the `change_log` ids going up, both by design. One line for the whole schema, so that it
// is told apart from what is read after it.
const TABLES = `
  SELECT json_group_array(json_object('table', t.name, 'wr', t.wr, 'columns', json((
    SELECT json_group_array(json_object('name', c.name, 'cid', c.cid, 'pk', c.pk)) FROM pragma_table_info(t.name) c
  ))))
  FROM (
    SELECT name, wr FROM pragma_table_list
    WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' AND name <> 'maintenance'
    ORDER BY name
  ) t`;

const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;
const lines = (output: string) => output.split("\n").filter((line) => line !== "");

const inTableOrder = (columns: Table["columns"]) => [...columns].sort((a, b) => a.cid - b.cid);

/** `quote()` stops a text at its first NUL character: such a text is read as its bytes instead. */
const exact = (column: string) =>
  `CASE WHEN typeof(${column}) = 'text' AND instr(${column}, char(0)) THEN 'text:' || hex(${column}) ELSE quote(${column}) END`;

/** One line of JSON per row: each column through `quote()`, so that `NULL`, `''`, `1` and `'1'` differ. */
function selectRows({ table, wr, columns }: Table, except: string | undefined): string {
  const values = inTableOrder(columns).map((column) => exact(identifier(column.name)));
  const order = columns
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => identifier(column.name));
  // Also the tie-break of a primary key that holds `NULL`, which a rowid table allows.
  if (wr === 0) order.push("_rowid_");
  const where = except === undefined ? "" : `WHERE (${except}) IS NOT TRUE`;
  return `SELECT json_array(${values.join(", ")}) FROM ${identifier(table)} ${where} ORDER BY ${order.join(", ")}`;
}

/**
 * Every compared table of `<dataDir>/harvey.sqlite`, read in one transaction.
 *
 * `exceptRows`: an SQL condition per table for the rows to leave out.
 */
export async function fingerprint(
  dataDir: string,
  options: { exceptRows?: Readonly<Record<string, string>> } = {},
): Promise<Fingerprint> {
  const database = databaseIn(dataDir);
  const exceptRows = options.exceptRows ?? {};

  // The queries need the columns; the read below lists them again, so that a schema that moved in between is seen.
  const plan = await sqlite(database, `${TABLES};`, { readonly: true });
  if (plan.error !== undefined) throw new Error(`cannot read the database: ${plan.error}`);
  const [schema = "[]"] = lines(plan.stdout);
  const tables = JSON.parse(schema) as Table[];
  if (tables.length === 0) throw new Error("the database has no table to compare");
  for (const name of Object.keys(exceptRows)) {
    if (!tables.some(({ table }) => table === name)) throw new Error(`exceptRows: no compared table "${name}"`);
  }

  const script = [
    "BEGIN",
    TABLES,
    ...tables.flatMap((table) => [
      `SELECT json_object('rows', ${literal(table.table)})`,
      selectRows(table, exceptRows[table.table]),
    ]),
    "COMMIT",
  ];
  const run = await sqlite(database, `${script.join(";\n")};`, { readonly: true });
  const output = lines(run.stdout);
  if (run.error !== undefined) {
    const marker = output.findLast((line) => line.startsWith('{"rows":'));
    const where = marker ? `table "${(JSON.parse(marker) as { rows: string }).rows}"` : "the database";
    throw new Error(`cannot read ${where}: ${run.error}`);
  }
  if (output[0] !== schema) throw new Error("the schema changed while it was read");

  const rows = new Map<string, string[]>();
  let current: string[] = [];
  for (const line of output.slice(1)) {
    // A row is an array, a table's marker an object.
    if (line.startsWith("[")) {
      current.push(line);
      continue;
    }
    current = [];
    rows.set((JSON.parse(line) as { rows: string }).rows, current);
  }

  return Object.fromEntries(
    tables.map(({ table, columns }) => {
      const read = rows.get(table) ?? [];
      const names = inTableOrder(columns).map((column) => column.name);
      // JSON escapes every line break, so a line is one row.
      const sha256 = createHash("sha256")
        .update([JSON.stringify(names), ...read].join("\n"))
        .digest("hex");
      return [table, { count: read.length, sha256 }];
    }),
  );
}

/** The tables that differ between the two, by name; one that only one of them has is different. */
export function changedTables(before: Fingerprint, after: Fingerprint): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => before[name]?.sha256 !== after[name]?.sha256).sort();
}

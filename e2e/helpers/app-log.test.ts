import { afterAll, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { namesInLog } from "./app-log.ts";
import { emptyFolder, removeFolders } from "./testing.ts";

afterAll(removeFolders);

async function folderWithLog(text: string): Promise<string> {
  const folder = await emptyFolder();
  await writeFile(join(folder, "app.log"), text);
  return folder;
}

test("a log without the names gives none", async () => {
  const folder = await folderWithLog("INFO ready\nWARN no backup folder\n");
  expect(await namesInLog(["Éléonore", "Dupré"], folder)).toEqual([]);
});

test("a name is found inside a line, whatever its case and accents", async () => {
  const folder = await folderWithLog('DEBUG search words=["eleonore"]\nINFO Atelier Test DUPRÉ\n');
  expect(await namesInLog(["Éléonore", "Dupré", "Ottilie"], folder)).toEqual(["Éléonore", "Dupré"]);
});

test("a missing log is a failure, not a clean log", async () => {
  await expect(namesInLog(["Dupré"], await emptyFolder())).rejects.toThrow("app.log");
});

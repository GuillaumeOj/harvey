// The app started by wdio.conf.ts is the one the specs read (support/app.ts). In node with tsx, as a worker: bun's own
// loader may give `import()` and `require()` one copy of a module and prove nothing.

import { afterAll, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmod, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { emptyFolder, removeFolders } from "./testing.ts";

const E2E_DIR = resolve(import.meta.dir, "..");
// tsx is the one `@wdio/cli` loads in its workers.
const TSX = Bun.resolveSync("tsx", dirname(Bun.resolveSync("@wdio/cli", E2E_DIR)));

// Answers `GET /status` as a ready test app.
const FAKE_APP = `#!/usr/bin/env node
require("node:http")
  .createServer((_request, response) => response.end(JSON.stringify({ value: { ready: true } })))
  .listen(Number(process.env.TAURI_WEBDRIVER_PORT), "127.0.0.1");
`;

afterAll(async () => {
  await rm(join(E2E_DIR, "artifacts", "app-sharing"), { recursive: true, force: true });
  await removeFolders();
});

test("a spec sees the app that the config started", async () => {
  const binary = join(await emptyFolder(), "fake-app");
  await writeFile(binary, FAKE_APP);
  await chmod(binary, 0o755);

  const { stdout } = await promisify(execFile)(
    "node",
    ["--import", pathToFileURL(TSX).href, join(import.meta.dir, "app-sharing", "worker.mjs")],
    { env: { ...process.env, HARVEY_E2E_APP: binary, HARVEY_E2E_READY_TIMEOUT_MS: "10000" }, timeout: 20_000 },
  );

  expect(stdout.trim()).toBe("same app: true");
}, 30_000);

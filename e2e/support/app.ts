// Lifecycle of one Harvey test-app process (one per spec file). See docs/testing-e2e.md.
// Contract: .orchestrator/features/spike-macos-e2e-with-embedded-webdriver/api-contract.md

import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, type WriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const E2E_DIR = resolve(here, "..");
const REPO_ROOT = resolve(E2E_DIR, "..");
const ARTIFACTS_DIR = join(E2E_DIR, "artifacts");

const DEFAULT_BINARY = join(REPO_ROOT, "target", "e2e", "debug", "harvey-app");
// A plain `cargo build` / `bun run dev` writes to target/debug and can never overwrite this binary.
const BUILD_HINT = "bun run --cwd e2e build:app";
const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 250;
const KILL_GRACE_MS = 5_000;
const STDERR_TAIL_BYTES = 4_000;
// Names the `wdio run` of a worker: set by the launcher, inherited by the workers and their retries.
const RUN_ID_ENV = "HARVEY_E2E_RUN_ID";
const RUN_ID_FILE = ".run-id";

export interface RunningApp {
  readonly port: number;
  readonly specName: string;
  readonly artifactsDir: string;
  /** `HARVEY_DATA_DIR` of the app. */
  readonly dataDir: string;
  /** `HARVEY_LOCAL_DIR` of the app. */
  readonly localDir: string;
  /** `HARVEY_E2E_PICK_PATH`: what the folder and save panels of the test build answer. */
  readonly backupDir: string;
}

interface Running extends RunningApp {
  child: ChildProcess;
  log: WriteStream;
  stderrTail: string;
  exitMessage: string | undefined;
  exited: Promise<void>;
}

/** `e2e/specs/smoke.e2e.ts` → `smoke`. */
export function specNameOf(specPath: string): string {
  return basename(specPath).replace(/(\.e2e)?\.[cm]?[jt]s$/, "");
}

/** Make a test title usable as a file name. */
export function slug(title: string): string {
  return (
    title
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "test"
  );
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? done(address.port) : fail(new Error("no port"))));
    });
  });
}

/** `GET /status` → true once the plugin reports a webview window. Connection refused = not up yet = false. */
async function isReady(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(2_000) });
    const body = (await response.json()) as { value?: { ready?: boolean } };
    return body.value?.ready === true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// The running app is kept once per process, not once per copy of this module: WebdriverIO `import()`s wdio.conf.ts and
// Mocha `require()`s the specs, and under tsx each of the two loaders has its own copy.
const RUNNING = Symbol.for("harvey.e2e.app");
const processState = globalThis as unknown as Record<typeof RUNNING, Running | undefined>;

/** The app of the running spec file. */
export function currentApp(): RunningApp {
  const app = processState[RUNNING];
  if (!app) throw new Error("no test app is running");
  return app;
}

/** Called once by the launcher, so that a retry can tell the first attempt's folder from one left by an earlier run. */
export function markRun(): void {
  process.env[RUN_ID_ENV] = randomUUID();
}

/**
 * `artifacts/<spec>/`, emptied. A second attempt of the same run gets `artifacts/<spec>-retry/` and leaves the first
 * one's files.
 */
async function prepareArtifacts(specName: string): Promise<string> {
  const first = join(ARTIFACTS_DIR, specName);
  const retry = `${first}-retry`;
  const runId = process.env[RUN_ID_ENV];
  const marker = await readFile(join(first, RUN_ID_FILE), "utf8").catch(() => undefined);
  const isRetry = runId !== undefined && marker === runId;
  const dir = isRetry ? retry : first;
  if (!isRetry) await rm(retry, { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  if (runId !== undefined) await writeFile(join(dir, RUN_ID_FILE), runId);
  return dir;
}

/** Start the test binary for one spec file and wait until its WebDriver endpoint is ready. */
export async function startApp(specPath: string): Promise<RunningApp> {
  const running = processState[RUNNING];
  if (running) throw new Error(`app already running for spec "${running.specName}"`);
  const binary = process.env.HARVEY_E2E_APP ?? DEFAULT_BINARY;
  if (!existsSync(binary)) {
    throw new Error(`Test app not found at ${binary}. Build it with: ${BUILD_HINT} (or set HARVEY_E2E_APP)`);
  }
  const specName = specNameOf(specPath);
  const artifactsDir = await prepareArtifacts(specName);
  const dataDir = await mkdtemp(join(tmpdir(), "harvey-e2e-data-"));
  const localDir = await mkdtemp(join(tmpdir(), "harvey-e2e-local-"));
  const backupDir = await mkdtemp(join(tmpdir(), "harvey-e2e-backup-"));
  const port = await freePort();

  const child = spawn(binary, [], {
    env: {
      ...process.env,
      HARVEY_DATA_DIR: dataDir,
      HARVEY_LOCAL_DIR: localDir,
      HARVEY_E2E_PICK_PATH: backupDir,
      TAURI_WEBDRIVER_PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = createWriteStream(join(artifactsDir, "app.log"));
  const app: Running = {
    port,
    specName,
    artifactsDir,
    dataDir,
    localDir,
    backupDir,
    child,
    log,
    stderrTail: "",
    exitMessage: undefined,
    exited: new Promise<void>((done) => {
      child.once("exit", (code, signal) => {
        app.exitMessage = `exited with ${signal ?? `code ${code}`}`;
        done();
      });
      child.once("error", (error) => {
        app.exitMessage = `failed to start: ${error.message}`;
        done();
      });
    }),
  };
  // stdio can still deliver data after the `exit` event, i.e. after stopApp ended the log: a write after end would
  // raise an unhandled stream error, so drop it.
  const write = (chunk: Buffer) => {
    if (!log.writableEnded) log.write(chunk);
  };
  log.on("error", () => undefined);
  child.stdout?.on("data", write);
  child.stderr?.on("data", (chunk: Buffer) => {
    write(chunk);
    app.stderrTail = (app.stderrTail + chunk.toString("utf8")).slice(-STDERR_TAIL_BYTES);
  });
  processState[RUNNING] = app;

  const configured = Number(process.env.HARVEY_E2E_READY_TIMEOUT_MS ?? READY_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : READY_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  try {
    while (!(await isReady(port))) {
      if (app.exitMessage) throw new Error(`Test app ${app.exitMessage} before it was ready`);
      if (Date.now() > deadline) {
        throw new Error(
          `Test app not ready after ${timeoutMs / 1000} s (port ${port}). If the binary is not the e2e build ` +
            `(a dev build refuses to start the WebDriver server), rebuild it with: ${BUILD_HINT}`,
        );
      }
      await sleep(READY_POLL_MS);
    }
  } catch (error) {
    const tail = app.stderrTail.trim() || "(empty)";
    await stopApp(true);
    throw new Error(`${(error as Error).message}\n--- app stderr (last ${STDERR_TAIL_BYTES} bytes) ---\n${tail}`);
  }
  return app;
}

/**
 * Stop the app (SIGTERM, SIGKILL after 5 s), close the log, then delete the temp dirs
 * or, when `keepData`, copy them under `artifacts/<spec>/data/` first.
 */
export async function stopApp(keepData: boolean): Promise<void> {
  const app = processState[RUNNING];
  if (!app) return;
  processState[RUNNING] = undefined;
  if (app.exitMessage === undefined) {
    app.child.kill("SIGTERM");
    const killer = setTimeout(() => app.child.kill("SIGKILL"), KILL_GRACE_MS);
    await app.exited;
    clearTimeout(killer);
  }
  await new Promise<void>((done) => app.log.end(done));
  const folders = { data: app.dataDir, local: app.localDir, backup: app.backupDir };
  for (const [name, folder] of Object.entries(folders)) {
    if (keepData) {
      try {
        await cp(folder, join(app.artifactsDir, "data", name), { recursive: true });
      } catch (error) {
        // The only complete copy of a failed spec's files: left where it is.
        console.warn(`[e2e] ${folder} was not copied to the artifacts: ${String(error)}`);
        continue;
      }
    }
    await rm(folder, { recursive: true, force: true });
  }
}

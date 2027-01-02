// What the fake backends of the tests share: the calls received, hooks to hold or fail one, and the version stamps.
import { mockIPC } from "@tauri-apps/api/mocks";

export type Args = Record<string, unknown>;
/** Runs before a command answers: throw to fail it, return a promise to hold it. */
type Before = (args: Args) => unknown;

export abstract class FakeBackend {
  calls: { cmd: string; args: Args }[] = [];
  private queued = new Map<string, Before[]>();
  private version = 0;

  constructor() {
    mockIPC((cmd, args) => this.handle(cmd, (args ?? {}) as Args), { shouldMockEvents: true });
  }

  protected abstract answer(cmd: string, args: Args): unknown;

  async handle(cmd: string, args: Args): Promise<unknown> {
    this.calls.push({ cmd, args });
    const hook = this.queued.get(cmd)?.shift();
    if (hook) await hook(args);
    return this.answer(cmd, args);
  }

  /** Once, before the next `cmd`. */
  before(cmd: string, hook: Before): void {
    this.queued.set(cmd, [...(this.queued.get(cmd) ?? []), hook]);
  }

  fail(cmd: string, error: object = { kind: "storage" }): void {
    this.before(cmd, () => {
      throw error;
    });
  }

  /** Holds the next `cmd` until the returned function is called, then fails it with `error` if given. */
  hold(cmd: string, error?: object): () => void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.before(cmd, async () => {
      await held;
      if (error) throw error;
    });
    return release;
  }

  of(cmd: string): Args[] {
    return this.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  }

  /** The `updated_at` of a new version. */
  stamp(): string {
    this.version += 1;
    return `2026-12-30T11:00:00.${String(this.version).padStart(3, "0")}Z`;
  }
}

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { check, type Doc, type Layer } from "./check-design-file.ts";

const SCRIPT = resolve(import.meta.dir, "check-design-file.ts");

const PAGES = [
  "Read me",
  "--- Foundations",
  "Brand guide",
  "App icon",
  "Components",
  "UI kit",
  "--- Main window",
  "App shell",
  "Dashboard",
  "Clients",
  "Prospects",
  "Matters",
  "People",
  "Companies",
  "Links",
  "--- Editor",
  "Editor · Writing",
  "Editor · Mentions and dates",
  "Editor · Autosave",
  "Editor · Focus mode",
  "--- Settings window",
  "Settings · Window",
  "Settings · General",
  "Settings · Choice lists",
  "Settings · Numbering",
  "Settings · Backup",
  "Settings · Startup",
  "Settings · About",
  "--- Onboarding",
  "Onboarding",
  "--- Drafts and archive",
  "Low-fi · Editor",
  "Low-fi · Mentions and dates",
  "Archive",
];

/** A small document with every known page, built layer by layer. */
function build() {
  const doc: Doc = { pages: [], nodes: {} };
  let next = 1;

  const add = (type: string, name: string, parent?: Layer, extra: Partial<Layer> = {}): Layer => {
    const layer: Layer = { id: next++, name, type, children: [], ...(parent && { parent: parent.id }), ...extra };
    doc.nodes[layer.id] = layer;
    parent?.children?.push(layer.id);
    return layer;
  };
  /** A layer of 100 × 100 at (x, y). */
  const box = (type: string, name: string, parent: Layer, x: number, y = 0, extra: Partial<Layer> = {}) =>
    add(type, name, parent, { transform: [1, 0, 0, 1, x, y], width: 100, height: 100, ...extra });
  for (const name of PAGES) doc.pages.push(add("page", name).id);
  const page = (name: string): Layer => {
    const found = doc.pages.map((id) => doc.nodes[id] as Layer).find((layer) => layer.name === name);
    if (!found) throw new Error(`no page ${name}`);
    return found;
  };

  const controls = box("section", "Controls and forms", page("Components"), 0);
  const set = box("componentSet", "Checkbox", controls, 0);
  const master = box("component", "State=off", set, 0);
  const screen = box("section", "Window", page("App shell"), 0, 0, { width: 500 });
  const light = box("frame", "01 Window · light", screen, 0);
  const dark = box("frame", "01 Window · Dark", screen, 200);
  const instance = box("instance", "Checkbox", light, 0, 0, { component: master.id });
  return { doc, add, box, page, controls, set, master, screen, light, dark, instance };
}

type Fixture = ReturnType<typeof build>;

function found(change: (fixture: Fixture) => void): string[] {
  const fixture = build();
  change(fixture);
  return check(fixture.doc).map((p) => `${p.level} ${p.rule} ${p.page} › ${p.layer}`);
}

test("a valid document has no problem", () => {
  expect(check(build().doc)).toEqual([]);
});

describe("page rules", () => {
  test("page-order: a missing page", () => {
    expect(found(({ doc }) => doc.pages.pop())).toEqual(["error page-order Archive › Archive"]);
  });

  test("page-order: a misplaced page", () => {
    const problems = found(({ doc }) => {
      const [readMe] = doc.pages.splice(0, 1);
      doc.pages.push(readMe as number);
    });
    expect(problems).toEqual(["error page-order Read me › Read me"]);
  });

  test("page-order: a page moved to the front is the only one reported", () => {
    const problems = found(({ doc }) => doc.pages.unshift(doc.pages.pop() as number));
    expect(problems).toEqual(["error page-order Archive › Archive"]);
  });

  test("page-order: a page present twice", () => {
    expect(found(({ doc, add }) => doc.pages.push(add("page", "Archive").id))).toEqual([
      "error page-order Archive › Archive",
    ]);
  });

  test("page-order: a divider with layers", () => {
    expect(found(({ box, page }) => box("frame", "Note", page("--- Editor"), 0))).toEqual([
      "error page-order --- Editor › --- Editor",
    ]);
  });

  test("page-order: a divider with layers still opens its group", () => {
    const problems = found(({ doc, add, box, page }) => {
      box("frame", "Note", page("--- Main window"), 0);
      const links = add("page", "Templates");
      box("frame", "Loose", links, 0);
      doc.pages.splice(7, 0, links.id);
    });
    expect(problems).toEqual([
      "error page-order --- Main window › --- Main window",
      "warning page-unknown Templates › Templates",
      "error loose-frame Templates › Loose",
    ]);
  });

  test("page-unknown: an added page is a warning and keeps the order valid", () => {
    const problems = found(({ doc, add }) => doc.pages.splice(9, 0, add("page", "Templates").id));
    expect(problems).toEqual(["warning page-unknown Templates › Templates"]);
  });

  test("page-unknown: a page outside every group is also an error", () => {
    expect(found(({ doc, add }) => doc.pages.unshift(add("page", "Templates").id))).toEqual([
      "warning page-unknown Templates › Templates",
      "error page-order Templates › Templates",
    ]);
  });

  test("page-name: an issue number", () => {
    const problems = found(({ doc, add }) => doc.pages.push(add("page", "Templates (#48)").id));
    expect(problems).toEqual([
      "error page-name Templates (#48) › Templates (#48)",
      "warning page-unknown Templates (#48) › Templates (#48)",
    ]);
  });
});

describe("master and instance rules", () => {
  test("master-place: a master off the Components page, reported once for a set", () => {
    const problems = found(({ box, page }) => {
      const set = box("componentSet", "Radio", page("Archive"), 0);
      box("component", "State=off", set, 0);
    });
    expect(problems).toEqual(["error master-place Archive › Radio"]);
  });

  test("master-section: the wrong section", () => {
    expect(found(({ box, controls }) => box("component", "Icon / users", controls, 200))).toEqual([
      "error master-section Components › Icon / users",
    ]);
  });

  test("master-section: a sub-section of the right section is fine", () => {
    const problems = found(({ box, controls }) => {
      const inner = box("section", "Radios", controls, 200);
      box("component", "Radio / Large", inner, 0);
    });
    expect(problems).toEqual([]);
  });

  test("master-section: an unknown prefix", () => {
    expect(found(({ box, controls }) => box("component", "Icon buttons", controls, 200))).toEqual([
      "error master-section Components › Icon buttons",
    ]);
  });

  test.each([
    ["Link / External", "Controls and forms"],
    ["Toast / Error", "Menus, tooltips, toasts and pickers"],
  ])("master-section: %s goes in %s", (name, section) => {
    const problems = found(({ box, page }) => {
      const parent = box("section", section, page("Components"), 200);
      box("component", name, parent, 200);
    });
    expect(problems).toEqual([]);
  });

  test("master-section: a bare prefix covers its sub-names", () => {
    expect(found(({ box, controls }) => box("component", "Radio / Large", controls, 200))).toEqual([]);
  });

  test("instance-link: a master that does not exist", () => {
    const problems = found(({ instance }) => {
      instance.component = 9999;
    });
    expect(problems).toEqual(["error instance-link App shell › Checkbox"]);
  });

  test("instance-link: a master that is not a component", () => {
    const problems = found(({ instance, set }) => {
      instance.component = set.id;
    });
    expect(problems).toEqual(["error instance-link App shell › Checkbox"]);
  });

  test("instance-link: a master no page holds any more", () => {
    const problems = found(({ set }) => {
      set.children = [];
    });
    expect(problems).toEqual(["error instance-link App shell › Checkbox"]);
  });
});

describe("layout rules", () => {
  test("loose-frame: a top-level frame on a screen page", () => {
    expect(found(({ box, page }) => box("frame", "Loose", page("UI kit"), 0))).toEqual([
      "error loose-frame UI kit › Loose",
    ]);
  });

  test("loose-frame: an unknown page takes the group of the divider above it", () => {
    const problems = found(({ doc, add, box }) => {
      const links = add("page", "Templates");
      box("frame", "Loose", links, 0);
      doc.pages.splice(9, 0, links.id);
    });
    expect(problems).toEqual(["warning page-unknown Templates › Templates", "error loose-frame Templates › Loose"]);
  });

  test("loose-frame: not on the other pages", () => {
    expect(found(({ box, page }) => box("frame", "Loose", page("Brand guide"), 0))).toEqual([]);
  });

  test("overlap: two top-level layers", () => {
    const problems = found(({ box, page }) => {
      box("frame", "A", page("Brand guide"), 0);
      box("frame", "B", page("Brand guide"), 99);
    });
    expect(problems).toEqual(["error overlap Brand guide › A"]);
  });

  test("overlap: two frames of one section", () => {
    const problems = found(({ dark }) => {
      dark.transform = [1, 0, 0, 1, 50, 50];
    });
    expect(problems).toEqual(["error overlap App shell › 01 Window · light"]);
  });

  test("overlap: layers that only touch are fine", () => {
    const problems = found(({ dark }) => {
      dark.transform = [1, 0, 0, 1, 100, 0];
    });
    expect(problems).toEqual([]);
  });

  test("theme-pair: a frame without its twin", () => {
    expect(found(({ box, screen }) => box("frame", "02 Sidebar-light", screen, 400))).toEqual([
      "warning theme-pair App shell › 02 Sidebar-light",
    ]);
  });

  test("theme-pair: the twin must be in the same section", () => {
    const problems = found(({ box, page, dark }) => {
      const other = box("section", "Sidebar", page("App shell"), 0, 300);
      dark.name = "02 Sidebar / dark";
      box("frame", "02 Sidebar / light", other, 0);
    });
    expect(problems).toEqual([
      "warning theme-pair App shell › 01 Window · light",
      "warning theme-pair App shell › 02 Sidebar / dark",
      "warning theme-pair App shell › 02 Sidebar / light",
    ]);
  });
});

/** A zip with one stored (uncompressed) entry, so the tests need no `zip` command. */
function zip(name: string, content: string): Buffer {
  const data = Buffer.from(content);
  const file = Buffer.from(name);
  const crc = Bun.hash.crc32(data);
  const header = (signature: number, size: number, offsets: { crc: number; name: number }) => {
    const buffer = Buffer.alloc(size);
    buffer.writeUInt32LE(signature, 0);
    buffer.writeUInt32LE(crc, offsets.crc);
    buffer.writeUInt32LE(data.length, offsets.crc + 4);
    buffer.writeUInt32LE(data.length, offsets.crc + 8);
    buffer.writeUInt16LE(file.length, offsets.name);
    return buffer;
  };
  const local = header(0x04034b50, 30, { crc: 14, name: 26 });
  const central = header(0x02014b50, 46, { crc: 16, name: 28 });
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + file.length, 12);
  end.writeUInt32LE(local.length + file.length + data.length, 16);
  return Buffer.concat([local, file, data, central, file, end]);
}

describe("command line", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "check-design-file-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const file = (name: string, content: string | Buffer): string => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const figcraft = (name: string, doc: unknown) => file(name, zip("document.json", JSON.stringify(doc)));
  const cli = (...args: string[]) => {
    const proc = Bun.spawnSync([process.execPath, SCRIPT, ...args]);
    return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
  };

  test("exit 0 with warnings only", () => {
    const { doc, box, screen } = build();
    box("frame", "02 Sidebar · light", screen, 400);
    const { code, stdout } = cli(figcraft("warnings.figcraft", doc));
    expect(stdout).toMatch(/^warning {2}theme-pair {2}App shell › 02 Sidebar · light \(\d+\) {2}no "dark" twin/);
    expect(stdout).toEndWith("check-design-file: 0 errors, 1 warnings\n");
    expect(code).toBe(0);
  });

  test("exit 1 with errors, one line each, even for a name with a line break", () => {
    const { doc, box, page } = build();
    box("frame", "two\nlines", page("UI kit"), 0);
    doc.pages.pop();
    const { code, stdout } = cli(figcraft("errors.figcraft", doc));
    expect(stdout.split("\n")).toEqual([
      "error  page-order  Archive › Archive (-)  missing",
      expect.stringMatching(/^error {2}loose-frame {2}UI kit › two lines \(\d+\) {2}/),
      "check-design-file: 2 errors, 0 warnings",
      "",
    ]);
    expect(code).toBe(1);
  });

  test("control characters of a name do not reach the terminal", () => {
    const { doc, box, page } = build();
    box("frame", "a\u001b[2Kb", page("UI kit"), 0);
    const { stdout } = cli(figcraft("escape.figcraft", doc));
    expect(stdout).toContain("UI kit › a\uFFFD[2Kb (");
    expect(stdout).not.toContain("\u001b");
  });

  test("a long report is not cut when piped", () => {
    const { doc, box, page } = build();
    for (let i = 0; i < 3000; i++) box("frame", `Loose ${i}`, page("UI kit"), i * 200);
    const { stdout } = cli(figcraft("long.figcraft", doc));
    expect(stdout).toEndWith("check-design-file: 3000 errors, 0 warnings\n");
  });

  test.each([
    ["brackets [1].figcraft", "brackets 1.figcraft"],
    ["star *.figcraft", "star 1.figcraft"],
    ["mark ?.figcraft", "mark 1.figcraft"],
  ])("reads %s, not the file its name matches as a pattern", (name, other) => {
    file(other, "not a zip");
    const { code, stdout } = cli(figcraft(name, build().doc));
    expect(stdout).toBe("check-design-file: 0 errors, 0 warnings\n");
    expect(code).toBe(0);
  });

  test.each([
    ["missing", undefined],
    ["damaged", "not a zip"],
  ])("exit 2 for a %s file, even with a good <name>.zip beside it", (name, content) => {
    figcraft(`${name}.figcraft.zip`, build().doc);
    const path = content === undefined ? join(dir, `${name}.figcraft`) : file(`${name}.figcraft`, content);
    const { code, stdout } = cli(path);
    expect(stdout).toBe("");
    expect(code).toBe(2);
  });

  test("exit 2 without an argument", () => {
    const { code, stderr } = cli();
    expect(stderr).toStartWith("usage: ");
    expect(code).toBe(2);
  });

  test.each([
    ["a missing file", () => join(dir, "nope.figcraft")],
    ["a file that is not a zip", () => file("text.figcraft", "hello")],
    ["a zip without document.json", () => file("empty.figcraft", zip("other.json", "{}"))],
    ["invalid JSON", () => file("broken.figcraft", zip("document.json", "{"))],
    ["another document shape", () => figcraft("shape.figcraft", { pages: [] })],
  ])("exit 2 for %s", (_, path) => {
    const { code, stdout, stderr } = cli(path());
    expect(stderr).toStartWith("check-design-file: ");
    expect(stdout).toBe("");
    expect(code).toBe(2);
  });
});

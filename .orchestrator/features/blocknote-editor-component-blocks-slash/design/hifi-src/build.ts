import { file } from "./lib.ts";
import { compactBoard, documentBoard } from "./scenes1.ts";
import { boards } from "./scenes2.ts";
const only = process.argv[3]?.split(",");
const mods: Record<string, (d: boolean) => any> = { compact: compactBoard, document: documentBoard };
Object.assign(mods, boards);
const frames: any[] = []; let y = 0;
for (const [k, fn] of Object.entries(mods)) { if (only && !only.includes(k)) continue;
  const l = fn(false), d = fn(true); l.o.x = 0; l.o.y = y; d.o.x = 1400; d.o.y = y; frames.push(l, d); y += ({ compact: 1100, document: 2000, slash: 1500, toolbar: 1500, link: 900, side: 1500, notice: 700 } as any)[k] ?? 3000; }
const { _bind, ...out } = file("Editor (#50) · hi-fi", frames);
await Bun.write(process.argv[2], JSON.stringify(out));
// after importing out.json: bind each listed text range with selection.bindColorVariable, ids = first frame's id + index
await Bun.write(process.argv[2].replace(/\.json$/, ".bind.json"), JSON.stringify({ first: frames[0].o.name, bind: _bind }));
console.log("frames", frames.length);

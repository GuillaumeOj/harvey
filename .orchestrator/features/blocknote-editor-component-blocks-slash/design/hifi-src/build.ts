import { file, F } from "./lib.ts";
import { compactBoard, documentBoard } from "./scenes1.ts";
const only = process.argv[3]?.split(",");
const mods: Record<string, (d: boolean) => any> = { compact: compactBoard, document: documentBoard };
try { const s2 = await import("./scenes2.ts"); Object.assign(mods, s2.boards); } catch (e) { if (!String(e).includes("Cannot find")) throw e; }
const frames: any[] = []; let y = 0;
for (const [k, fn] of Object.entries(mods)) { if (only && !only.includes(k)) continue;
  const l = fn(false), d = fn(true); l.o.x = 0; l.o.y = y; d.o.x = 1400; d.o.y = y; frames.push(l, d); y += ({ compact: 1100, document: 2000, slash: 1500, toolbar: 1500, link: 900, side: 1500, notice: 700 } as any)[k] ?? 3000; }
await Bun.write(process.argv[2], JSON.stringify(file("Éditeur (#50) · hi-fi", frames)));
console.log("frames", frames.length);

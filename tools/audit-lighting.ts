import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseGm } from "../src/formats/gm";

/** Walks every location model and counts how its materials use each texture type and shadow.tga. */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const ROOT = path.join(GAME, "RESOURCE/MODELS/Locations");

const files: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.gm$/i.test(e.name)) files.push(p);
  }
};
walk(ROOT);

const types = new Map<string, number>();
let withShadow = 0;
let failed = 0;
const shadowDirs = new Set<string>();
const sample: string[] = [];
for (const file of files) {
  try {
    const buf = readFileSync(file);
    const gm = parseGm(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    let shadow = false;
    for (const m of gm.materials) {
      const key = m.textureTypes.join(",");
      types.set(key, (types.get(key) ?? 0) + 1);
      for (const t of m.textures) {
        if (t?.toLowerCase() === "shadow.tga") {
          shadow = true;
          if (sample.length < 6) sample.push(`${path.relative(ROOT, file)} ${m.textures.join(" | ")} types ${m.textureTypes.join(",")} uvSets ${gm.vertexBuffers.map((v) => v.uvSets).join(",")}`);
        }
      }
    }
    if (shadow) {
      withShadow++;
      shadowDirs.add(path.dirname(path.relative(ROOT, file)).toLowerCase());
    }
  } catch {
    failed++;
  }
}
console.log(`${files.length} models, ${failed} unreadable, ${withShadow} use shadow.tga`);
console.log("texture type patterns:", [...types].sort((a, b) => b[1] - a[1]).slice(0, 12));
for (const s of sample) console.log(" ", s);
const missing = [...shadowDirs].filter((d) => !existsSync(path.join(GAME, "RESOURCE/Textures/lighting/day/locations", d, "shadow.tga.tx")));
console.log(`${shadowDirs.size} folders use it, ${missing.length} have no map:`, missing.slice(0, 10));

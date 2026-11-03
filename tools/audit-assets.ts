import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseAn, parseAni } from "../src/formats/an";
import { parseGm } from "../src/formats/gm";
import { parseGrs } from "../src/formats/grs";
import { parsePtc } from "../src/formats/ptc";
import { parseTx } from "../src/formats/tx";

const GAME_DIR =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

interface Tally {
  ok: number;
  trailing: number;
  failures: Map<string, string[]>;
  notes: Map<string, number>;
}

const tally = new Map<string, Tally>();
function get(kind: string): Tally {
  let t = tally.get(kind);
  if (!t) tally.set(kind, (t = { ok: 0, trailing: 0, failures: new Map(), notes: new Map() }));
  return t;
}
function note(t: Tally, key: string) {
  t.notes.set(key, (t.notes.get(key) ?? 0) + 1);
}

const parsers: Record<string, (file: string, t: Tally) => void> = {
  ".gm": (file, t) => {
    const gm = parseGm(readFileSync(file));
    note(t, `version ${gm.version}`);
    if (gm.bsp) note(t, "with collision");
    if (gm.vertexBuffers.some((v) => v.animated)) note(t, "skinned");
    for (const o of gm.objects) {
      if (o.triangleStart + o.triangleCount > gm.indices.length / 3) throw new Error("object triangles out of range");
      if (o.material >= gm.materials.length) throw new Error("object material out of range");
    }
    if (gm.vertexBuffers.some((v) => !Number.isInteger(v.vertexCount))) throw new Error("vertex buffer not a whole number of vertices");
    if (gm.trailingBytes) t.trailing++;
  },
  ".tx": (file, t) => {
    const tx = parseTx(readFileSync(file));
    note(t, tx.sourceFormat);
    if (tx.layered) note(t, `flags ${tx.flags}`);
    if (tx.trailingBytes) {
      t.trailing++;
      note(t, `trailing with flags ${tx.flags}`);
    }
  },
  ".an": (file, t) => {
    const an = parseAn(readFileSync(file));
    if (an.trailingBytes) t.trailing++;
    note(t, `fps ${an.fps}`);
  },
  ".ani": (file, t) => {
    const ani = parseAni(readFileSync(file, "latin1"));
    if (!ani.animation) throw new Error("no animation key");
    note(t, "actions " + (ani.actions.size > 20 ? ">20" : "<=20"));
  },
  ".grs": (file, t) => {
    const grs = parseGrs(readFileSync(file));
    note(t, grs.count ? "with blades" : "empty");
  },
  ".ptc": (file, t) => {
    const ptc = parsePtc(readFileSync(file));
    note(t, `version ${ptc.version}`);
    note(t, ptc.isSea ? "sea" : "land");
  },
};

for (const file of walk(path.join(GAME_DIR, "RESOURCE"))) {
  const ext = path.extname(file).toLowerCase();
  const parse = parsers[ext];
  if (!parse) continue;
  const t = get(ext);
  try {
    parse(file, t);
    t.ok++;
  } catch (e) {
    const key = String((e as Error).message).replace(/\d+/g, "N");
    const list = t.failures.get(key) ?? [];
    list.push(path.relative(GAME_DIR, file));
    t.failures.set(key, list);
  }
}

let failed = 0;
for (const [ext, t] of tally) {
  const bad = [...t.failures.values()].reduce((n, l) => n + l.length, 0);
  failed += bad;
  console.log(`${ext}: ${t.ok} ok, ${bad} failed, ${t.trailing} with trailing bytes`);
  console.log(`   ${[...t.notes].map(([k, v]) => `${k}: ${v}`).join(", ")}`);
  for (const [why, files] of t.failures) console.log(`   FAIL ${why} (${files.length}) e.g. ${files.slice(0, 3).join(" | ")}`);
}
// sky.gm, big_sky.gm, small_sky.gm, light.gm and sphere.gm use geometry formats no game script refers to.
const KNOWN_UNREADABLE = 5;
process.exit(failed > KNOWN_UNREADABLE ? 1 : 0);

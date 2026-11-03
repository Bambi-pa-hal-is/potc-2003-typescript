import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DialogSession } from "../src/engine/dialog";
import { bootStory } from "../src/engine/story";
import { Obj, ScriptError } from "../src/script/vm";
import { Shops } from "../src/ui/shop";

/** Runs every dialog file in the game offline, walking its answers, and counts what breaks. */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const PROGRAM = path.join(GAME, "PROGRAM");

function reader(file: string, root = PROGRAM): string | null {
  const parts = file.replace(/\\/g, "/").split("/");
  let dir = root;
  for (const part of parts) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

const session = new DialogSession(async (p) => reader(p));
await session.init();
// As the game runs them: with every script loaded, and the world behind them.
const shops = new Shops(session, async (p) => reader(p, GAME));
await shops.init();
await bootStory(session, shops.ui);

const files = readdirSync(path.join(PROGRAM, "DIALOGS")).filter((f) => /_dialog\.c$/i.test(f));
let spoken = 0;
let silent = 0;
let nodes = 0;
let crashed = 0;
/** Lines with nothing to answer, and exits the script does not honour: both would trap the player. */
const deadEnds = new Map<string, number>();
const noted = (file: string, go: string) => deadEnds.size < 60 && deadEnds.set(`${file} -> ${go}`, 1);
const failures: string[] = [];

for (const file of files) {
  const npc = new Obj();
  npc
    .set("id", "audit")
    .set("name", "Audit")
    .set("lastname", "Person")
    .set("sex", "man")
    .set("nation", 0)
    .set("quest.meeting", "0")
    .set("Dialog.Filename", file)
    .set("Dialog.CurrentNode", "First time")
    .set("Dialog.TempNode", "First time");
  try {
    let line = await session.start(npc);
    if (!line?.text) {
      silent++;
      continue;
    }
    spoken++;
    if (!line.links.length) noted(file, "First time");
    // Follow the first answers a few steps in.
    const queue = line.links.slice(0, 4).map((l) => l.go);
    const seen = new Set<string>();
    while (queue.length && seen.size < 12) {
      const go = queue.shift()!;
      if (!go || seen.has(go) || go === "exit") continue;
      seen.add(go);
      line = session.choose(go);
      nodes++;
      if (!line) break;
      if (!line.links.length) noted(file, go);
      queue.push(...line.links.slice(0, 3).map((l) => l.go));
    }
    if (line && line.links.some((l) => l.go === "exit") && session.choose("exit")) noted(file, "exit ignored");
    session.exit();
  } catch (e) {
    crashed++;
    if (failures.length < 12) failures.push(`${file}: ${e instanceof ScriptError ? e.message : (e as Error).stack?.split("\n").slice(0, 3).join(" | ")}`);
  }
}

console.log(`dead ends: ${deadEnds.size}`);
for (const k of deadEnds.keys()) console.log(`  ${k}`);
console.log(`${files.length} dialog files: ${spoken} spoke, ${silent} silent, ${crashed} crashed, ${nodes} further nodes run`);
for (const f of failures) console.log(`  ${f}`);
const missing = [...session.vm.missing].sort((a, b) => b[1] - a[1]);
console.log(`missing (${missing.length}): ${missing.slice(0, 40).map(([k, v]) => `${k}:${v}`).join(" ")}`);
process.exit(crashed ? 1 : 0);

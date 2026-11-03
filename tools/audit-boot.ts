import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DialogSession } from "../src/engine/dialog";
import { bootStory, completeQuest, questNames } from "../src/engine/story";
import { ScriptError } from "../src/script/vm";
import { Shops } from "../src/ui/shop";

/**
 * Boots the game offline as src/engine/story.ts does, then fires every quest reaction in the scripts, and lists what
 * crashes and what has no engine behind it, most called first. That list is the work left before the story can run.
 * Firing them all in a row is nonsense as a story, so this shows what the code asks for, not that any quest plays well.
 */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function find(root: string, file: string): string | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

const session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
await session.init();
await new Shops(session, async (p) => find(GAME, p)).init();
const start = performance.now();
await bootStory(session);
const { vm } = session;
console.log(`Booted in ${(performance.now() - start).toFixed(0)} ms. Main character: ${session.player.get("id")}, quest entries: ${questNames(session).length}`);
console.log(`Missing during boot: ${[...vm.missing.keys()].join(" ") || "nothing"}`);

const cases = new Set<string>();
for (const file of ["QUESTS/quests_reaction.c", "QUESTS/both_reaction.c"]) {
  for (const [, name] of (find(path.join(GAME, "PROGRAM"), file) ?? "").matchAll(/^\s*case\s+"([^"]+)"\s*:/gm)) cases.add(name);
}

vm.missing.clear();
let fine = 0;
const crashes = new Map<string, string[]>();
for (const quest of cases) {
  try {
    completeQuest(session, quest);
    fine++;
  } catch (e) {
    const message = (e instanceof ScriptError || e instanceof Error ? e.message : String(e)).slice(0, 90);
    crashes.set(message, [...(crashes.get(message) ?? []), quest]);
  }
}
console.log(`\nQuest reactions: ${cases.size}. Ran: ${fine}. Crashed: ${cases.size - fine}, in ${crashes.size} ways.`);
for (const [message, quests] of [...crashes].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) console.log(`  ${String(quests.length).padStart(4)}  ${message}  (${quests[0]})`);
const missing = [...vm.missing].sort((a, b) => b[1] - a[1]);
console.log(`\nNo engine behind ${missing.length} names, ${missing.reduce((n, [, c]) => n + c, 0)} calls:`);
console.log(missing.map(([k, n]) => `${k}:${n}`).join(" "));

// The engine's whole surface, as the scripts declare it, whether or not this run reached it.
const declared = new Set<string>();
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!name.includes(".")) walk(full);
    else if (/\.[ch]$/i.test(name)) for (const [, fn] of readFileSync(full, "latin1").matchAll(/^\s*native\s+\w+\s+(\w+)\s*\(/gm)) declared.add(fn);
  }
};
walk(path.join(GAME, "PROGRAM"));
const open = [...declared].filter((n) => !vm.natives.has(n.toLowerCase())).sort();
console.log(`\nDeclared native: ${declared.size}. Implemented: ${declared.size - open.length}. Not yet: ${open.length}`);
console.log(open.join(" "));

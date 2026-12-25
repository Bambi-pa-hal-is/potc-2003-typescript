import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DialogSession } from "../src/engine/dialog";
import { bootStory, completeQuest, location } from "../src/engine/story";
import { parseGm } from "../src/formats/gm";
import { Obj, toNumber, toText, type Value } from "../src/script/vm";
import { Shops } from "../src/ui/shop";

/**
 * Runs every quest reaction in the game offline, main story and side quests alike, and lists what breaks: scripts that
 * stop, messages nothing answers, people sent to places or locators that do not exist, and conditions no check knows.
 */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const PROGRAM = path.join(GAME, "PROGRAM");
const listings = new Map<string, string[]>();
function find(root: string, file: string): Buffer | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    if (!listings.has(dir)) listings.set(dir, existsSync(dir) ? readdirSync(dir) : []);
    const hit = listings.get(dir)!.find((n) => n.toLowerCase() === part.toLowerCase());
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir);
}
async function boot() {
  const session = new DialogSession(async (p) => find(PROGRAM, p)?.toString("latin1") ?? null);
  await session.init();
  const shops = new Shops(session, async (p) => find(GAME, p)?.toString("latin1") ?? null);
  await shops.init();
  await bootStory(session, shops.ui);
  return { session, shops };
}

const cases: string[] = [];
for (const file of ["quests_reaction.c", "both_reaction.c"]) {
  const text = find(PROGRAM, `QUESTS/${file}`)!.toString("latin1").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
  for (const m of text.matchAll(/^\s*case\s+"([^"]+)"/gm)) cases.push(m[1]);
}

const found = new Map<string, Set<string>>();
let current = "";
const note = (what: string) => {
  if (!found.has(what)) found.set(what, new Set());
  found.get(what)!.add(current);
};
const warn = console.warn;
console.warn = (...a: unknown[]) => note(`warning: ${a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ").slice(0, 200)}`);

let { session, shops } = await boot();
const known = new Set<string>();
for (const m of find(PROGRAM, "QUESTS/quests_check.c")!.toString("latin1").matchAll(/case\s+"([^"]+)"/g)) known.add(m[1].toLowerCase());

/** Functions whose messages only tell the engine what game.ts reads from the attributes the script sets as well. */
const ported = new Set<string>([]);
const locatorCache = new Map<string, Set<string> | null>();
function hasLocator(place: string, group: string, name: string): boolean | null {
  const key = place.toLowerCase();
  if (!locatorCache.has(key)) {
    const loc = location(session, place);
    const dir = loc?.get("filespath.models");
    const file = loc?.get("models.always.locators") || loc?.get("models.day.locators");
    const data = dir !== undefined && file ? find(GAME, `RESOURCE/MODELS/${dir}/${file}.gm`) : null;
    locatorCache.set(key, data ? new Set(parseGm(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer).labels.map((l) => `${l.groupName}/${l.name}`.toLowerCase())) : null);
  }
  const set = locatorCache.get(key);
  return set ? set.has(`${group}/${name}`.toLowerCase()) : null;
}

function watch() {
  const { vm } = session;
  const inner = vm as unknown as { invoke(fn: { name: string }, args: Value[]): Value };
  const invoke = inner.invoke.bind(vm);
  const stack: string[] = [];
  inner.invoke = (fn, args) => {
    stack.push(fn.name.toLowerCase());
    try {
      return invoke(fn, args);
    } finally {
      stack.pop();
    }
  };
  const send = vm.natives.get("sendmessage")!;
  const names = new Map<Value, string>();
  for (const [k, v] of vm.defines) if (/^(msg_|ai_message|lai_message)/.test(k)) names.set(v, names.has(v) ? `${names.get(v)}|${k}` : k);
  vm.native("SendMessage", (m, args) => {
    const before = shops.ui.onMessage;
    let answered = true;
    shops.ui.onMessage = (id, a) => {
      const r = before(id, a);
      if (r === undefined) answered = false;
      return r;
    };
    const result = send(m, args);
    shops.ui.onMessage = before;
    // The function the reaction itself called. One the port has a hand in (actors.ts) keeps the script as __script_.
    const by = stack[stack.findIndex((f) => /questcomplete$/i.test(f)) + 1] ?? "";
    if (!answered && !stack.some((f) => vm.functions.has(`__script_${f}`) || ported.has(f))) note(`message not answered: ${names.get(args[2]) ?? toText(args[2])} from ${by}`);
    return result;
  });
  session.onReload = (where, group, locator) => {
    if (hasLocator(where, group, locator) === false) note(`player sent to ${where} ${group}/${locator}: no such locator`);
  };
}
watch();

let ran = 0;
const threw: string[] = [];
for (const quest of cases) {
  current = quest;
  const { vm } = session;
  const table = vm.globals.get("characters") as unknown as Obj[];
  const at = () => new Map(table.map((c, i) => [i, c instanceof Obj ? `${c.get("location")}|${c.get("location.group")}|${c.get("location.locator")}` : ""]));
  const before = at();
  try {
    session.events!.inside(() => completeQuest(session, quest));
    ran++;
  } catch (e) {
    threw.push(quest);
    note(`stopped: ${(e as Error).message.slice(0, 200)}`);
  }
  for (const [i, now] of at()) {
    if (now === before.get(i)) continue;
    const [place, group, name] = now.split("|");
    if (!place || place.toLowerCase() === "none" || !group || !name) continue;
    if (toNumber(vm.call("FindLocation", [place])) < 0) {
      if (toNumber(vm.call("FindIsland", [place])) < 0) note(`${table[i].get("id")} sent to ${place}, which is nowhere`);
    } else if (hasLocator(place, group, name) === false) note(`${table[i].get("id")} sent to ${place} ${group}/${name}: no such locator`);
  }
  for (const [name, q] of session.player.path("quest", false)?.children ?? []) {
    for (const side of ["win_condition", "fail_condition"]) {
      for (const [slot, c] of q.path(side, false)?.children ?? []) {
        const kind = String(c.value ?? "");
        if (/^l\d+$/.test(slot) && kind && !known.has(kind.toLowerCase())) note(`${name}: no check for condition ${kind}`);
      }
    }
  }
  if (process.argv.includes("--fresh") || threw.at(-1) === quest) {
    ({ session, shops } = await boot());
    watch();
  }
}
console.warn = warn;
current = "any";
for (const [name, n] of session.vm.missing) note(`no such function: ${name} (${n} calls)`);
console.log(`${cases.length} reactions, ${ran} ran through, ${threw.length} stopped`);
for (const [what, where] of [...found].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${String(where.size).padStart(4)}  ${what}   [${[...where].slice(0, 4).join(", ")}]`);

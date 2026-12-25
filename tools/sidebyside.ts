/**
 * Side-by-side test: the original 2003 game (test-install, windowed) next to the browser port, both playing the main
 * quest by themselves, step by step, with the same commands. Run with `npm run sbs`.
 *
 *   § (or Pause/Break)  pauses both (a global hotkey, neither game uses it); the panel takes the focus, you type a comment
 *                   and press Ctrl+Enter. Both games' state, a screenshot of each and a save of each are kept with it.
 *   Differences     what the two games report is compared after every move (location, doors, who is there, the main
 *                   line, and every line and answer of every conversation). A difference is logged and pauses the run.
 *
 * Both players are invulnerable and have all the gold. Teleporting is only done inside a location, to a door or to a
 * person; a door is then used like the player would use it. The one exception is the voyage between islands, which
 * is stood in for by arriving at the far port.
 *
 * Options: --resume N (load the checkpoint both games were saved to at the start of step N in an earlier run, and go on
 *          from there)  --start N (first step, 1 based, from a new game)  --no-autopause (log differences, do not stop)  --port-only  --orig-only
 *          --arrived (with --resume N: load the checkpoint taken once both games stood at step N's place, and play from its talk)
 *          --arrived (with --resume N: load the checkpoint taken once both games stood at step N's place, just before its
 *          talk, and play from there: no walk to it)  --new-session (do not append to today's comments file)
 *          --no-watch (do not move the player next to a fight)
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { OriginalGame, ROOT } from "./sbs/original";
import { PortGame } from "./sbs/port";
import { seedGames } from "./sbs/seed";
import { compareTalks, TalkTracker } from "./sbs/talks";
import { parseGm } from "../src/formats/gm";
import { parseLocations } from "../src/engine/locations";
import { STEPS, landingKey, parseLandings, pickAnswer, route, type Graph, type Landings, type Step } from "./sbs/plan";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const seed = flag("seed") ? Number(args[args.indexOf("--seed") + 1]) : 12345;
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || (flag("seed") && flag("unseeded"))) {
  throw new Error("Use --seed 0 through 4294967295 or --unseeded");
}
const seeded = !flag("unseeded") && (!flag("visual") || flag("seed"));
/** --resume N: load both games from the checkpoint saved at the start of step N (by an earlier run) and go on from there. */
const RESUME = args.includes("--resume") ? Number(args[args.indexOf("--resume") + 1]) || 0 : 0;
const START = RESUME || Number(args[args.indexOf("--start") + 1]) || 1;
/** One save of each game per step, kept from the last run that reached it: what --resume loads. */
const CHECKPOINTS = path.join(ROOT, "web", "sbs-checkpoints");
/** --arrived (with --resume N): load the checkpoint taken on arrival at step N's place, and play from its talk. */
const ARRIVED = flag("arrived") && RESUME > 0;
const AUTOPAUSE = !flag("no-autopause");
const USE_PORT = !flag("orig-only");
const USE_ORIG = !flag("port-only");
const PORT_URL = "http://127.0.0.1:5180/?sbs";
const PANEL_PORT = 5191;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** A wait that also holds while the test is paused, so a pause takes hold in the middle of a step, not after it. */
const wait = async (ms: number) => {
  await sleep(ms);
  while (paused) await sleep(100);
};
const lc = (s: string | undefined) => (s ?? "").toLowerCase();
/** The original's log writes a line break inside a text as a backslash and an n. */
const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/\\n/g, " ").replace(/[^a-z0-9]+/g, "");
const py = (...a: string[]) => spawnSync("python", [path.join(ROOT, "tools", "sbs_win.py"), ...a], { encoding: "utf8" });

const orig = new OriginalGame();
const port = new PortGame();
/** How each game's talks begin, from every state read of it (tools/sbs/talks.ts). */
const talks = { port: new TalkTracker(), original: new TalkTracker() };
const readPort = port.state.bind(port);
port.state = async () => {
  const s = await readPort();
  talks.port.see(s);
  return s;
};
const readOriginal = orig.look.bind(orig);
orig.look = async () => {
  const s = await readOriginal();
  talks.original.see(s);
  return s;
};
async function syncSeed(label: string, side: "original" | "port" | "both" = "both") {
  if (!seeded) return;
  const native = USE_ORIG && side !== "port" ? orig : undefined;
  const browser = USE_PORT && side !== "original" ? port : undefined;
  await seedGames(seed, native, browser);
  log(`gameplay seed ${seed} applied to ${native && browser ? "both games" : native ? "original" : "port"} before ${label}`);
}
const children: ChildProcess[] = [];

// ---------------------------------------------------------------- session record
const session = path.join(ROOT, "web", "sbs-sessions", new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
mkdirSync(session, { recursive: true });
const commentsFile = path.join(session, "comments.md");
writeFileSync(commentsFile, "# Side-by-side comments\n\nEach entry has a folder next to this file with both games' state, screenshots and saves.\n\n");

interface Desync {
  step: string;
  kind: string;
  detail: string;
  port?: unknown;
  original?: unknown;
}
const desyncs: Desync[] = [];
const seen = new Set<string>();
const logLines: string[] = [];
const log = (line: string) => {
  const t = new Date().toLocaleTimeString();
  logLines.push(`${t}  ${line}`);
  if (logLines.length > 400) logLines.shift();
  console.log(`${t}  ${line}`);
  appendFileSync(path.join(session, "run.log"), `${t}  ${line}\n`);
};

// ---------------------------------------------------------------- pause and comments
let paused = false;
let pauseReason = "";
let snapshotDir = "";
let snapshotN = 0;
let submitRequested = false;
let skipStep = false;
/** The run stopped itself (a difference or a dead end), rather than being paused by a person. */
let autoPaused = false;
let stepIndex = 0;
let currentStep: Step | null = null;

async function gate(): Promise<void> {
  while (paused) await sleep(200);
}

async function snapshot(label: string): Promise<string> {
  const dir = path.join(session, `${String(++snapshotN).padStart(3, "0")}-${label.replace(/[^a-z0-9-]+/gi, "_").slice(0, 40)}`);
  mkdirSync(dir, { recursive: true });
  const [ps, os] = await Promise.all([USE_PORT ? port.state().catch(() => null) : null, USE_ORIG ? orig.look().catch(() => orig.last) : null]);
  writeFileSync(path.join(dir, "state-port.json"), JSON.stringify(ps, null, 2));
  writeFileSync(path.join(dir, "state-original.json"), JSON.stringify(os, null, 2));
  writeFileSync(path.join(dir, "step.json"), JSON.stringify({ index: stepIndex + 1, step: currentStep?.id, title: currentStep?.title, say: currentStep?.say }, null, 2));
  const tasks: Promise<unknown>[] = [];
  if (USE_PORT) {
    tasks.push(port.page.screenshot({ path: path.join(dir, "port.png") }).catch(() => {}));
    tasks.push(
      (async () => {
        const result = await port.call("save", `sbs-${snapshotN}`, `sbs ${label}`).catch((e) => String(e));
        if (result === "ok") writeFileSync(path.join(dir, "port-save.json"), (await port.call<string | null>("saveData", `sbs-${snapshotN}`)) ?? "");
        else writeFileSync(path.join(dir, "port-save.txt"), `not saved: ${result}`);
      })(),
    );
  }
  if (USE_ORIG) {
    spawnSync("python", [path.join(ROOT, "tools", "gamectl.py"), "shot", path.join(dir, "original.png")], { encoding: "utf8" });
    tasks.push(
      (async () => {
        const result = await orig.send("save", `sbs_${snapshotN}`);
        await wait(1500);
        const file = orig.saveFile(`sbs_${snapshotN}`);
        if (file) copyFileSync(file, path.join(dir, "original-save.bin"));
        writeFileSync(path.join(dir, "original-save.txt"), `${result}; ${file ? "saved" : "no file"}`);
      })(),
    );
  }
  await Promise.all(tasks);
  return dir;
}

async function pause(reason: string): Promise<void> {
  if (paused) return;
  paused = true;
  pauseReason = reason;
  submitRequested = false;
  log(`PAUSED: ${reason}`);
  autoPaused = !/by hotkey|by hand/.test(reason);
  // Both games stop first (the snapshot below takes a few seconds), then the panel gets the mouse and the keyboard.
  await Promise.all([USE_PORT ? port.call("freeze", true).catch(() => {}) : null, USE_ORIG ? orig.send("freeze", "0").catch(() => {}) : null]);
  if (!autoPaused) py("focus", "SBS Control"); // a stop of its own does not take the focus from whoever is working
  snapshotDir = "";
  snapshotDir = await snapshot(reason.slice(0, 30) || "pause");
  if (!autoPaused) py("focus", "SBS Control");
}

/** After a pause: both games are told they are active again, set running, and checked to be updating their screens. */
async function wakeUp(): Promise<void> {
  if (USE_PORT) {
    py("wake", "SBS Port");
    await port.call("freeze", false).catch(() => {});
  }
  if (USE_ORIG) {
    py("wake", "Storm Engine"); // last, so the original keeps the keyboard
    void orig.send("freeze", "1").catch(() => {});
    const before = orig.last?.frame ?? 0;
    for (let i = 0; i < 4; i++) {
      await sleep(1500);
      orig.poll();
      if ((orig.last?.frame ?? 0) > before) return;
      log("the original is not updating yet: waking it again");
      py("wake", "Storm Engine");
      void orig.send("freeze", "1").catch(() => {});
    }
    log("the original still does not update: click its window once");
  }
}

function resume(comment: string): void {
  if (comment.trim()) {
    const entry = `## ${path.basename(snapshotDir)}\n\nStep ${stepIndex + 1}: ${currentStep?.title ?? ""}  \nReason: ${pauseReason}\n\n${comment.trim()}\n\n`;
    appendFileSync(commentsFile, entry);
    writeFileSync(path.join(snapshotDir, "comment.txt"), `${pauseReason}\n\n${comment.trim()}\n`);
    log(`comment saved in ${path.basename(snapshotDir)}`);
  }
  paused = false;
  pauseReason = "";
  submitRequested = false;
  void wakeUp();
  log("resumed");
}

// ---------------------------------------------------------------- differences
async function differ(kind: string, detail: string, p?: unknown, o?: unknown, quiet = false): Promise<void> {
  const key = `${kind}|${detail.replace(/^[^:]*: /, "")}`; // the same difference in the same place is reported once per run
  if (seen.has(key)) return;
  seen.add(key);
  desyncs.push({ step: currentStep?.id ?? "", kind, detail, port: p, original: o });
  appendFileSync(path.join(session, "desyncs.jsonl"), JSON.stringify({ step: currentStep?.id, kind, detail, port: p, original: o }) + "\n");
  log(`DIFFERENT (${kind}): ${detail}`);
  if (AUTOPAUSE && !quiet) await pause(`${kind}: ${detail}`);
  await gate();
}

const idsOf = (people: string[]) => new Set(people.map((p) => lc(p.split("@")[0])));

const deg = (r: number) => Math.round((r * 180) / Math.PI);
/** How far apart two facings are, 0..π. */
const turnBetween = (a: number, b: number) => Math.abs((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
/**
 * Which way the player faces in the two games, after a teleport or a load: a difference of more than 25° is logged
 * (not paused on), so the cases where the port turns the player or the camera its own way can be found and fixed.
 */
async function compareFacing(label: string): Promise<void> {
  if (!USE_PORT || !USE_ORIG) return;
  const [p, o] = await Promise.all([port.state(), orig.look()]);
  if (p.ay == null || o.ay == null || p.sea || o.sea || p.map || o.map || lc(p.loc) !== lc(o.loc)) return;
  if (turnBetween(p.ay, o.ay) <= (25 * Math.PI) / 180) return;
  const cam = p.camYaw != null && turnBetween(p.camYaw, p.ay) > 0.2 ? ` (the port's camera looks ${deg(p.camYaw)}°)` : "";
  await differ("facing", `${label}: the player faces ${deg(p.ay)}° in the port, ${deg(o.ay)}° in the original${cam}`, p.ay, o.ay, true);
}

/** Where a scene's walk brought the player: one held up on the way (Greenford's prison guards) must not pass unseen, as later steps teleport. */
const SPOT_APART = 1.5;
async function compareSpot(label: string): Promise<void> {
  if (!USE_PORT || !USE_ORIG) return;
  const [p, o] = await Promise.all([port.state(), orig.look()]);
  if (!p.dlg || !o.dlg || p.sea || o.sea || lc(p.loc) !== lc(o.loc) || !p.pos || !o.pos) return;
  const apart = Math.hypot(p.pos[0] - o.pos[0], p.pos[p.pos.length - 1] - o.pos[o.pos.length - 1]);
  if (apart <= SPOT_APART) return;
  const at = (v: number[]) => v.map((n) => n.toFixed(1)).join(",");
  await differ("spot", `${label} in ${p.loc}: the player is ${apart.toFixed(1)} m apart, at ${at(p.pos)} in the port, ${at(o.pos)} in the original`, p.pos, o.pos, true);
}

/**
 * Load holds: each game stops the moment it has loaded a location (src/dev/sidebyside.ts, src/scripts/harness.c), and
 * this lets both go on together once both have. Otherwise a quicker load in one game gives its scripted walks a head
 * start: Massoni, sent to Oxbay_town's gate, got there 2 s before the port's player and left the town without him.
 * A game that loads a place the other does not is let go after HOLD_ALONE_MS.
 */
const HOLD_ALONE_MS = 15000;
/** While a resume loads its saves: the hold loop leaves both games alone. */
let holdsOff = false;
function startLoadHolds(): void {
  if (!USE_PORT || !USE_ORIG) return;
  let since = { p: 0, o: 0 };
  let releasedAt = 0; // the original's frame at the last release: an older state record still says it is held
  let busy = false;
  setInterval(async () => {
    if (busy || paused || holdsOff) return;
    busy = true;
    try {
      orig.poll();
      const o = orig.last;
      const p = await port.state();
      if (!o || o.phase) return;
      if (!p.hold) await port.call("holdloads", true);
      if (!o.hold) await orig.send("holdloads", "1");
      const oHeld = o.held && o.frame > releasedAt;
      const now = Date.now();
      since = { p: p.held ? since.p || now : 0, o: oHeld ? since.o || now : 0 };
      if (p.held && oHeld) {
        const first = since.p <= since.o ? "port" : "original";
        await Promise.all([orig.send("release"), port.call("release")]);
        releasedAt = orig.last?.frame ?? o.frame;
        log(`  both have loaded ${p.loc}: they go on together (the ${first} waited ${Math.abs(since.p - since.o)} ms)`);
        since = { p: 0, o: 0 };
      } else if (p.held && now - since.p > HOLD_ALONE_MS) {
        log(`  only the port has loaded a place (${p.loc}): it goes on alone`);
        await port.call("release");
        since.p = 0;
      } else if (oHeld && now - since.o > HOLD_ALONE_MS) {
        log(`  only the original has loaded a place (${o.loc}): it goes on alone`);
        await orig.send("release");
        releasedAt = orig.last?.frame ?? o.frame;
        since.o = 0;
      }
    } catch {
      // a game busy loading or closing: the next tick looks again
    } finally {
      busy = false;
    }
  }, 100);
}

async function compareWorld(label: string, quiet = false): Promise<void> {
  if (!USE_PORT || !USE_ORIG) return;
  // Moves to and from the sea and the map are story-driven and not equally quick in the two games: let them agree first.
  for (let i = 0; i < 120; i++) {
    const [a, b] = await Promise.all([port.state(), orig.look()]);
    // a load that takes the port longer (or the original) leaves one a place behind for a while: let them meet
    if (a.sea === b.sea && a.map === b.map && (a.sea || a.map || label.startsWith("after ") || lc(a.loc) === lc(b.loc)) && !a.busy) break;
    await wait(500);
  }
  let p = await port.state();
  let o = await orig.look();
  if (p.sea !== o.sea) return differ("sea", `${label}: the port is ${p.sea ? "" : "not "}at sea and the original is ${o.sea ? "" : "not "}at sea`, p.sea, o.sea, quiet);
  if (p.map !== o.map) return differ("map", `${label}: the port is ${p.map ? "" : "not "}on the world map and the original is ${o.map ? "" : "not "}on it`, p.map, o.map, quiet);
  if (p.sea || p.map) return; // the sea and the map have no doors or people to compare
  // After a hop one game may be a place ahead: the jungles' auto-reload doors take the original on at once (a player who
  // arrives next to one is through it when the hold lets go), and the walk then plans each game from where it is. Logged,
  // not stopped on: a way that cannot be walked is stopped on by the planner itself ("no way from ...").
  if (lc(p.loc) !== lc(o.loc)) return differ("location", `${label}: port is in ${p.loc}, original in ${o.loc}`, p.loc, o.loc, quiet || label.startsWith("after "));
  // A door that goes nowhere (reload.lN.go = "", as the Falaise tavern's stairs before the story opens them) can be used
  // in neither game: the original lists it and the port leaves it out.
  const usable = (r: string) => !/>(!closed)?$/.test(r);
  const pr = new Set(p.reloads.filter(usable).map(lc));
  const or = new Set(o.reloads.filter(usable).map(lc));
  const onlyP = [...pr].filter((x) => !or.has(x));
  const onlyO = [...or].filter((x) => !pr.has(x));
  if (onlyP.length || onlyO.length) await differ("doors", `${p.loc}: only in port [${onlyP}] only in original [${onlyO}]`, p.reloads, o.reloads, quiet);
  // Someone walking out (Amiel Berangere off to "none") or a scene still placing people: give it a few seconds to agree.
  let pp = idsOf(p.people);
  let op = idsOf(o.people);
  // each game rolls its own encounters and monsters: waiting for those to agree would wait for ever
  const rolledOnes = (x: string) => /^enc_char\d+$|^location fantom character <\d+>$/.test(x);
  const apart = () => [[...op].filter((x) => !pp.has(x) && !rolledOnes(x)), [...pp].filter((x) => !op.has(x) && !rolledOnes(x))];
  // a fight left to the games takes longer to end in the one that fights slower
  for (let i = 0; i < (currentStep?.natural ? 120 : 16) && apart().some((l) => l.length); i++) {
    await wait(500);
    const [a, b] = await Promise.all([port.state(), orig.look()]);
    if (lc(a.loc) !== lc(p.loc) || lc(b.loc) !== lc(o.loc) || a.sea || b.sea || a.map || b.map) break;
    pp = idsOf(a.people);
    op = idsOf(b.people);
  }
  const [missingInPort, missingInOrig] = apart();
  if (missingInPort.length || missingInOrig.length) {
    // Encounters and jungle monsters are each game's own roll (LAi_CreateEncounters, LEnc_MonstersLoginStart's rand(100)):
    // logged, but no reason to stop.
    // The officer running to the shipyard door ahead of the player (Story_RunToTheShipyardThroughOxbay) is in the town in
    // whichever game has not got him there yet: a matter of speed, logged as a difference but nothing to stop for.
    const rolled = [...missingInPort, ...missingInOrig].every((x) => /^enc_char\d+$|^location fantom character <\d+>$/.test(x) || (/^counterspy$/i.test(x) && /^oxbay_town$/i.test(p.loc)));
    await differ("people", `${p.loc}: not in port [${missingInPort.slice(0, 8)}] not in original [${missingInOrig.slice(0, 8)}]`, [...pp], [...op], quiet || rolled);
  }
  // A scene moves the story on when the people reach each other: the slower game gets a few seconds to get there too.
  for (const end = Date.now() + 8000; norm(p.mainLine) !== norm(o.mainLine) && Date.now() < end; ) {
    await wait(400);
    [p, o] = await Promise.all([port.state(), orig.look()]);
  }
  if (norm(p.mainLine) !== norm(o.mainLine)) await differ("mainline", `${label}: port quest.main_line "${p.mainLine}", original "${o.mainLine}"`, p.mainLine, o.mainLine, quiet);
  await compareFacing(`${label}, in ${p.loc}`);
}

// ---------------------------------------------------------------- moving about
let graph: Graph = {};
/** Doors the real game keeps shut at present, as `location|locator`: the planner goes another way. */
let blocked = new Set<string>();
let islands = new Set<string>();
/** Every island's landing points, from the original (where the ship may go ashore from an island's sea). */
let landings: Landings | undefined;

async function bothSettled(): Promise<void> {
  await Promise.all([USE_PORT ? port.settled() : null, USE_ORIG ? orig.settled() : null]);
}

/** Where a game is, as a node of the route: a location, or `sea|island` while at sea. */
let seaNode = "";
const nodeOf = (s: { sea: boolean; map: boolean; loc: string }) => (s.map ? "map" : s.sea ? seaNode || `sea|${lc(s.loc)}` : s.loc);

async function whereBoth(): Promise<{ p: string; o: string }> {
  return { p: USE_PORT ? nodeOf(await port.state()) : "", o: USE_ORIG ? nodeOf(await orig.look()) : "" };
}

/** Walks both games to a location through its doors. */
async function goTo(target: string): Promise<boolean> {
  scenesThisWalk = 0;
  for (let hop = 0; hop < 40; hop++) {
    await gate();
    if (skipStep) return false;
    await bothSettled();
    await tryCheckpoint();
    const at = await whereBoth();
    if (await winFight()) continue;
    const portDone = !USE_PORT || lc(at.p) === lc(target);
    const origDone = !USE_ORIG || lc(at.o) === lc(target);
    if (portDone && origDone) return true;
    const ps = USE_PORT ? await port.state() : null;
    const os = USE_ORIG ? await orig.look() : null;
    // A scene on the way holds the player still or walks them about (the crew's table in Muelle's tavern, until Danielle has
    // spoken and gone upstairs): it is played out before the test walks on.
    if (currentStep?.settle && [ps, os].some((s) => s && !s.sea && !s.map && (s.dlg || (s.ptype && s.ptype !== "player")))) {
      await playOut(currentStep);
      continue;
    }
    if (ps?.dlg || os?.dlg) {
      // someone left a conversation open: close it by the way out
      if (ps?.dlg) await port.call("choose", ps.links!.length);
      if (os?.dlg) await orig.send("choose", String(os.links!.length));
      await wait(800);
      continue;
    }
    // The original is the authority on what is shut: note its closed doors here, and plan round them.
    for (const state of [USE_ORIG ? os : ps]) {
      for (const r of state && !state.sea ? state.reloads : []) if (r.endsWith("!closed")) blocked.add(`${lc(state!.loc)}|${lc(r.split(">")[0])}`);
    }
    // Doors the story opened or re-pointed while we are here (the Falaise tavern's room, once rented) are in the original's
    // live list but not in the door map read at the start: add them, so the way through them can be planned.
    const here = os && !os.sea && !os.map ? Object.keys(graph).find((k) => lc(k) === lc(os.loc)) : undefined;
    if (os && here) {
      for (const r of os.reloads) {
        const [name, rest] = r.split(">");
        const go = (rest ?? "").replace("!closed", "");
        if (!name || !go) continue;
        const known = graph[here].find((e) => lc(e.name) === lc(name));
        if (!known) graph[here].push({ name, go, emerge: "" });
        else if (lc(known.go) !== lc(go)) known.go = go;
      }
    }
    // A door buried under the ground is not one a player can walk into (the original's harness would use it anyway): plan
    // through its twin on the ground, in both games.
    if (USE_PORT && ps && !ps.sea && !ps.map && ps.loc) {
      for (const name of await port.unreachableDoors().catch(() => [] as string[])) blocked.add(`${lc(ps.loc)}|${lc(name)}`);
    }
    // At sea the original says where it may land now (a hostile fort keeps the ship off the town's port): plan round the rest.
    if (os?.sea && os.lands) {
      for (const l of os.lands) {
        if (l.why === "ok") continue;
        const key = landingKey(os.loc, l.go);
        if (!blocked.has(key)) log(`  the original may not land at ${l.go} from the sea of ${os.loc} now (${l.why})`);
        blocked.add(key);
      }
    }
    const plan = async (from: string) => route(graph, islands, from, target, blocked, landings, os?.fromSea);
    const pHop = USE_PORT && !portDone ? (await plan(at.p))?.[0] : undefined;
    const oHop = USE_ORIG && !origDone ? (await plan(at.o))?.[0] : undefined;
    if ((!pHop && USE_PORT && !portDone) || (!oHop && USE_ORIG && !origDone)) {
      await pause(`no way from port:${at.p} / original:${at.o} to ${target}`);
      return false;
    }
    await gate(); // a pause that came while the route was worked out holds the move back
    await syncClock();
    log(`hop: port ${pHop ? describe(pHop) : "-"} | original ${oHop ? describe(oHop) : "-"}`);
    if (pHop && oHop && lc(describe(pHop)) === lc(describe(oHop))) await syncSeed(describe(pHop));
    // A teleport to a door skips the walk to it, and what that walk sets off (the French guards at the Oxbay gate step up
    // when the player passes them: a locator trigger, Story_FraSoldiers_attack_in_jungles_2). So both first stand at
    // the door; if a scene takes the player over in either game it is played through, and the way planned again.
    // An auto-reload door (the jungles') reloads as soon as the original's player stands on it: then the teleport was the
    // move, and nothing more is sent to the original (another teleport would land on the next place's door of that name).
    let origGone = false;
    if ((pHop?.kind === "door" || oHop?.kind === "door") && scenesThisWalk < 4) {
      await Promise.all([
        pHop?.kind === "door" ? port.call("tp", "reload", pHop.locator) : null,
        oHop?.kind === "door" ? orig.send("tp", "reload", oHop.locator) : null,
      ]);
      if (oHop?.kind === "door") origGone = await origLeft(at.o);
      if (!origGone && pHop?.kind === "door") await compareFacing(`standing on ${pHop.locator} in ${at.p}`);
      if (!origGone && (await sceneAtDoor())) {
        scenesThisWalk++;
        continue;
      }
    }
    const results = await Promise.all([
      pHop ? doHopPort(pHop, at.p) : "-",
      oHop && !origGone ? doHopOrig(oHop, at.o) : "-",
    ]);
    if (results.includes("retry")) {
      // a game was not where its state said: look again and plan from where it is
      await wait(2000);
      continue;
    }
    if (results[0] !== "ok" && results[0] !== "-") await differ("door", `port could not use ${describe(pHop!)}: ${results[0]}`, results[0], results[1]);
    if (results[1] !== "ok" && results[1] !== "-") await differ("door", `original could not use ${describe(oHop!)}: ${results[1]}`, results[0], results[1]);
    // The sea is a place of its own now, so the story that waits for it (leaving Oxbay) runs by itself.
    const hopTo = (pHop ?? oHop)!;
    seaNode = (hopTo.kind === "door" || hopTo.kind === "mapto") && hopTo.to.startsWith("sea|") ? hopTo.to : "";
    // A game that was just woken can be slow to begin the load: wait for the location to change, not for a quiet moment.
    const left = Date.now() + 120000;
    while (Date.now() < left) {
      await wait(500);
      const now = await whereBoth();
      const portMoved = !pHop || lc(now.p) !== lc(at.p);
      const origMoved = !oHop || lc(now.o) !== lc(at.o);
      if (portMoved && origMoved) break;
    }
    // The sea and the map flag themselves active before they are ready; taking them down in that moment stalls the engine.
    if ((await whereBoth()).o.startsWith("sea|") || (await whereBoth()).o === "map" || seaNode) await wait(4000);
    await wait(300);
    await bothSettled();
    await syncClock(); // a trip over the sea moves the two clocks differently; doors that close at night depend on it
    await compareWorld(`after ${pHop ? describe(pHop) : describe(oHop!)}`);
    // A place can start a scene the moment the player arrives (Faust Gasquet walks up at Falaise de Fleur's port):
    // take part in it before walking on, or the next teleport would leave it behind.
    const [ap, ao] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    const ashore = !(ap?.sea || ap?.map || ao?.sea || ao?.map);
    if (ashore && scenesThisWalk < 4 && (await sceneAtDoor())) scenesThisWalk++;
  }
  await pause(`gave up walking to ${target}`);
  return false;
}

let scenesThisWalk = 0;

/**
 * Someone is fighting the player in the original (their target is the player: the Oxbay gate guards after "I don't
 * think so!"). The fight is not played, as walking is not: it is won, by killing those people in both games with the
 * scripts' own LAi_KillCharacter, so whatever waits for their death goes on. True when there was a fight.
 */
async function winFight(): Promise<boolean> {
  if (!USE_ORIG || currentStep?.noFight) return false;
  const o = await orig.look();
  if (!o.fight.length) return false;
  const spare = (currentStep?.spare ?? []).map(lc);
  if (o.fight.some((f) => spare.includes(lc(f.split("@")[0])))) return false; // the original's harness ends every fight at once
  log(`  ${o.fight.join(", ")} fight the player: the fight is won (they fall in both games)`);
  const killed = await orig.send("killfighters");
  const all = killed === "none" || killed === "noloc" ? [] : killed.split(";").filter(Boolean);
  // The location's random extras (fantoms) are rolled by each game on its own: the port ends its fight with its own.
  const ids = all.filter((id) => !/^location fantom character <\d+>$/i.test(id));
  if (USE_PORT && ids.length) {
    const r = await port.call<string>("kill", ids);
    if (r.split(";").length !== ids.length) await differ("fight", `the port could not kill all of ${ids.join(", ")}: ${r}`);
  }
  if (USE_PORT && ids.length < all.length) log(`    the port's nameless fighters: ${await port.call<string>("killfantoms")}`);
  await wait(1500);
  return true;
}

/**
 * Right after the player was put at a door: does a scene take them over (a conversation opens, or the scripts make the
 * player an actor to walk them somewhere)? If so it is waited for and played through. True when there was one.
 */
async function sceneAtDoor(): Promise<boolean> {
  const taken = (s: { dlg: boolean; ptype?: string } | null) => !!s && (s.dlg || s.ptype === "actor");
  let seen = false;
  for (const end = Date.now() + 1200; Date.now() < end && !seen; ) {
    await wait(300);
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    seen = taken(p) || taken(o);
  }
  if (!seen) return false;
  log("  a scene took the player at the door: taking part in it");
  // the people of the scene may walk up first: wait for the conversation to open
  for (const end = Date.now() + 15000; Date.now() < end; ) {
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    if (p?.dlg || o?.dlg) break;
    if (!taken(p) && !taken(o)) return true; // over without a word: plan again from here
    await wait(400);
  }
  await compareSpot("a scene opens");
  // the step's answer preferences hold for a scene on the way in too (Berangere's room: pay him, do not threaten him)
  await playDialog(currentStep ?? {}, "scene");
  await wait(1000);
  return true;
}

const describe = (h: { kind: string; locator?: string; to?: string; port?: string; island?: string }) =>
  h.kind === "door" ? `door ${h.locator} -> ${h.to}` : h.kind === "seamap" ? "open the map" : h.kind === "mapto" ? `sail on the map to ${h.island}` : `land at ${h.port}`;

async function doHopPort(h: NonNullable<ReturnType<typeof route>>[number], from = ""): Promise<string> {
  if (h.kind === "door") {
    // An auto-reload door: standing on it was enough, and the port is already on its way (or in the next place).
    if (from) {
      await wait(400);
      const s = await port.state();
      if (lc(nodeOf(s)) !== lc(from) || s.busy) return "ok";
    }
    return port.call("door", h.locator);
  }
  if (h.kind === "seamap") return port.call("seamap");
  if (h.kind === "mapto") return port.call("mapto", h.island);
  return port.call("sail", h.port, h.emerge);
}

/**
 * On the map the original's ship is moved to the island (only the ship on the map: OriginalGame.mapShipTo), and once the
 * map shows it over the island it goes ashore there the way the map's icon does: into that island's sea.
 */
async function mapToOrig(island: string): Promise<string> {
  const s = await orig.look();
  if (!s.map) return "retry"; // not on the map (yet, or any more): plan again
  const moved = await orig.mapShipTo(island);
  if (moved !== "ok") return `mapmove:${moved}`;
  const key = orig.mapKey(island);
  const end = Date.now() + 20000;
  let over = "";
  while (Date.now() < end) {
    await wait(500);
    if ((await orig.send("paycrew")) === "ok") {
      log("    the original's crew asked for its monthly wages: paid");
      await wait(1500);
      await orig.mapShipTo(island); // the map stood still behind the question and saw neither the leaving nor the arriving
    }
    over = (await orig.look()).isle ?? "";
    if (lc(over) !== key) continue;
    const entered = await orig.send("mapenter", key);
    if (entered !== "locked") return entered; // locked: the wages are about to be asked for
  }
  return `mapmove: the map has the ship over '${over}', not ${island}`;
}

/** After a teleport onto a door: has the original begun loading the next place by itself (an auto-reload door)? */
async function origLeft(from: string): Promise<boolean> {
  await wait(400);
  const o = await orig.look();
  return lc(o.loc) !== lc(from) || o.loadAge < 20;
}

async function doHopOrig(h: NonNullable<ReturnType<typeof route>>[number], from = ""): Promise<string> {
  if (h.kind === "seamap") return orig.send("seamap");
  if (h.kind === "mapto") return mapToOrig(h.island);
  if (h.kind === "door") {
    const here = orig.last?.sea || orig.last?.map ? "" : from;
    const r = await orig.send("tp", "reload", h.locator, here);
    if (r === "gone") return "ok"; // the first teleport onto the door was the move
    if (r !== "ok") return `tp:${r}`;
    if (from && (await origLeft(from))) return "ok"; // an auto-reload door: standing on it was enough
    return orig.send("door", h.locator, here);
  }
  // ashore from the sea at a landing point, the way "Moor" does it, only where the game would offer it
  return orig.send("land", h.port);
}

// ---------------------------------------------------------------- conversations
/** Which side of a person to stand on: the one with the most room, so they are the nearest and the right one is spoken to. */
/** How far ahead someone may get while the player follows them before the player is put by their side again. */
const FOLLOW_GAP = 6;
/** Whether the person is in the place and more than FOLLOW_GAP metres from the player. */
function farFrom(s: { people: string[]; pos: [number, number, number] | null }, id: string): boolean {
  const them = s.people.find((p) => lc(p.split("@")[0]) === lc(id));
  if (!them || !s.pos) return false;
  const [x, z] = them.split("@")[1].split(",").map(Number);
  return Math.hypot(x - s.pos[0], z - s.pos[2]) > FOLLOW_GAP;
}

function standOffset(people: string[], id: string): [number, number] {
  const at = people.map((p) => {
    const [name, c] = p.split("@");
    const [x, z] = c.split(",").map(Number);
    return { name: lc(name), x, z };
  });
  const me = at.find((p) => p.name === lc(id));
  if (!me) return [1, 0];
  const others = at.filter((p) => p !== me);
  let best: [number, number] = [1, 0];
  let room = -1;
  for (let k = 0; k < 8; k++) {
    const dx = Math.cos((k * Math.PI) / 4);
    const dz = Math.sin((k * Math.PI) / 4);
    const free = Math.min(99, ...others.map((o) => Math.hypot(o.x - (me.x + dx), o.z - (me.z + dz))));
    if (free > room + 0.01) {
      room = free;
      best = [dx, dz];
    }
  }
  return best;
}

async function converse(step: Step): Promise<void> {
  const npc = step.npc!;
  const [ps, os] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
  const inPort = ps ? idsOf(ps.people).has(lc(npc)) : null;
  const inOrig = os ? idsOf(os.people).has(lc(npc)) : null;
  if (inPort === false && inOrig === false) {
    // Not a problem: the person left the place on their own errand (Amiel Berangere walks off to "none" once the talk is over).
    log(`  ${npc} is in neither game at ${ps?.loc ?? os?.loc}: they have left, so there is no talk to have here`);
    return;
  }
  if (inPort === false || inOrig === false) {
    await differ("npc", `${npc} is ${inPort ? "" : "not "}in the port and ${inOrig ? "" : "not "}in the original at ${ps?.loc ?? os?.loc}`);
    if (!inPort || !inOrig) return;
  }
  // Some places start a conversation by themselves when the player comes in (a scripted scene). It is played through, and
  // then the step's own conversation is still had: a scene on the way in is not the talk the step is about (the Redmond
  // residence greets you with Silehard excusing himself from a guest; the report about Oxbay is a talk of its own).
  await wait(2500);
  let [a0, b0] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
  // A scene that has begun in one game may be a moment behind in the other (the person walks up at their own pace):
  // wait for it there too before taking part, or the same talk is reported as different.
  for (const end = Date.now() + 10000; USE_PORT && USE_ORIG && (a0?.dlg ?? false) !== (b0?.dlg ?? false) && Date.now() < end; ) {
    await wait(400);
    [a0, b0] = await Promise.all([port.state(), orig.look()]);
  }
  const scene = (a0?.dlg ?? false) || (b0?.dlg ?? false);
  if (scene) {
    log(`  a scene began by itself (${a0?.dlg ? "port" : ""}${a0?.dlg && b0?.dlg ? " and " : ""}${b0?.dlg ? "original" : ""}): taking part in it`);
    await playDialog(step, "scene");
    if (skipStep) return;
    // the scene may move people about or start another line at once: let it settle, then talk if no one is talking
    await wait(2500);
    const [a1, b1] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    if ((a1?.dlg ?? false) || (b1?.dlg ?? false)) {
      await playDialog(step, "scene");
      return;
    }
    // The story is where the step should bring it (Danielle came up and said it all herself): nobody has more to say.
    if (step.expect && [a1, b1].every((s) => !s || lc(String(s.mainLine)) === lc(step.expect!))) {
      log(`  the scene is over and the story is at "${step.expect}": the scene was the step's talk`);
      return;
    }
    // The scene may take the person away (Wilfred is sent off and the player is taken to the tavern): its talk was the step's talk.
    const stillP = a1 ? idsOf(a1.people).has(lc(npc)) : false;
    const stillO = b1 ? idsOf(b1.people).has(lc(npc)) : false;
    if (!stillP && !stillO) {
      log(`  the scene is over and ${npc} has left in both games: the scene was the step's talk`);
      return;
    }
    log(`  the scene is over: now the step's own talk with ${npc}`);
    if (step.comesToYou) return void (await waitForTalk(step, npc));
    await talkAndPlay(step, a1, b1);
    return;
  }
  if (step.comesToYou) return void (await waitForTalk(step, npc));
  await talkAndPlay(step, ps, os);
}

/**
 * The person leads on after the talk (Massoni walks the player out of town, stopping to talk, while the scene keeps
 * the place's doors shut). Each talk that opens is played; between them the player is kept next to the person in each
 * game (a teleport within the place, standing in for walking after them). Done when the scene lets the doors open.
 */
async function follow(step: Step): Promise<void> {
  const npc = step.npc!;
  const shut = (s: { sea: boolean; reloads: string[] } | null) => !!s && !s.sea && s.reloads.some((r) => r.endsWith("!closed"));
  log(`  following ${npc} while the scene goes on`);
  for (const end = Date.now() + 180000; Date.now() < end; ) {
    await gate();
    if (skipStep) return;
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    if (p?.dlg || o?.dlg) {
      // the same talk may open a moment later in the other game
      if ((p?.dlg ?? false) !== (o?.dlg ?? false)) await sameTalk();
      await playDialog(step, npc);
      await wait(800);
      continue;
    }
    if (await winFight()) continue;
    if (!shut(p) && !shut(o)) {
      log(`  the scene with ${npc} is over: the way is open`);
      return;
    }
    // Catch up only when they are well ahead, as a player following them would: kept at their side the player stands
    // where they are going, and the original's busy test (Location_CharacterBusyPos) holds them off it for the whole
    // errand (Massoni at citizen018 waited out the goto's 50 s timeout while the port's Massoni went on).
    await Promise.all([
      p && farFrom(p, npc) ? port.call("tpnpc", npc, ...standOffset(p.people, npc)) : null,
      o && farFrom(o, npc) ? orig.send("tpnpc", npc, ...standOffset(o.people, npc).map((v) => v.toFixed(2))) : null,
    ]);
    await wait(1500);
  }
  await pause(`still held following ${npc}: the scene did not let the player go`);
}

/** A talk is open in one game only: the other gets a few seconds to come to it. */
async function sameTalk(): Promise<void> {
  if (!USE_PORT || !USE_ORIG) return;
  let ended = false;
  for (let until = Date.now() + 8000; Date.now() < until; ) {
    await wait(400);
    const [p, o] = await Promise.all([port.state(), orig.look()]);
    if (p.dlg === o.dlg) return;
    // The original's fight is won and its scene has begun while the port's still goes on (each game rolls its own blows):
    // it is won there too, and the scene gets the time to come to the same talk.
    if (o.dlg && !ended) {
      const fell = await port.call<string>("killfantoms");
      if (fell === "none") continue;
      log(`  the original's fight is over and its scene has begun: the port's ends too (${fell})`);
      ended = true;
      until = Date.now() + 25000;
    }
  }
}

/**
 * A scene that goes on by itself (the landing at Gray Rock Bay: a talk, a fight with the French patrol, a talk, and the
 * story's own reload to the tavern): every talk that opens is played in both games, every fight won, until nothing has
 * happened for QUIET_MS. The player is not moved: what the scene does to them is what the player would see.
 */
const QUIET_MS = 10000;
async function playOut(step: Step): Promise<void> {
  log(`  playing out what the story does by itself`);
  let quietSince = Date.now();
  let lastCrowd = "";
  let lastPositions = 0;
  const synced = new Set<string>();
  // Who has stood in both games at once: only they can have fallen in one and not the other. Someone who walked into one place a
  // moment before the other (Silehard coming to the jail) is not a casualty.
  const bothSeen = new Set<string>();
  for (const end = Date.now() + 300000; Date.now() < end; ) {
    await gate();
    if (skipStep) return;
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    if (p?.dlg || o?.dlg) {
      if ((p?.dlg ?? false) !== (o?.dlg ?? false)) await sameTalk();
      await playDialog(step, "scene");
      quietSince = Date.now();
      continue;
    }
    if (step.killAtOnce) {
      const ids = (o?.people ?? p?.people ?? []).map((x) => x.split("@")[0]).filter((id) => step.killAtOnce!.test(id));
      if (ids.length) {
        log(`  ${ids.join(", ")}: killed at once in both games`);
        if (USE_ORIG) for (const id of ids) await orig.send("sink", id);
        if (USE_PORT) await port.call<string>("kill", ids);
        quietSince = Date.now();
        await wait(500);
        continue;
      }
    }
    if (!step.natural && !step.noFight && (await winFight())) {
      quietSince = Date.now();
      continue;
    }
    // Where the fighters are in each game (x,z,height in metres), every two seconds, for reading a fight side by side.
    if (Date.now() - lastPositions >= 2000 && (p || o)) {
      lastPositions = Date.now();
      const fighters = (people: string[] | undefined) =>
        (people ?? []).filter((x) => /^(counterspy|fra_|eng_land|wilfred|green_)/i.test(x.split("@")[0])).map((x) => x.replace("@", " ")).join("; ");
      const where = (pos: number[] | null | undefined) => (pos ? pos.map((v) => Math.round(v)).join(",") : "-");
      log(`  at: player port ${where(p?.pos)} original ${where(o?.pos)} | port [${fighters(p?.people)}]  original [${fighters(o?.people)}]`);
    }
    if (p && o) {
      const inOrig = idsOf(o.people);
      for (const id of idsOf(p.people)) if (inOrig.has(id)) bothSeen.add(id);
    }
    // soldiers fighting each other (the English landing party and the French patrol) change who is there as they fall
    const crowd = `${p ? [...idsOf(p.people)].sort().join(",") : ""}|${o ? [...idsOf(o.people)].sort().join(",") : ""}`;
    if (crowd !== lastCrowd) {
      lastCrowd = crowd;
      quietSince = Date.now();
      await watchFight(p, o);
    }
    if (step.awaitGone?.some((id) => [p, o].some((s) => s && idsOf(s.people).has(lc(id))))) quietSince = Date.now();
    // a load, or the player led by the scene (an actor), is the scene still going
    if (p?.busy || (p?.ptype && p.ptype !== "player") || (o?.ptype && o.ptype !== "player")) quietSince = Date.now();
    // Soldiers fighting each other come out differently in the two games (who strikes whom is each game's own). Once the
    // crowd has settled, whoever the port still has that the original has lost is taken as fallen there too, so the story
    // goes on from the same place (the patrol dead is what ends the landing: Story_kill_french_patrol).
    if (p && o && Date.now() - quietSince >= 4000 && !synced.has(crowd)) {
      synced.add(crowd);
      const there = idsOf(o.people);
      const missing = p.people.map((x) => x.split("@")[0]).filter((id) => !there.has(lc(id)) && bothSeen.has(lc(id)) && !/^enc_char\d+$/i.test(id));
      // Only those the original says are dead: someone who walked off there is a difference to report, not to kill for.
      const extra: string[] = [];
      for (const id of missing) if ((await orig.send("isdead", id)) !== "alive") extra.push(id);
      if (extra.length) {
        log(`  the fight ended differently: ${extra.join(", ")} still stand in the port but have fallen in the original: they fall in the port too`);
        await port.call<string>("kill", extra);
        quietSince = Date.now();
      }
      // The other way round (fighters the original still has and the port has lost): the fight is won in the original.
      const here = idsOf(p.people);
      const left = o.people.map((x) => x.split("@")[0]).filter((id) => !here.has(lc(id)) && !/^(enc_char\d+|location fantom)/i.test(id));
      if (step.natural && left.length) {
        log(`  the fight ended differently: ${left.join(", ")} still stand in the original but have fallen in the port: the fight is won there`);
        await winFight();
        quietSince = Date.now();
      }
    }
    // A fight left to the games is not over while its enemies are in either place: standing still for a while is no end.
    if (step.natural && [p, o].some((st) => st?.people.some((x) => /^(fra_arrester|fra_patrol|fra_occupant)/i.test(x)))) quietSince = Date.now();
    // Still short of where the story should come to: someone may be walking somewhere first (the guard in the mine).
    const short = (!!step.until && [p, o].some((st) => st && lc(nodeOf(st)) !== step.until)) || !!step.expect && [p, o].some((st) => st && lc(String(st.mainLine)) !== lc(step.expect!));
    if (Date.now() - quietSince >= (short ? 60000 : QUIET_MS)) return;
    await wait(500);
  }
  await pause("the scene did not settle in 5 minutes");
}

/**
 * Puts the player in both games a few metres from the same enemy, so the fight can be watched from both windows (the
 * scene's own camera follows the player). Done only when the player is free to be moved, and only as a view: both
 * players are invulnerable. Not close, and never by one of the player's own side: in the original a character is
 * blocked by the player's model, so a player standing in the way changes how the fight goes.
 */
let lastWatch = 0;
/** The step the player has been moved for: once a step, so the player is not in the way of a fight that goes on. */
let watchedStep = "";
async function watchFight(p: { people: string[]; ptype?: string } | null, o: { people: string[]; ptype?: string } | null): Promise<void> {
  if (!p || !o || flag("no-watch") || Date.now() - lastWatch < 5000 || watchedStep === currentStep?.id) return;
  if ((p.ptype && p.ptype !== "player") || (o.ptype && o.ptype !== "player")) return;
  const there = idsOf(o.people);
  const fighters = p.people.map((x) => x.split("@")[0]).filter((id) => /^(fra_patrol|fra_arrester|fra_occupant)/i.test(id) && there.has(lc(id)));
  if (!fighters.length) return;
  lastWatch = Date.now();
  watchedStep = currentStep?.id ?? "";
  const id = fighters[0];
  await Promise.all([port.call("tpnpc", id, 5, 0), orig.send("tpnpc", id, "5.00", "0.00")]);
}

/** A talk refused because the person is an actor busy with a quest's order (LAi_type_actor_CanDialog). */
const onErrand = (r: string) => /^nodialog:type=actor/.test(r);

/**
 * The person is walking a quest's errand: stand where the player is and wait for the talk the errand ends in, in both
 * games. One that opens in one game only is a difference if the other does not follow within WAIT_OTHER_MS.
 */
const WAIT_ERRAND_MS = 90000;
const WAIT_OTHER_MS = 20000;
async function waitForTalk(step: Step, npc: string): Promise<void> {
  let first = 0;
  for (const end = Date.now() + WAIT_ERRAND_MS; Date.now() < end; ) {
    await gate();
    if (skipStep) return;
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    const pd = p?.dlg ?? !USE_PORT;
    const od = o?.dlg ?? !USE_ORIG;
    // The errand ends with the person leaving (Ewan Glover walks to his ship and sails): gone from both, no talk to wait for.
    if (p && o && !idsOf(p.people).has(lc(npc)) && !idsOf(o.people).has(lc(npc)) && !pd && !od) {
      log(`  ${npc} has left ${p.loc} in both games: the errand ended without a talk`);
      return;
    }
    if (pd && od) {
      if (first) log(`  ${npc}'s talk opened in both games, ${((Date.now() - first) / 1000).toFixed(1)} s apart`);
      await playDialog(step, npc);
      return;
    }
    if (pd || od) {
      first ||= Date.now();
      if (Date.now() - first > WAIT_OTHER_MS) {
        await differ("talk", `${npc} came to talk in the ${pd ? "port" : "original"} only (waited ${WAIT_OTHER_MS / 1000} s for the other)`);
        await playDialog(step, npc);
        return;
      }
    }
    await wait(400);
  }
  await differ("talk", `${npc} never came to talk (waited ${WAIT_ERRAND_MS / 1000} s)`);
}

/** Goes up to the step's person in each game, starts the conversation and plays it through. */
async function talkAndPlay(
  step: Step,
  ps: Awaited<ReturnType<typeof port.state>> | null,
  os: Awaited<ReturnType<typeof orig.look>> | null,
): Promise<void> {
  const npc = step.npc!;
  await gate();
  // A person may not take a talk at this very moment (DialogMain: LAi_Character_CanDialog, a dialog still closing):
  // as a player would press again, try a few times before calling it a difference.
  const tries = async (once: () => Promise<string>): Promise<string> => {
    let r = "";
    // up to ~15 s: a keeper walking behind the counter, or still frightened by a fight's alarm, talks once it stops
    for (let i = 0; i < 12; i++) {
      r = await once();
      // an actor on a scripted errand talks to nobody until it is done: the player waits instead of teleporting
      // after them (and into the spot they are going to)
      if (r === "ok" || r.startsWith("tpnpc:") || r === "nonpc" || onErrand(r)) return r;
      await wait(800);
    }
    return r;
  };
  const [rp, ro] = await Promise.all([
    USE_PORT ? tries(() => port.call<string>("talk", npc, ...standOffset(ps!.people, npc))) : "-",
    USE_ORIG
      ? tries(async () => {
          const [dx, dz] = standOffset(os!.people, npc);
          const t = await orig.send("tpnpc", npc, dx.toFixed(2), dz.toFixed(2));
          if (t !== "ok") return `tpnpc:${t}`;
          await wait(500);
          return orig.send("talk", npc);
        })
      : "-",
  ]);
  if (onErrand(rp) || onErrand(ro)) {
    // Not a difference while they are on their way: what matters is that the talk they come to start opens in both.
    log(`  ${npc} is on a scripted walk (port: ${rp}, original: ${ro}): the player waits for them`);
    await waitForTalk(step, npc);
    return;
  }
  if (rp !== "ok" && rp !== "-") await differ("talk", `port: ${npc} does not talk (${rp})`);
  if (ro !== "ok" && ro !== "-") await differ("talk", `original: ${npc} does not talk (${ro})`);
  if (rp !== "ok" && ro !== "ok") return;
  await compareFacing(`talking to ${npc}`);
  await playDialog(step, npc);
}

/**
 * A line as compared between the games. RandSwear() (Dialog_func.c) puts one of these, picked at random, in front of
 * some lines; each game rolls its own, so it is no difference.
 */
const SWEARS = ["Anchor in my stern!", "Damn!", "O God!", "Devil!", "Sink my ship!", "Blow my belly!", "Thousand sharks!", "Arrgh!!!"].map(norm);
function lineKey(text: string | undefined): string {
  let t = norm(text);
  for (const s of SWEARS) t = t.split(s).join("");
  return t;
}

/** Answers the open conversation in both games until it ends, comparing every line and every answer offered. */
async function playDialog(step: { picks?: RegExp[] }, who: string): Promise<void> {
  const npc = who;
  const visits = new Map<string, number>();
  for (let turn = 0; turn < 80; turn++) {
    await gate();
    if (skipStep) return;
    await wait(700);
    let [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    // A conversation that opens or ends with a place's load (the tavern scene after a reload) comes when that game has
    // finished loading: the other may be seconds behind. Give them time to meet before calling it a difference.
    if (p && o && p.dlg !== o.dlg) {
      for (let end = Date.now() + 30000; Date.now() < end && p!.dlg !== o!.dlg; ) {
        await wait(400);
        [p, o] = await Promise.all([port.state(), orig.look()]);
        if (p.busy || (o.loadAge ?? 1e9) < 45) end = Math.max(end, Date.now() + 8000); // a load is still going on
      }
    }
    if (p && o && p.dlg !== o.dlg) {
      await differ("dialog-end", `turn ${turn}: the conversation ${p.dlg ? "goes on in the port but has ended in the original" : "has ended in the port but goes on in the original"}`, p.text, o.text);
    }
    const open = (p?.dlg ?? false) || (o?.dlg ?? false);
    if (!open) break;
    // One game may be a line ahead of the other when they are read (the next line of a scene comes in the port a moment
    // before the original's): read again a few times before calling a different line or answers a difference.
    for (let again = 0; again < 8 && p?.dlg && o?.dlg && (lineKey(p.text) !== lineKey(o.text) || (p.links ?? []).map(norm).join("|") !== (o.links ?? []).map(norm).join("|")); again++) {
      await wait(400);
      [p, o] = await Promise.all([port.state(), orig.look()]);
    }
    if (turn === 0 && p?.dlg && o?.dlg && talks.port.start && talks.original.start) {
      const { line, wrong } = compareTalks(talks.port.start, talks.original.start);
      log(`  talk begins: ${o.speaker}: ${line}`);
      // Noted without a stop: the two are talking now, and the rest of the step can still be compared.
      if (wrong) await differ("talk-start", `${o.speaker} talks ${wrong}: ${line}`, talks.port.start, talks.original.start, true);
    }
    if (p?.dlg && o?.dlg) {
      if (lineKey(p.text) !== lineKey(o.text)) {
        // A greeting is one of several, picked by RandPhrase in each game: logged, but the run goes on without a stop
        // (a stop here lets the two games' answers drift apart on a talk that matters, as Silehard's report did).
        await differ("dialog-text", `turn ${turn}, ${npc}: the line differs`, p.text, o.text, norm(o.node) === "firsttime");
      }
      const pl = (p.links ?? []).map(norm);
      const ol = (o.links ?? []).map(norm);
      if (pl.join("|") !== ol.join("|")) {
        // The first answer to a rolled greeting is the reply to it (Greenford soldier_dialog.c); the rest must agree.
        const reply = norm(o.node) === "firsttime" && lineKey(p.text) !== lineKey(o.text)
          && pl.length === ol.length && pl.slice(1).join("|") === ol.slice(1).join("|");
        await differ("dialog-answers", `turn ${turn}, ${npc} (node ${o.node}): the answers differ`, p.links, o.links, reply);
      }
    }
    const links = (o?.dlg ? o.links : p?.links) ?? [];
    const key = norm((o?.text ?? p?.text ?? "").slice(0, 80));
    const n = (visits.get(key) ?? 0) + 1;
    visits.set(key, n);
    const pick = pickAnswer(links, step.picks, n - 1);
    log(`  ${npc}: "${(p?.text ?? o?.text ?? "").slice(0, 70)}" -> answer ${pick}: ${links[pick - 1]?.slice(0, 50) ?? "?"}`);
    await gate();
    const results = await Promise.all([
      p?.dlg ? port.call("choose", Math.min(pick, p.links?.length ?? 1)) : "-",
      o?.dlg ? orig.send("choose", String(Math.min(pick, o.links?.length ?? 1))) : "-",
    ]);
    // The talk closed by itself just before the answer came: some last lines are on a timer of their own (Explanation_4
    // in Found_Blaze_1_dialog.c leaves for the tavern after a second). Whatever comes next is compared as always.
    if (results.some((r) => r === "nodialogopen")) {
      log(`  the talk closed by itself before the answer: port ${results[0]}, original ${results[1]}`);
      await wait(1000);
      continue;
    }
    if (results.some((r) => r !== "ok" && r !== "-")) await differ("choose", `answer ${pick} failed: port ${results[0]}, original ${results[1]}`);
  }
}

// ---------------------------------------------------------------- the run
/**
 * Both games load every place with the same clock and weather: noon, a clear sky. Each game moves its clock and weather
 * on its own (the sea trip moves them a lot), and what stands in a place depends on them: patrols are there only from
 * 22:00 to 06:00, doors close at night, the light is of the hour. Set before every move, so the next load starts alike.
 */
const TEST_HOUR = 12;
const TEST_WEATHER = "Blue Sky";
async function syncClock(): Promise<void> {
  const hour = currentStep?.hour ?? TEST_HOUR;
  await Promise.all([
    USE_PORT ? port.call("settime", hour).then(() => port.call("weather", TEST_WEATHER)) : null,
    USE_ORIG ? orig.send("settime", String(hour)).then(() => orig.send("weather", TEST_WEATHER)) : null,
  ]);
}

/** Each place's locators by "group/name" (lower case), from the original's files. */
const spotsOf = new Map<string, Map<string, [number, number, number]>>();
function locatorsOf(place: string): Map<string, [number, number, number]> | undefined {
  if (!spotsOf.size) {
    const dir = path.join(ROOT, "test-install", "PROGRAM", "Locations", "init");
    for (const def of parseLocations(readdirSync(dir).map((name) => ({ name, source: readFileSync(path.join(dir, name), "latin1") }))).values()) {
      const file = path.join(ROOT, "test-install", "RESOURCE", "MODELS", def.modelsPath, `${def.locators}.gm`);
      if (!def.locators || !existsSync(file)) continue;
      const raw = readFileSync(file);
      const labels = parseGm(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer).labels;
      spotsOf.set(lc(def.id), new Map(labels.map((l) => [lc(`${l.groupName}/${l.name}`), [l.matrix[12], l.matrix[13], l.matrix[14]]])));
    }
  }
  return spotsOf.get(lc(place));
}

/** The scripts list doors that the place has no spot for (the labyrinth's reload9_back): nobody can walk into those. */
function dropDoorsWithoutSpot(): void {
  const dropped: string[] = [];
  for (const [place, doors] of Object.entries(graph)) {
    const spots = locatorsOf(place);
    if (!spots) continue;
    graph[place] = doors.filter((d) => spots.has(lc(`reload/${d.name}`)) || (dropped.push(`${place}:${d.name}`), false));
  }
  log(`${dropped.length} doors in the scripts have no spot in their place and are not used`);
}

/** Stands on a spot in both games; for a portal (`a>b`) until both have come out at b. */
async function standOn(place: string, spot: string): Promise<void> {
  const [from, to] = spot.split(">");
  const [group, locator] = from.split("/");
  // A portal takes whoever steps onto it, and only once it works again, 2 s after the last trip (recharge_portals).
  if (to) await wait(4000);
  log(`  standing on ${from}${to ? `, a portal to ${to}` : ""}`);
  const [rp, ro] = await Promise.all([USE_PORT ? port.call<string>("tp", group, locator) : "-", USE_ORIG ? orig.send("tp", group, locator, place) : "-"]);
  if ((rp !== "ok" && rp !== "-") || (ro !== "ok" && ro !== "-")) await differ("spot", `standing on ${from}: port ${rp}, original ${ro}`);
  if (!to) return;
  const goal = locatorsOf(place)?.get(lc(to));
  if (!goal) throw new Error(`${place} has no ${to}`);
  const there = (pos: number[] | null | undefined) => !!pos && Math.hypot(pos[0] - goal[0], pos[2] - goal[2]) < 3;
  let out = [!USE_PORT, !USE_ORIG];
  for (const end = Date.now() + 20000; Date.now() < end && out.includes(false); ) {
    await wait(150);
    const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
    out = [out[0] || there(p?.pos), out[1] || there(o?.pos)];
  }
  if (out.includes(false)) await differ("portal", `through ${from} to ${to}: port ${out[0] ? "came out" : "did not"}, original ${out[1] ? "came out" : "did not"}`);
}

/** The artefact at sea: used in both, and the ship it weakens has as much hull left in both. */
async function useSeaItem({ item, ship }: { item: string; ship: string }): Promise<void> {
  const hulls = () => Promise.all([USE_PORT ? port.call<string>("hull", ship) : "-", USE_ORIG ? orig.send("hull", ship) : "-"]);
  const before = await hulls();
  log(`  using the ${item}: ${ship}'s hull before is ${before.join(" in the port, ")} in the original`);
  const [rp, ro] = await Promise.all([USE_PORT ? port.call<string>("seaitem", item) : "-", USE_ORIG ? orig.send("quest", `onUse${item[0].toUpperCase()}${item.slice(1)}`) : "-"]);
  if ((rp !== "ok" && rp !== "-") || (ro !== "ok" && ro !== "-")) await differ("item", `using the ${item}: port ${rp}, original ${ro}`);
  await wait(6000); // its film, and what comes after
  const after = await hulls();
  log(`  ${ship}'s hull after is ${after.join(" in the port, ")} in the original`);
  const [p, o] = after.map(Number);
  if (USE_PORT && USE_ORIG && !(Math.abs(p - o) <= 0.1 * o)) await differ("hull", `${ship}'s hull after the ${item}: port ${after[0]}, original ${after[1]}`);
}

/** Up to the main menu. The original's own script handlers are gone by then (GameOver clears them), so its log is read. */
async function theEnd(): Promise<void> {
  const logFile = path.join(ROOT, "test-install", "compile.log");
  const from = readFileSync(logFile, "latin1").length;
  const reached = { port: !USE_PORT, original: !USE_ORIG };
  for (const end = Date.now() + 90000; Date.now() < end && !(reached.port && reached.original); ) {
    await wait(1000);
    if (!reached.port) reached.port = await port.call<boolean>("ended").catch(() => false);
    if (!reached.original) reached.original = /end_game/i.test(readFileSync(logFile, "latin1").slice(Math.max(0, from - 20000)));
  }
  if (!reached.port || !reached.original) await differ("ending", `the main menu after the credits: port ${reached.port ? "reached" : "not reached"}, original ${reached.original ? "reached" : "not reached"}`);
  else log(`  THE END: both games have shown the ending and the credits and are at the main menu`);
}

async function runStep(step: Step, index: number, arrivedStart = false): Promise<void> {
  blocked = new Set(); // what was shut may be open by now
  currentStep = step;
  await syncClock();
  stepIndex = index;
  skipStep = false;
  log(`=== Step ${index + 1}/${STEPS.length}: ${step.title}${arrivedStart ? " (from the checkpoint taken on arrival)" : ""}`);
  await syncSeed(`step ${index + 1}`);
  // --start N skips the story before step N: its state is no checkpoint and must not replace a real one.
  const played = RESUME > 0 || START === 1;
  if (!arrivedStart) {
    if (played && !(RESUME && index + 1 === RESUME)) await checkpoint(index + 1);
    else if (!played && index + 1 === START) log(`  --start ${START} skips the story before it: no checkpoints are saved (use --resume ${START})`);
    if (step.via && !(await goTo(step.via))) return;
    if (!(await goTo(step.location))) return;
    await wait(1500);
    await compareWorld("arrived");
    await tryCheckpoint();
    // Both are there and nothing has begun: a second checkpoint, so a test of the talk does not walk to it again.
    if (played && (step.npc || step.settle) && !pendingCheckpoint) {
      const [pa, oa] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
      if ((!pa || (pa.canSave && !pa.dlg)) && (!oa || (oa.canSave && !oa.dlg))) await saveCheckpoint(index + 1, true);
    }
  }
  if (step.seaItem) await useSeaItem(step.seaItem);
  if (step.sink) {
    for (const captain of step.sink.split(";")) {
      log(`  the sea battle is won: ${captain} falls in both games`);
      const [rp, ro] = await Promise.all([
        USE_PORT ? port.call<string>("sink", captain) : "-",
        USE_ORIG ? orig.send("sink", captain) : "-",
      ]);
      if (rp !== "ok" && rp !== "-") await differ("sink", `port could not sink ${captain}: ${rp}`);
      if (ro !== "ok" && ro !== "-") await differ("sink", `original could not sink ${captain}: ${ro}`);
    }
  }
  if (step.fort) {
    log(`  the fort is beaten: ${step.fort}'s guns fall silent in both games`);
    const [rp, ro] = await Promise.all([
      USE_PORT ? port.call<string>("breakfort", step.fort) : "-",
      USE_ORIG ? orig.send("breakfort", step.fort) : "-",
    ]);
    if ((rp !== "ok" && rp !== "-") || (ro !== "ok" && ro !== "-")) await differ("fort", `${step.fort}: port ${rp}, original ${ro}`);
    await wait(2000);
    log(`  the fort is stormed: ashore behind it in both games`);
    const [lp, lo] = await Promise.all([
      USE_PORT ? port.call<string>("landfort", step.fort) : "-",
      USE_ORIG ? orig.send("landfort", step.fort) : "-",
    ]);
    if ((lp !== "ok" && lp !== "-") || (lo !== "ok" && lo !== "-")) await differ("fort", `ashore from ${step.fort}: port ${lp}, original ${lo}`);
    await wait(2000);
    await bothSettled();
  }
  if (step.npc) await converse(step);
  if (step.npc && step.follow) await follow(step);
  if (step.stand) {
    log(`  standing at the door ${step.stand}, not going through it`);
    await Promise.all([USE_PORT ? port.call("tp", "reload", step.stand) : null, USE_ORIG ? orig.send("tp", "reload", step.stand, step.location) : null]);
  }
  for (const spot of step.spots ?? []) await standOn(step.location, spot);
  if (step.useItem) {
    await wait(1500);
    log(`  using the item the button waits for`);
    const [rp, ro] = await Promise.all([USE_PORT ? port.call<string>("useitem") : "-", USE_ORIG ? orig.send("useitem") : "-"]);
    if ((rp !== "ok" && rp !== "-") || (ro !== "ok" && ro !== "-")) await differ("item", `using the item: port ${rp}, original ${ro}`);
  }
  if (step.ends) return theEnd();
  if (step.settle) await playOut(step);
  await wait(3000); // scenes that start when a conversation ends
  await bothSettled();
  await compareWorld("end of step");
  if (pendingCheckpoint) {
    // saved now it would hold the step already played: none for this step
    log(`  no checkpoint for step ${pendingCheckpoint}: the games could not be saved before its conversation`);
    pendingCheckpoint = 0;
  }
  const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
  const missed = [p, o].filter((s) => s && step.expect && String(s.mainLine).toLowerCase() !== step.expect.toLowerCase());
  if (missed.length) await differ("story", `the step should end at main_line "${step.expect}": port "${p?.mainLine}", original "${o?.mainLine}"`);
  log(`  done: port [${p?.loc} mainLine "${p?.mainLine}"]  original [${o?.loc} mainLine "${o?.mainLine}"]`);
}

// ---------------------------------------------------------------- checkpoints
/** A step's checkpoint, or (arrived) the one taken once both games had walked to the step's place, just before its talk. */
const checkpointDir = (n: number, arrived = false) => path.join(CHECKPOINTS, `step-${String(n).padStart(2, "0")}${arrived ? "-arrived" : ""}`);

/**
 * Step n's checkpoint, saved at the first moment of the step both games would let the player save (their menus allow
 * it and no conversation or scene has the player): a save made in the middle of a scene does not bring the scene back,
 * and a game loaded from one is stuck (the player left an actor, nobody to lead them on). 0 when none is waiting.
 */
let pendingCheckpoint = 0;

/** Starts step n's checkpoint: saved now if both games may save, else at the first moment in the step they may. */
async function checkpoint(n: number): Promise<void> {
  pendingCheckpoint = n;
  if (await tryCheckpoint()) return;
  // an older checkpoint of this step may be one taken in a scene: it must not be resumed from
  for (const f of ["orig.sav", "port.json"]) rmSync(path.join(checkpointDir(n), f), { force: true });
  log(`  a scene is on: step ${n}'s checkpoint waits for a moment the games would let the player save`);
}

/** Saves the waiting checkpoint if both games may save now. */
async function tryCheckpoint(): Promise<boolean> {
  const n = pendingCheckpoint;
  if (!n) return false;
  const [p, o] = await Promise.all([USE_PORT ? port.state() : null, USE_ORIG ? orig.look() : null]);
  if ((p && !p.canSave) || (o && !o.canSave)) return false;
  pendingCheckpoint = 0;
  await saveCheckpoint(n);
  if (p && o && lc(p.loc) === lc(o.loc)) log(`  step ${n}'s checkpoint saved in ${p.loc}`);
  return true;
}

/** Saves both games as they are now as step n's checkpoint, so a later run can --resume n instead of playing up to it. */
async function saveCheckpoint(n: number, arrived = false): Promise<void> {
  const dir = checkpointDir(n, arrived);
  mkdirSync(dir, { recursive: true });
  const notes: string[] = [];
  if (USE_ORIG) {
    const name = `sbs_step_${n}${arrived ? "a" : ""}`;
    const r = await orig.send("save", name);
    await wait(500);
    const file = orig.saveFile(name);
    if (r === "ok" && file) copyFileSync(file, path.join(dir, "orig.sav"));
    else notes.push(`original: ${r}`);
  }
  if (USE_PORT) {
    const name = `sbs-step-${n}${arrived ? "a" : ""}`;
    const r = await port.call<string>("save", name, `step ${n}`).catch((e) => String(e));
    const data = r === "ok" ? await port.call<string | null>("saveData", name) : null;
    if (data) writeFileSync(path.join(dir, "port.json"), data);
    else notes.push(`port: ${r}`);
  }
  if (notes.length) log(`  no checkpoint for step ${n} (${notes.join(", ")})`);
}

/** Loads both games from step n's checkpoint. */
async function resumeFrom(n: number, arrived = false): Promise<void> {
  const dir = checkpointDir(n, arrived);
  log(`resuming at step ${n} from ${dir}`);
  // No load holds while the saves load: the original's save brings back its own hold flags (InterfaceStates), so it
  // would not say it is held. Both are let go below, and the holds come back on for the step's own loads.
  holdsOff = true;
  await Promise.all([USE_PORT ? port.call("holdloads", false) : null, USE_ORIG ? orig.send("holdloads", "0") : null]);
  await syncSeed(`loading checkpoint ${n}`);
  await Promise.all([
    USE_ORIG
      ? (async () => {
          const saved = path.join(dir, "orig.sav");
          if (!existsSync(saved)) throw new Error(`no checkpoint of the original for step ${n}: run up to it once first`);
          const name = `sbs_step_${n}${arrived ? "a" : ""}`;
          copyFileSync(saved, path.join(ROOT, "test-install", name));
          await orig.send("load", name);
          // The loaded game restores the harness's own count of commands from the save, behind the command file: with
          // "load" still in the file it would be run again, and again (a black screen each time). A harmless command in
          // its place ends that; it is answered once the loaded game is up.
          await orig.send("noop");
          await wait(1000);
          await orig.settled(120000);
          await orig.send("god", "1"); // the harness's own state starts afresh with a loaded game
        })()
      : null,
    USE_PORT
      ? (async () => {
          const saved = path.join(dir, "port.json");
          if (!existsSync(saved)) throw new Error(`no checkpoint of the port for step ${n}: run up to it once first`);
          const name = `sbs-step-${n}${arrived ? "a" : ""}`;
          await port.putSave(name, readFileSync(saved, "utf8"));
          await port.load(name);
          await port.settled(120000);
          await port.call("god", true);
        })()
      : null,
  ]);
  await Promise.all([USE_PORT ? port.call("release") : null, USE_ORIG ? orig.send("release") : null]);
  holdsOff = false; // the hold loop turns them on again in both
  await syncClock();
}

// ---------------------------------------------------------------- panel
function panelServer(): void {
  createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      createReadStream(path.join(import.meta.dirname, "sbs", "panel.html")).pipe(res);
      return;
    }
    const json = (o: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(o));
    };
    if (url.pathname === "/api/status") {
      return json({
        paused,
        pauseReason,
        autoPaused,
        submit: submitRequested,
        step: currentStep && { n: stepIndex + 1, of: STEPS.length, title: currentStep.title, say: currentStep.say, location: currentStep.location, npc: currentStep.npc },
        snapshot: snapshotDir && path.basename(snapshotDir),
        desyncs: desyncs.slice(-12),
        desyncCount: desyncs.length,
        log: logLines.slice(-60),
        session,
      });
    }
    let body = "";
    for await (const c of req) body += c;
    if (url.pathname === "/api/pause") void pause("paused by hand");
    else if (url.pathname === "/api/resume") resume(body ? (JSON.parse(body).comment ?? "") : "");
    else if (url.pathname === "/api/skip") {
      skipStep = true;
      resume("");
    }
    json({ ok: true });
  }).listen(PANEL_PORT, "127.0.0.1");
}

function startPanel(x: number, y: number, w: number, h: number): void {
  const profile = path.join(session, "panel-profile");
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [`--app=http://127.0.0.1:${PANEL_PORT}/`, `--user-data-dir=${profile}`, `--window-size=${w},${h}`, `--window-position=${x},${y}`, "--no-first-run"], { stdio: "ignore" });
  children.push(chrome);
}

async function ensureDevServer(): Promise<void> {
  const up = await fetch("http://127.0.0.1:5180/").then((r) => r.ok).catch(() => false);
  if (up) return;
  log("starting the dev server");
  const vite = spawn("npx.cmd", ["vite", "--port", "5180", "--host", "127.0.0.1", "--strictPort"], { cwd: path.join(ROOT, "web"), stdio: "ignore", shell: true });
  children.push(vite);
  for (let i = 0; i < 120 && !(await fetch("http://127.0.0.1:5180/").then((r) => r.ok).catch(() => false)); i++) await wait(500);
}

/** The global hotkey (the key left of 1, or Pause/Break): the helper prints a line for every press. */
function startHotkey(): void {
  const hk = spawn("python", [path.join(ROOT, "tools", "sbs_win.py"), "hotkey"], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(hk);
  let buf = "";
  hk.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line === "PAUSE") {
        if (!paused) void pause("paused by hotkey");
        else submitRequested = true; // the panel sends its text and resumes
      } else if (line.startsWith("ERROR")) log(`hotkey: ${line}`);
    }
  });
}

function shutdown(): void {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* gone */
    }
  }
  orig.stop();
  void port.stop();
}

/** The original stops its frames when another window becomes the active one: it is told, over and over, that it is active. The focus is not taken. */
function keepOriginalInFront(): void {
  setInterval(() => {
    if (!paused && USE_ORIG) py("keepfront", "Storm Engine", "SBS Control", "SBS Port");
  }, 1000);
}

/** Fixed scenes for lighting and HUD checks. Never load or write story checkpoints. */
async function visualTest(): Promise<void> {
  const capture = async (name: string, location: string, dialog = false) => {
    await sleep(2200);
    const [p, o] = await Promise.all([port.state(), orig.look()]);
    if ([p, o].some(s => (location === "sea" ? !s.sea : lc(s.loc) !== lc(location) || Math.abs(s.hour - o.hour) > 0.02) || s.dlg !== dialog)
        || p.busy || (dialog && lc(p.speaker) !== lc(o.speaker))) {
      throw new Error(`Unmatched ${name} capture: ${JSON.stringify([p, o])}`);
    }
    writeFileSync(path.join(session, name + ".json"), JSON.stringify({ port: p, original: o }, null, 2));
    const shot = spawnSync("python", [path.join(ROOT, "tools", "gamectl.py"), "shot", path.join(session, name + "-original.png")]);
    if (shot.status !== 0) throw new Error(String(shot.stderr));
    await port.page.screenshot({ path: path.join(session, name + "-port.png") });
    log("Captured " + name);
  };
  const town = async () => {
    await syncClock();
    const gate = { kind: "door", locator: "reload1", to: "Oxbay_town" } as const;
    await Promise.all([doHopPort(gate), doHopOrig(gate, "Oxbay_port")]);
    await sleep(3000);
    await bothSettled();
    await capture("town", "Oxbay_town");
  };
  await town();
  if (flag("town")) return visualReport();
  for (const [name, hour, weather] of [["morning", 7, "Morning"], ["evening", 18, "Red Sky"], ["pier", TEST_HOUR, TEST_WEATHER]] as const) {
    // SetNextWeather takes effect on load. Return to noon for the indoor shots.
    await Promise.all([port.call("settime", hour), orig.send("settime", String(hour))]);
    await Promise.all([port.call("weather", weather), orig.send("weather", weather)]);
    await Promise.all([port.call("sail", "Oxbay_port", "reload2"), orig.send("sail", "Oxbay_port", "reload2")]);
    await sleep(3000);
    await bothSettled();
    await capture(name, "Oxbay_port");
  }
  await Promise.all([port.call("door", "reload2"), doHopOrig({ kind: "door", locator: "reload2", to: "sea|oxbay" }, "Oxbay_port")]);
  for (let i = 0; i < 80; i++) {
    await sleep(500);
    const state = await port.state();
    if (state.busy) continue;
    const original = await orig.look();
    if (state.sea && original.sea) break;
    if (state.map && original.map) {
      // The first departure from Oxbay takes the tutorial straight to the chart.
      await syncClock();
      await Promise.all([port.call("mapto", "Oxbay"), orig.send("mapenter", "oxbay")]);
      await sleep(3500);
    }
  }
  // Time advances independently on the chart.
  await syncClock();
  await capture("sea", "sea");
  await syncClock();
  await Promise.all([port.call("sail", "Oxbay_store", "locator2"), orig.send("sail", "Oxbay_store", "locator2")]);
  await sleep(3000);
  await bothSettled();
  await capture("store", "Oxbay_store");
  const npc = "Alan Milds";
  const [p, o] = await Promise.all([port.state(), orig.look()]);
  const [x, z] = standOffset(o.people, npc);
  await orig.send("tpnpc", npc, x.toFixed(2), z.toFixed(2));
  await sleep(500);
  await Promise.all([port.call("talk", npc, ...standOffset(p.people, npc)), orig.send("talk", npc)]);
  await capture("dialog", "Oxbay_store", true);
  visualReport();
}

function visualReport(): void {
  const report = spawnSync("python", [path.join(ROOT, "web/tools/sbs/visual.py"), session, ...(flag("town") ? ["--town"] : [])], { encoding: "utf8" });
  if (report.status !== 0) throw new Error(report.stderr);
  log(report.stdout.trim());
}

async function main(): Promise<void> {
  log(`session folder: ${session}`);
  process.on("SIGINT", () => {
    shutdown();
    process.exit(0);
  });
  const gw = 1024;
  const gh = 768;
  const [sw, sh] = py("screen").stdout.trim().split(" ").map(Number);
  if (!flag("visual")) {
    panelServer();
    startHotkey();
  }
  if (USE_PORT) await ensureDevServer();

  if (USE_ORIG) {
    log("starting the original game");
    await orig.start();
    py("place", String(orig.pid), "0", "0", String(gw), String(gh));
    if (flag("visual")) py("focus", "Storm Engine");
    log("original: new game");
    await syncSeed("new game", "original");
    await orig.send("newgame");
    await orig.settled(120000);
    py("place", String(orig.pid), "0", "0", String(gw), String(gh));
    await orig.send("god", "1");
    keepOriginalInFront(); // from the start: the original stops updating whenever another window is in front
  }
  if (USE_PORT) {
    log("starting the browser port");
    await port.start(PORT_URL, gw + 24, 0, gw + 16, gh + 40);
    if (flag("visual")) await port.page.setViewportSize({ width: gw, height: gh });
    port.traceTo(path.join(session, "port-trace.log"));
    await syncSeed("new game", "port");
    await port.call("newgame");
    await port.call("god", true);
    graph = await port.call<Graph>("graph");
    dropDoorsWithoutSpot();
    islands = new Set(await port.call<string[]>("islands"));
  }
  if (USE_ORIG) {
    const l = await orig.send("landings");
    if (l && l !== "noack") landings = parseLandings(l);
  }
  // Both started in the pier at their own time and weather: set the common ones and load the pier again.
  await syncClock();
  await syncSeed("Oxbay pier");
  await Promise.all([USE_PORT ? port.call("sail", "Oxbay_port", "reload2") : null, USE_ORIG ? orig.send("sail", "Oxbay_port", "reload2") : null]);
  await wait(3000);
  await bothSettled();
  if (flag("visual")) {
    await visualTest();
    await port.stop();
    shutdown();
    process.exit(0);
  }
  startLoadHolds();
  startPanel(0, gh + 50, Math.min(sw, 2 * gw + 40), Math.max(300, sh - gh - 90));
  log("The § key (or Pause/Break) pauses and resumes. Type a comment in the panel; Ctrl+Enter or § again saves it.");
  if (USE_ORIG) {
    await wait(1500);
    py("wake", "Storm Engine");
  }
  if (RESUME) await resumeFrom(RESUME, ARRIVED);
  await compareWorld("start", true);

  for (let i = START - 1; i < STEPS.length; i++) {
    await gate();
    await runStep(STEPS[i], i, ARRIVED && i === START - 1);
  }
  log("All steps done.");
  await pause("the run is complete: last chance for a comment");
  await gate();
  shutdown();
}

main().catch(async (e) => {
  console.error(e);
  log(`FAILED: ${e instanceof Error ? e.message : e}`);
  shutdown();
  process.exit(1);
});

// keep the compiler honest about unused helpers
void existsSync;
void readFileSync;

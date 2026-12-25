import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { WALK_STOPS as ALL_STOPS } from "../src/dev/walkthrough-data";
import { fakePointerLock } from "./fake-lock";

/**
 * Checks the main-quest walk (src/dev/walkthrough-data.ts) against the game's scripts, then plays each stop in the
 * browser: sets the story up as the scripts hold it, arrives, and talks to whoever the walkthrough says to meet.
 * Needs a running dev server. Pass --show to watch, or --part=1/2 and --part=2/2 to share the stops between two runs.
 */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });

const [part, parts] = (process.argv.find((x) => x.startsWith("--part="))?.slice(7) ?? "1/1").split("/").map(Number);
const WALK_STOPS = ALL_STOPS.slice(Math.floor(((part - 1) * ALL_STOPS.length) / parts), Math.floor((part * ALL_STOPS.length) / parts));

let failures = 0;
let warnings = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
  if (!ok) failures++;
};
const warn = (name: string, detail: unknown = "") => {
  console.log(`warn  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
  warnings++;
};

// ---- Part 1: what the scripts say.
function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) yield* walk(full);
    else if (/\.(c|h)$/i.test(name.name)) yield full;
  }
}
const program = path.join(GAME, "PROGRAM");
const read = (file: string) => readFileSync(file, "latin1");
const files = [...walk(program)];
const text = new Map(files.map((f) => [f, read(f)]));
const allScripts = [...text.values()].join("\n");
const characters = [...text].filter(([f]) => /Characters[\\/]init[\\/]/i.test(f)).map(([, t]) => t).join("\n");
const locations = [...text].filter(([f]) => /Locations[\\/]init[\\/]/i.test(f)).map(([, t]) => t).join("\n");
const reactions = read(path.join(program, "QUESTS", "quests_reaction.c"));
const dialogs = existsSync(path.join(program, "DIALOGS")) ? readdirSync(path.join(program, "DIALOGS")) : [];
const lc = (s: string) => s.toLowerCase();
const hasId = (src: string, id: string, key: string) => new RegExp(`${key}\\s*=\\s*"${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i").test(src);

console.log(`Scripts: ${program}`);
for (const stop of WALK_STOPS) {
  const tag = `[${stop.id}]`;
  check(`${tag} location ${stop.location} exists`, hasId(locations, stop.location, "(?:locations|Locations)\\[n\\]\\.id"));
  if (stop.place) check(`${tag} placed at ${stop.place[0]} exists`, hasId(locations, stop.place[0], "(?:locations|Locations)\\[n\\]\\.id"));
  if (stop.npc) check(`${tag} character ${stop.npc} exists`, hasId(characters, stop.npc, "ch\\.id"));
  if (stop.mainLine) check(`${tag} main_line ${stop.mainLine} is used by the scripts`, lc(allScripts).includes(`"${lc(stop.mainLine)}"`));
  if (stop.gate) {
    const file = dialogs.find((d) => lc(d) === lc(stop.gate!));
    const body = file ? text.get(path.join(program, "DIALOGS", file)) ?? "" : "";
    check(`${tag} ${stop.gate} reads main_line ${stop.mainLine}`, !!file && (!stop.mainLine || lc(body).includes(`"${lc(stop.mainLine)}"`)));
  }
  for (const quest of stop.complete ?? []) check(`${tag} quest reaction ${quest} exists`, new RegExp(`case\\s+"${quest}"`, "i").test(reactions));
}

// ---- Part 2: playing it.
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "warning" && /^(walk|ScriptError)/.test(m.text())) errors.push(m.text().slice(0, 300));
});
await page.goto("http://127.0.0.1:5180/?walk");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
await page.waitForFunction(() => (window as any).potcWalk, undefined, { timeout: 120000 });
await page.waitForFunction(() => document.body.innerText.includes("PgDn"), undefined, { timeout: 180000 });

for (let i = 0; i < WALK_STOPS.length; i++) {
  const stop = WALK_STOPS[i];
  const tag = `[${stop.id}]`;
  errors.length = 0;
  const result = await page.evaluate(
    async ([index, npc, node]) => {
      const w = (window as any).potcWalk;
      const g = (window as any).potc;
      const r = await w.setupStop(index);
      let talk: { opened: boolean; speaker?: string; text?: string } | null = null;
      let story: string[] = [];
      let without: string[] = [];
      if (npc && r.npcHere) {
        const same = (a: unknown) => String(a ?? "").toLowerCase() === npc.toLowerCase();
        const person = g.people.find((p: any) => same(p.def.id) || same(p.sheet?.get("id")));
        const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
        // Opens the conversation fresh and follows the answers in `path`; what is on screen at the end.
        const screen = async (path: number[]) => {
          person.sheet.set("Dialog.CurrentNode", node || "First time");
          await g.talk(person);
          const t0 = performance.now();
          while (performance.now() - t0 < 4000 && !g.status.dialog) await sleep(100);
          for (const i of path) {
            if (!g.status.dialog) break;
            g.chooseAnswer(i);
            await sleep(150);
          }
          const d = g.status.dialog;
          const line = d ? { opened: true, speaker: g.speaker?.def.id, text: d.text.slice(0, 90), links: d.links.map((l: any) => l.text.slice(0, 50)), gos: d.links.map((l: any) => String(l.go)) } : { opened: false, text: JSON.stringify({ hostile: person.hostile, dead: person.dead, respawn: g.respawn, over: g.over, hp: g.fighter.hp, alarm: g.groups.alarmActive, fighting: g.fighting, group: person.sheet.get("chr_ai.group"), node: person.sheet.get("Dialog.CurrentNode"), here: g.people.includes(person), at: g.location?.id }), links: [] as string[], gos: [] as string[] };
          g.closeDialog?.();
          await sleep(150);
          return line;
        };
        // The opening screen, then down the first answer that is not a goodbye, taking a look at the other answers
        // wherever there is a menu: the story's links sit a few introductions below the greeting.
        const explore = async () => {
          const seen: string[] = [];
          let path: number[] = [];
          let screenNow = await screen(path);
          const first = screenNow;
          for (let step = 0; step < 9 && screenNow.opened; step++) {
            seen.push(screenNow.text ?? "", ...screenNow.links);
            const next = screenNow.gos.findIndex((go: string) => !/^exit/i.test(go));
            if (screenNow.links.length >= 3) {
              for (let k = 0; k < Math.min(screenNow.links.length, 5); k++) {
                if (k === next) continue;
                const side = await screen([...path, k]);
                if (side.opened) seen.push(side.text ?? "", ...side.links);
              }
            }
            if (next < 0) break;
            path = [...path, next];
            screenNow = await screen(path);
          }
          return { first, seen };
        };
        try {
          const found = await explore();
          talk = { opened: found.first.opened, speaker: found.first.speaker, text: found.first.text };
          story = found.seen;
          const line = g.session.player.get("quest.main_line");
          if (line) {
            g.session.player.set("quest.main_line", "");
            without = (await explore()).seen;
            g.session.player.set("quest.main_line", line);
          }
        } catch (e) {
          talk = { opened: false, text: String(e).slice(0, 100) };
        }
      }
      return { ...r, talk, story, without, people: g.people.length };
    },
    [ALL_STOPS.indexOf(stop), stop.npc ?? "", stop.node ?? ""] as const,
  );
  check(`${tag} arrives at ${stop.location}`, lc(result.location) === lc(stop.location), result.location);
  if (stop.npc) {
    if (!result.npcHere) warn(`${tag} ${stop.npc} is not in the scene`, { people: result.people });
    else {
      check(`${tag} talking to ${stop.npc} opens a dialog`, !!result.talk?.opened && !/nothing to say/i.test(result.talk?.text ?? ""), result.talk);
      if (stop.gate && stop.mainLine) {
        const only = result.story.filter((t: string) => !result.without.includes(t));
        check(`${tag} main_line ${stop.mainLine} changes what ${stop.npc} says`, only.length > 0, only.length ? { only_in_story: only.slice(0, 2) } : { story: result.story.length, without: result.without.length });
      }
    }
  }
  if (errors.length) check(`${tag} no script errors`, false, errors.slice(0, 3));
  await page.screenshot({ path: path.join(out, `walk-${String(i + 1).padStart(2, "0")}-${stop.id}.png`) });
}

await browser.close();
console.log(`${WALK_STOPS.length} steps, ${warnings} warnings`);
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

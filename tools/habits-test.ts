import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** What people do for themselves (habits.ts) in the shipped places: a tavern with its barman and waitress, and a town. */
const shots = process.argv[2];
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  g.shops.ui.close();
  // The place is stepped by hand, a twentieth of a second at a time, and everyone's doings are noted.
  w.watch = async (seconds: number) => {
    const seen: Record<string, { type: string; clips: string[]; states: string[]; far: number; from: any }> = {};
    for (let t = 0, n = 0; t < seconds; t += 0.05, n++) {
      g.frame(0.05);
      for (const p of g.people) {
        const it = (seen[p.def.id] ??= { type: g.typeOf(p), clips: [], states: [], far: 0, from: { ...p.pos } });
        const clip = p.character.animator.actionName;
        if (!it.clips.includes(clip)) it.clips.push(clip);
        const state = p.habit ? `${p.habit.tmpl}:${p.habit.state}` : "none";
        if (!it.states.includes(state)) it.states.push(state);
        it.far = Math.max(it.far, Math.hypot(p.pos.x - it.from.x, p.pos.z - it.from.z));
      }
      if (n % 100 === 0) await new Promise((r) => setTimeout(r));
    }
    return seen;
  };
});
const said = () => page.evaluate(() => (window as any).said as string[]);
await page.evaluate(() => {
  const w = window as any;
  w.said = [];
  const play = w.potc.sound.play.bind(w.potc.sound);
  w.potc.sound.play = (name: string, ...rest: unknown[]) => (w.said.push(name), play(name, ...rest));
});

const enter = (place: string, locator: string) => page.evaluate(([p, l]) => (window as any).potc.enter(p, "reload", l), [place, locator]);
type Seen = Record<string, { type: string; clips: string[]; states: string[]; far: number }>;
const watch = (seconds: number): Promise<Seen> => page.evaluate((s) => (window as any).watch(s), seconds);
const of = (seen: Seen, type: string) => Object.values(seen).filter((p) => p.type === type);

await enter("Redmond_tavern", "reload1");
await page.evaluate(() => {
  const g = (window as any).potc; // out of the way, so that nobody has to ask them anything
  const l = g.locators.filter((x: any) => x.groupName.toLowerCase() === "reload")[0];
  g.player.place(g.mesh, { x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] }, 0);
});
const tavern = await watch(100);
const [barman] = of(tavern, "barman");
const [waitress] = of(tavern, "waitress");
check("the barman walks along the bar and works there", !!barman && barman.far > 0.2 && barman.clips.includes("Barman_idle"), barman);
check("the waitress goes to the bar and the tables", !!waitress && waitress.far > 2 && waitress.states.some((s) => s.startsWith("goto:")), waitress);
const sitters = of(tavern, "sit");
check("sitters do more than one thing", sitters.length > 0 && sitters.every((p) => p.clips.length > 1), sitters);
if (shots) await page.screenshot({ path: `${shots}/habits-tavern.png` });

// Beside the barman, for a drink: he turns and asks.
const asked = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const b = g.people.find((p: any) => g.typeOf(p) === "barman");
  // The waitress left standing at the bar would be the nearest to him.
  g.people = g.people.filter((p: any) => g.typeOf(p) !== "waitress" || (w.waitress = p, false));
  w.said = [];
  const at = { x: b.pos.x + Math.sin(b.yaw) * 2, y: b.pos.y, z: b.pos.z + Math.cos(b.yaw) * 2 };
  const near = g.mesh.nearestPoint(at);
  let off = 9;
  for (let i = 0; i < 40; i++) {
    g.player.place(g.mesh, near, 0);
    await w.watch(1);
    const turn = Math.atan2(g.player.pos.x - b.pos.x, g.player.pos.z - b.pos.z) - b.yaw;
    if (w.said.includes("barman")) off = Math.min(off, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
  }
  return { state: `${b.habit.tmpl}:${b.habit.state}`, near: g.bodyOf(b).near(6, false).map((n: any) => [n.type, n.distance, n.fighting]), said: w.said.filter((s: string) => /barman/.test(s)), off, gap: Math.hypot(near.x - b.pos.x, near.z - b.pos.z) };
});
check("the barman asks who stands at the bar, and turns to them", asked.said.includes("barman") && asked.off < 0.3, asked);

const talked = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const p = w.waitress;
  g.people.push(p);
  await g.talk(p);
  g.frame(0.05);
  const during = { tmpl: p.habit.tmpl, dialog: !!g.status.dialog };
  g.closeDialog();
  g.frame(0.05);
  g.frame(0.05);
  return { during, after: p.habit.tmpl };
});
check("talk holds the waitress, and lets her go on", talked.during.tmpl === "dialog" && talked.during.dialog && talked.after !== "dialog", talked);

await page.evaluate(() => ((window as any).said = []));
await enter("Redmond_town_01", "reload1");
const chat = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  await w.watch(1);
  const [a, b] = g.people.filter((p: any) => g.typeOf(p) === "citizen");
  let chatted = 0;
  let clips: string[] = [];
  for (let i = 0; i < 120 && !chatted; i++) {
    if (a.habit.tmpl === "walk" && b.habit.tmpl === "walk") {
      b.walker.teleport({ x: a.pos.x + 1, y: a.pos.y, z: a.pos.z });
      b.pos = b.walker.pos;
      a.habit.notalk = Math.min(a.habit.notalk, 1);
      b.habit.notalk = 0;
    }
    await w.watch(0.5);
    if (a.habit.chat && b.habit.chat) chatted = i + 1;
  }
  const turn = Math.atan2(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
  for (let i = 0; i < 40 && a.habit.chat; i++) {
    const seen = await w.watch(0.5);
    clips = [...clips, ...seen[a.def.id].clips];
  }
  return { chatted, turn, clips: [...new Set(clips)], after: [a.habit.tmpl, b.habit.tmpl] };
});
check("citizens stop to chat with each other", chat.chatted > 0 && chat.after[0] === "walk", chat);
const town = await watch(60);
const people = Object.values(town);
check("patrols walk their round", of(town, "patrol").length === 0 || of(town, "patrol").some((p) => p.far > 3), of(town, "patrol"));
check("guards keep their posts", of(town, "guardian").every((p) => p.far < 1.5), of(town, "guardian").map((p) => p.far));
check("nobody stands in one pose for good", people.filter((p) => p.type === "guardian" || p.type === "merchant").every((p) => p.clips.length > 1), people.map((p) => [p.type, p.clips.length]));
console.log("heard:", [...new Set(await said())].join(" "));
if (shots) await page.screenshot({ path: `${shots}/habits-town.png` });

const scared = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const c = g.people.find((p: any) => g.typeOf(p) === "citizen" && !g.hasBlade(p));
  if (!c) return null;
  const at = g.mesh.nearestPoint({ x: c.pos.x + 2, y: c.pos.y, z: c.pos.z });
  g.player.place(g.mesh, at, 0);
  g.respawn = 0;
  g.godMode = true;
  g.groups.attack(g.me, c);
  const seen = (await w.watch(8))[c.def.id];
  g.godMode = false;
  g.player.place(g.mesh, g.mesh.nearestPoint({ x: c.pos.x + 60, y: c.pos.y, z: c.pos.z }), 0);
  g.groups.watch = () => {};
  await w.watch(45);
  delete g.groups.watch;
  return { clips: seen.clips, far: seen.far, calm: !c.hostile, tmpl: c.habit?.tmpl };
});
check("a citizen without a blade runs from an enemy, and strolls again after", !!scared && scared.clips.includes("run") && scared.far > 4 && scared.calm, scared);

const put = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  for (const p of [...g.people]) g.crowd.remove(p.character.group);
  g.people = [];
  g.session.player.set("equip.blade", g.session.player.get("equip.blade") || "blade1");
  if (!g.player.fighting) g.toggleFight();
  const drawn = g.player.fighting;
  await w.watch(290);
  const kept = g.player.fighting;
  await w.watch(20);
  return { drawn, kept, after: g.player.fighting };
});
check("a weapon held for five minutes with nothing done is put away", put.drawn && put.kept && !put.after, put);
check("no page errors", errors.length === 0, errors);
await browser.close();
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);

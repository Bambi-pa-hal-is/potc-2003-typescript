import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Two ships met fighting on the world map (WdmWarringShip): they show with their gun smoke, and joining them
 * puts both sides at sea, fighting each other by their groups' AITASK_ATTACK. Needs a running dev server.
 */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text().slice(0, 300));
});
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

const map = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  await g.enterSea("Oxbay", "reload_1");
  await g.enterMap();
  // Open water, and no one else about.
  g.generator.update = () => null;
  g.mapShip.x = 0;
  g.mapShip.z = 150;
  for (const { e, view } of g.encounters) {
    view.removeFrom(g.level);
    if (e.slot !== undefined) g.shops.releaseEncounter(e.slot);
  }
  g.encounters = [];
  const Ship = g.mapShip.constructor;
  const first = { kind: "warring", ship: new Ship(10, 165, 0), life: 600, goal: null, nation: 0, fadeIn: 1, fade: 1 } as any;
  first.partner = { kind: "warring", ship: new Ship(-2, 165, Math.PI), life: 600, goal: null, nation: 0, fadeIn: 1, fade: 1, partner: first };
  // The scripts roll for a battle, and the roll can come up empty: try until it does not.
  for (let i = 0; i < 40 && !g.encounters.length; i++) g.addEncounter(first);
  const pair = g.encounters.map((x: any) => ({ slot: x.e.slot, nation: x.e.nation, group: g.session.vm.globals.get("mapencounters")[x.e.slot]?.get("GroupName"), task: g.session.vm.globals.get("mapencounters")[x.e.slot]?.get("Task.Target") }));
  return { pair };
});
check("a battle is two encounters, each tasked against the other", map.pair.length === 2 && map.pair[0].task === map.pair[1].group && map.pair[1].task === map.pair[0].group, map.pair);
check("their nations are at war", map.pair.length === 2 && map.pair[0].nation !== map.pair[1].nation, map.pair.map((p: any) => p.nation));

// Let the smoke come; a broadside is due within 25 seconds.
await page.waitForFunction(() => (window as any).potc.encounters.some((x: any) => x.smoke?.sim.puffs.length), undefined, { timeout: 40000 }).catch(() => null);
const smoke = await page.evaluate(() => (window as any).potc.encounters.map((x: any) => x.smoke?.sim.puffs.length ?? -1));
check("they fire, in smoke", smoke.some((n: number) => n > 0), smoke);
await page.screenshot({ path: `${out}/battle-map.png` });

const prompt = await page.evaluate(async () => {
  const g = (window as any).potc;
  const e = g.encounters[0]?.e;
  if (!e) return "the battle had gone: " + g.encounters.length;
  g.mapShip.x = e.ship.x - 6;
  g.mapShip.z = e.ship.z;
  g.mapShip.speed = 0;
  g.mapShip.goForward = false;
  g.frame(0.016);
  return g.status.prompt;
});
check("near them, E joins the battle", /Join the battle/.test(prompt), prompt);
await page.keyboard.press("KeyE");
await page.waitForFunction(() => (window as any).potc.helm && !(window as any).potc.loading, undefined, { timeout: 60000 });
const sea = await page.evaluate(async () => {
  const g = (window as any).potc;
  const groups = [...new Set(g.enemies.map((e: any) => e.group))];
  const hp0 = g.enemies.map((e: any) => e.war.hp);
  // Keep the player out of it, and watch.
  // Bring the far side within a long shot, to see the fighting rather than the sailing.
  const [a, b] = groups;
  const lead = g.enemies.find((e: any) => e.group === a).war.helm;
  g.enemies.filter((e: any) => e.group === b).forEach((e: any, i: number) => { e.war.helm.x = lead.x + 150; e.war.helm.z = lead.z + i * 60; });
  g.helm.x -= 500;
  g.helm.sail = 0;
  for (let i = 0; i < 1200; i++) g.frame(0.05);
  return { groups, n: g.enemies.length, hostile: g.enemies.filter((e: any) => e.hostile).length, hp0, hp: g.enemies.map((e: any) => e.war.hp), shots: g.shots.length, sunk: g.enemies.filter((e: any) => e.war.sinking).length };
});
console.log(JSON.stringify(sea));
check("both sides are at sea", sea.groups.length === 2, sea.groups);
check("they hurt each other with no help from the player", sea.hp.some((h: number, i: number) => h < sea.hp0[i]) || sea.sunk > 0, { hp0: sea.hp0, hp: sea.hp });
await page.screenshot({ path: `${out}/battle-sea.png`, timeout: 60000 }).catch(() => console.log("no sea shot"));
console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

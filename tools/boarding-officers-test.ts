import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** The player's officers come over the side with them, fight on every deck, and go home after. Needs a running dev server. */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => /script error/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate("globalThis.__name = (f) => f");

const start = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  g.shops.ui.close();
  player.path("quest", false).children.delete("story_leavingoxbay");
  const officers = ["Remy Gatien", "Ewan Glover"].map((id, i) => {
    const index = g.session.indexOf(id);
    vm.call("AddPassenger", [player, g.session.characterAt(index), 0]);
    vm.call("SetOfficersIndex", [player, i + 1, index]);
    return g.session.characterAt(index);
  });
  (window as any).officers = officers;
  for (const o of officers) o.set("chr_ai.hp", 5);
  await g.enterSea("", "", undefined, [{ type: g.shops.randomShip(), x: 40, z: 0, yaw: 0 }]);
  const [enemy] = g.enemies;
  g.turnHostile(enemy);
  player.set("Ship.Crew.Quantity", 30);
  enemy.captain.set("Ship.Crew.Quantity", 120);
  for (const who of [player, ...officers]) vm.entry("LAi_SetImmortal", [who, 1]);
  // A big ship: the fight goes on below.
  const deep = [...g.table.values()].find((d: any) => /^boarding/i.test(d.id) && g.nextDeck(d));
  g.shops.deckOf = () => deep.id;
  await g.startBoarding(enemy, true);
  const people = g.people.map((p: any) => ({ id: p.def.id, side: p.side, hp: p.fighter.hp, at: [p.pos.x, p.pos.z].map((v: number) => +v.toFixed(1)), officer: g.isOfficer(p) }));
  const spots = ["loc1", "loc2", "loc3"].map((l) => g.findLocator("rld", l)?.matrix).map((m: any) => m && [m[12], m[14]].map((v: number) => +v.toFixed(1)));
  return { deck: g.location.id, people, spots, perFighter: g.boarding.perFighter, ours: g.boarding.ourCrew };
});
const mine = start.people.filter((p: any) => p.side === 1);
const officers = mine.filter((p: any) => p.officer);
check("both officers are on deck, healed, with one sailor", officers.length === 2 && mine.length === 3 && officers.every((o: any) => o.hp > 5), start);
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const g = (window as any).potc;
  g.cameraGap = 3;
});
await page.screenshot({ path: `${out}/boarding-officers.png` });

const fight = await page.evaluate(() => {
  const g = (window as any).potc;
  const foes = g.people.filter((p: any) => p.side === 2);
  const chased = new Set();
  let t = 0;
  for (; t < 150 && foes.some((p: any) => !p.dead); t += 0.05) {
    g.frame(0.05);
    for (const p of g.people) if (g.isOfficer(p) && p.foe) chased.add(p.def.id);
  }
  return { t: Math.round(t), down: foes.filter((p: any) => p.dead).length, chased: [...chased] };
});
check("they fight the crew", fight.chased.length === 2 && fight.down > 0, fight);

const over = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { player } = g.session;
  let decks = 1;
  const seen: number[] = [];
  for (let i = 0; i < 1200 && g.boarding; i++) {
    for (const p of g.people) if (p.side === 2 && !p.dead) g.killPerson(p);
    g.frame(0.05);
    if (!g.boarding?.canLeave) continue;
    await g.leaveDeck();
    if (g.boarding) {
      decks++;
      seen.push(g.people.filter((p: any) => g.isOfficer(p)).length);
    }
  }
  return { decks, seen, crew: player.get("Ship.Crew.Quantity"), where: (window as any).officers.map((o: any) => o.get("location")), alive: (window as any).officers.map((o: any) => o.get("chr_ai.hp")), screen: g.shops.ui.open };
});
check("they are on every deck below, and off the ship at the end", over.decks > 1 && over.seen.every((n) => n === 2) && over.screen && over.where.every((w: string) => !/deck|boarding|cabin/i.test(w)), over);
check("no page or script errors", errors.length === 0, errors.slice(0, 5));
console.log(failures ? `${failures} failed` : "all passed");
await browser.close();
process.exit(failures ? 1 : 0);

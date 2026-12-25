import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Sharks with their wakes, fish under the surface, and the periscope on its day. Needs a running dev server. */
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
page.on("console", (m) => /script error|shader/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate("globalThis.__name = (f) => f");

/** Puts to sea, far from the ship, where nothing hides what swims. */
const sail = (island: string, date: number[], lucky: boolean) =>
  page.evaluate(
    async ([island, date, lucky]) => {
      const w = window as any;
      const g = w.potc;
      if (g.shops.ui.open) g.shops.ui.close();
      delete g.updateSeaCreatures;
      g.session.player.path("quest", false).children.delete("story_leavingoxbay");
      const env = g.session.vm.globals.get("environment");
      const release = g.releaseSeaCreatures;
      g.releaseSeaCreatures = async function () {
        const [day, month, year, hour] = date;
        env.set("date.day", day).set("date.month", month).set("date.year", year).set("time", hour);
        const random = Math.random;
        if (lucky) Math.random = () => 0.1; // the date's die is thrown before it first waits
        const done = release.call(this);
        Math.random = random;
        await done;
      };
      const start = island ? "reload_1" : "";
      await g.enterSea(island, start);
      delete g.releaseSeaCreatures;
      const c = g.creatures;
      return { at: g.location.id, sharks: c.sharks.length, fish: c.fish.length, periscope: !!c.scope, land: g.colliders.length };
    },
    [island, date, lucky] as const,
  );
const shot = async (file: string) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${file}.png` });
};

const open = await sail("", [6, 7, 1633, 12], true);
check("the open sea has three to six sharks and thirty fish", open.sharks >= 3 && open.sharks <= 6 && open.fish === 30 && !open.periscope, open);
await page.waitForTimeout(1500);
const swim = await page.evaluate(() => {
  const g = (window as any).potc;
  const c = g.creatures;
  let ms = 0;
  let moved = 0;
  let nearest = Infinity;
  const from = c.sharks.map((s: any) => ({ ...s.body }));
  for (let t = 0; t < 600; t++) {
    const a = performance.now();
    g.updateSeaCreatures(0.05);
    ms += performance.now() - a;
    for (const s of c.sharks) nearest = Math.min(nearest, Math.hypot(s.body.x - g.helm.x, s.body.z - g.helm.z));
  }
  c.sharks.forEach((s: any, i: number) => (moved += Number(Math.hypot(s.body.x - from[i].x, s.body.z - from[i].z) > 5)));
  return { moved, nearest: Math.round(nearest), ms: +(ms / 600).toFixed(2) };
});
check("they swim round the ship, at little cost", swim.moved === open.sharks && swim.nearest < 250 && swim.ms < 4, swim);

/** Brings one to the surface off the ship's side and holds everything for the picture. */
const surfaced = await page.evaluate(() => {
  const g = (window as any).potc;
  const c = g.creatures;
  const s = c.sharks[0];
  const x = g.helm.x + 120;
  const z = g.helm.z;
  Object.assign(s.pos, { x: x + 6, y: 0, z: z + 6 });
  for (let i = 0; i < 40; i++) {
    Object.assign(s.body, { x, y: 0.5, z });
    g.updateSeaCreatures(0.02);
  }
  const wakes = c.wakes.mesh;
  g.updateSeaCreatures = () => {
    g.camera.position.set(x + 7, 4.5, -(z - 9));
    g.camera.lookAt(x, 0, -z);
  };
  return { y: +s.y.toFixed(2), wake: wakes.visible, drawn: wakes.geometry.drawRange.count, ceiling: s.ceiling };
});
await shot("sea-shark");
check("a shark at the surface draws its wake", surfaced.wake && surfaced.drawn >= 30 && surfaced.y > -1, surfaced);

await page.evaluate(() => {
  const g = (window as any).potc;
  const f = g.creatures.fishModels;
  const x = g.helm.x + 60;
  const z = g.helm.z;
  const y = (px: number, pz: number) => g.sea.waves.sample(px, pz).y - 0.05;
  g.updateSeaCreatures = () => {
    f.forEach((m: any, i: number) => {
      const px = x + (i % 6) * 0.4;
      const pz = z + Math.floor(i / 6) * 0.4;
      m.position.set(px, y(px, pz), pz);
    });
    g.camera.position.set(x + 1, y(x, z) + 1.8, -(z - 1.2));
    g.camera.lookAt(x + 1, y(x, z), -(z + 0.8));
  };
});
await shot("sea-fish");

const day = await sail("", [7, 7, 1633, 12], true);
check("on the seventh of July, by luck, there is a periscope out there", day.periscope, day);
const scope = await page.evaluate(() => {
  const g = (window as any).potc;
  const { logic, model } = g.creatures.scope;
  const before = model.visible;
  let t = 0;
  for (; t < 700 && !logic.up; t += 0.5) g.updateSeaCreatures(0.5);
  for (let i = 0; i < 80; i++) g.updateSeaCreatures(0.1);
  const p = model.position;
  g.updateSeaCreatures = () => {
    g.camera.position.set(p.x + 7, 3, -(p.z - 7));
    g.camera.lookAt(p.x, 1, -p.z);
  };
  return { before, after: Math.round(t), visible: model.visible, y: p.y };
});
await page.waitForTimeout(1500);
await shot("sea-periscope");
check("it comes up after a minute or more", !scope.before && scope.after >= 60 && scope.visible && scope.y === 1, scope);
const usual = await sail("", [8, 7, 1633, 12], true);
check("and never on another day", !usual.periscope, usual);

const isle = await sail("Oxbay", [7, 7, 1633, 12], true);
const coast = await page.evaluate(() => {
  const g = (window as any).potc;
  let ms = 0;
  let worst = 0;
  // The pack is let loose at random, so one can begin on land, in the original too. What counts is who swims there.
  let landed = 0;
  let afloat = 0;
  const dry = (s: any) => g.isShoal(s.body.x, s.body.z, 0);
  let was = g.creatures.sharks.map(dry);
  const begun = was.filter(Boolean).length;
  const n = 1200;
  for (let i = 0; i < n; i++) {
    const a = performance.now();
    g.updateSeaCreatures(0.05);
    const took = performance.now() - a;
    ms += took;
    worst = Math.max(worst, took);
    const now = g.creatures.sharks.map(dry);
    now.forEach((d: boolean, j: number) => {
      if (d && !was[j]) landed++;
      if (!d) afloat++;
    });
    was = now;
  }
  return { begun, landed, afloat: +(afloat / n / g.creatures.sharks.length).toFixed(2), ms: +(ms / n).toFixed(2), worst: +worst.toFixed(1) };
});
check("by an island there is no periscope", isle.land > 0 && !isle.periscope, isle);
check("and the sharks keep off the land, at little cost", coast.landed === 0 && coast.afloat > 0.3 && coast.ms < 5, coast);

check("no page or script errors", errors.length === 0, errors.slice(0, 5));
console.log(failures ? `${failures} failed` : "all passed");
await browser.close();
process.exit(failures ? 1 : 0);

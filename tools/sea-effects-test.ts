import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Gunsmoke, the flash of a hit, explosions as a ship goes down, and cargo afloat to pick up.
 * Needs a running dev server.
 */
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
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

const start = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  await g.enterSea("", "", undefined, [{ type: g.shops.randomShip(), x: 90, z: 0, yaw: 0 }]);
  const [enemy] = g.enemies;
  g.turnHostile(enemy);
  g.helm.x = g.helm.z = g.helm.yaw = 0;
  for (const h of [g.helm, enemy.war.helm]) {
    h.speed = h.sail = 0;
    h.step = () => {};
  }
  enemy.war.helm.x = 90;
  enemy.war.fire = () => [];
  enemy.war.hp = enemy.war.type.hp = 3000;
  g.session.vm.entry("AddCharacterGoods", [g.session.player, g.flagship.charge.good, 200]);
  g.seaYaw = Math.PI / 2;
  const kinds = () => g.particles.systems.map((s: any) => Object.entries((window as any).presets).find(([, p]) => p === s.preset)?.[0]);
  // The copy the page runs: after an edit the dev server serves it under another address, and a plain import is a second one.
  const loaded = performance.getEntriesByType("resource").map((r) => r.name).find((n) => n.includes("/src/engine/particles.ts")) ?? "/src/engine/particles.ts";
  (window as any).presets = (await import(loaded)).PRESETS;
  (window as any).kinds = kinds;
  (window as any).run = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) g.frame(0.05); };
  return { gun: g.flagship.gunCount(1), type: enemy.war.type.model };
});
await page.evaluate(() => (window as any).run(0.5));
await page.keyboard.press("Space");
await page.waitForFunction(() => (window as any).potc.shots.length > 0, undefined, { timeout: 15000 }).catch(() => null);
const fired = await page.evaluate(() => {
  const w = window as any;
  const clouds = w.kinds().filter((k: string) => k === "cancloud").length;
  w.run(0.45);
  const drawn = [...w.potc.particles.batches.values()].filter((b: any) => b.mesh.visible).map((b: any) => [b.mesh.name, b.count]);
  return { clouds, drawn };
});
check("a broadside puts a cloud at every gun", fired.clouds > 0 && fired.clouds === start.gun, { ...fired, ...start });
await page.waitForTimeout(100);
await page.screenshot({ path: `${out}/gunsmoke.png` });

const hit = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  let blasts = 0;
  for (let i = 0; i < 100; i++) { g.frame(0.05); blasts = Math.max(blasts, w.kinds().filter((k: string) => k === "blast").length); if (blasts > 1) break; }
  return { blasts, hp: g.enemies[0].war.hp };
});
check("a ball that strikes her flashes", hit.blasts > 0 && hit.hp < 3000, hit);

// Sunk by shot, with the roll that blows her up, and with a hold of rum.
const sunk = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  const [enemy] = g.enemies;
  const cargo = enemy.captain.path("Ship.Cargo.Goods");
  cargo.children.clear();
  enemy.captain.set("Ship.Cargo.Goods.Rum", 400);
  enemy.war.hp = 0;
  enemy.war.sinking = enemy.shotDown = enemy.blownUp = true;
  g.frame(0.05);
  const booms = w.kinds().filter((k: string) => k === "blast_inv").length;
  w.run(0.4);
  return { booms, floating: g.floating.map((f: any) => f.good), at: enemy.war.helm.x };
});
check("a ship that blows up has two to eight explosions along her", sunk.booms >= 2 && sunk.booms <= 8, sunk.booms);
await page.waitForTimeout(100);
await page.screenshot({ path: `${out}/explosion.png` });

const later = await page.evaluate(() => {
  const w = window as any;
  let more = 0, before = w.kinds().filter((k: string) => k === "blast_inv").length;
  for (let i = 0; i < 40; i++) { w.potc.frame(0.05); const n = w.kinds().filter((k: string) => k === "blast_inv").length; if (n > before) more++; before = n; }
  w.run(12);
  return { more, exploding: w.potc.exploding.size, left: w.kinds().filter((k: string) => !k.startsWith("seafoam")).length };
});
check("smaller ones follow until she is under, and it all clears", later.more > 0 && later.exploding === 0 && later.left === 0, later);

// Whether any comes up is itself a roll (nine in ten): put a piece there if it did not.
await page.waitForFunction(() => { const f = (window as any).potc.floating; return !f.length || f.every((x: any) => x.mesh); }, undefined, { timeout: 15000 }).catch(() => null);
const cargo = await page.evaluate(() => {
  const g = (window as any).potc;
  const rolled = g.floating.length;
  const e = { captain: g.session.player, war: { helm: { x: 90, z: 0, yaw: 0 } } };
  const was = g.session.player.get("Ship.Cargo.Goods.Rum");
  g.session.player.set("Ship.Cargo.Goods.Rum", 400);
  for (let i = 0; i < 50 && !g.floating.some((f: any) => f.good.good.toLowerCase() === "rum"); i++) g.spillCargo(e);
  g.session.player.set("Ship.Cargo.Goods.Rum", 0);
  g.floating = g.floating.filter((f: any) => f.good.good.toLowerCase() === "rum" || (f.mesh && g.level.remove(f.mesh), false));
  return { rolled, was, pieces: g.floating.map((f: any) => f.good) };
});
await page.waitForFunction(() => (window as any).potc.floating.every((x: any) => x.mesh), undefined, { timeout: 15000 }).catch(() => null);
check("barrels float where she sank", cargo.pieces.length > 0 && cargo.pieces.every((p: any) => p.model === "barrel"), cargo);
const taken = await page.evaluate(() => {
  const g = (window as any).potc;
  const piece = g.floating[0];
  g.frame(0.05);
  const afloat = { mesh: !!piece.mesh?.parent, y: piece.mesh?.position.y, swell: g.sea.waves.sample(piece.good.x, piece.good.z).y };
  const rum = () => Number(g.session.player.get("Ship.Cargo.Goods.Rum"));
  const before = rum();
  g.helm.x = piece.good.x;
  g.helm.z = piece.good.z - 1;
  (window as any).run(1.5);
  return { afloat, before, after: rum(), packs: piece.good.packs, left: g.floating.length, gone: !piece.mesh?.parent, log: g.log.lines.map((l: any) => l.text) };
});
check("riding the swell", taken.afloat.mesh && Math.abs(taken.afloat.y - taken.afloat.swell) < 0.5, taken.afloat);
check("sailing over them puts the rum in the hold and says so", taken.after > taken.before && taken.gone && taken.log.some((l: string) => /You've got \d+ cwt of Rum/i.test(l)), taken);

// The bow's spray, in fair weather and in a storm.
const fair = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  g.helm.speed = 14;
  g.seaYaw = 2.4;
  w.run(2);
  const own = [...g.sprays.keys()].indexOf(g.shipModel);
  const mine = w.kinds().filter((k: string) => k.startsWith("seafoam")).sort();
  const system = g.particles.systems.find((s: any) => s.preset === w.presets.seafoam);
  return { own, mine, out: system.particles.length, off: Math.hypot(system.x - g.helm.x, system.z - g.helm.z), length: g.shipModel.length };
});
check("two puffs of spray at the bow in fair weather", fair.mine.length === 2 && fair.mine.join() === "seafoam,seafoam2", fair);
check("drops out all the time, at the stem", fair.out >= 6 && fair.off > fair.length * 0.2 && fair.off < fair.length * 0.9, fair);
await page.waitForTimeout(100);
await page.screenshot({ path: `${out}/bow-spray.png` });
const storm = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  await g.enterSea("", "", undefined, [], true);
  g.helm.speed = 10;
  const played: string[] = [];
  const play = g.sound.play.bind(g.sound);
  g.sound.play = (name: string, ...rest: any[]) => { played.push(name); play(name, ...rest); };
  let most = 0, plunges = 0;
  const front = () => g.particles.systems.find((s: any) => s.preset === w.presets.seafoam_front);
  for (let i = 0; i < 400; i++) { g.frame(0.05); g.flagship.hp = g.flagship.type.hp; if (!front().paused) plunges++; most = Math.max(most, front().particles.length); }
  for (let i = 0; i < 400 && front().particles.length < 20; i++) g.frame(0.05);
  g.seaYaw = 2.4;
  g.frame(0.01);
  return { most, plunges, bow: played.filter((n) => n === "ship_bow").length };
});
check("in a storm the bow throws up spray as it goes under, and is heard", storm.most > 10 && storm.plunges > 10 && storm.plunges < 390 && storm.bow > 1, storm);
await page.waitForTimeout(100);
await page.screenshot({ path: `${out}/bow-spray-storm.png` });

console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

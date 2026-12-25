import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** A fort from first shot to the town's capture, in the real game. */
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
  if (m.type() === "warning" && /:\s|Error/.test(m.text()) && !/THREE|X4000/.test(m.text())) errors.push(m.text().slice(0, 200));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

const login = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  const captain = g.session.characterAt(g.session.indexOf("Remy Gatien"));
  await g.enterSea("Redmond", "reload_1", undefined, [{ type: g.shops.classOf(captain), captain, friend: true, x: 0, z: 0, yaw: 0 }]);
  return g.forts.map((f: any) => ({ id: f.captain.get("id"), guns: f.battery.cannons.length, hp: f.captain.get("Ship.HP"), mode: f.captain.get("Fort.Mode"), nation: f.captain.get("nation"), x: Math.round(f.x), z: Math.round(f.z) }));
});
check("the island's fort is logged in, with its guns", login.length > 0 && login[0].guns > 0, login);

const quiet = await page.evaluate(async () => {
  const g = (window as any).potc;
  const f = g.forts[0];
  (window as any).fort = f;
  const c = f.battery.cannons[0];
  g.helm.x = c.x + 150;
  g.helm.z = c.z + 150;
  const n = g.shots.length;
  await new Promise((r) => setTimeout(r, 1500));
  return { before: n, after: g.shots.length, enemy: g.shops.isEnemy(f.captain, null) };
});
check("a friendly fort holds its fire", !quiet.enemy && quiet.after === 0, quiet);

const fired = await page.evaluate(async () => {
  const g = (window as any).potc;
  const f = (window as any).fort;
  g.session.vm.entry("SetNationRelation2MainCharacter", [Number(f.captain.get("nation")), g.session.vm.defines.get("relation_enemy")]);
  const start = g.flagship.hp;
  const t0 = performance.now();
  let most = 0;
  while (performance.now() - t0 < 15000) {
    most = Math.max(most, g.shots.length);
    if (g.flagship.hp < start) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return { most, start, hp: g.flagship.hp, close: g.enemyClose };
});
check("at war, its guns fire", fired.most > 0, fired);
check("and can hit the ship", fired.hp < fired.start, fired);
check("no leaving under its guns", fired.close, fired.close);

// A companion a broadside off its guns, and the flagship out of reach: they fight each other.
const ally = await page.evaluate(() => {
  const g = (window as any).potc;
  const f = (window as any).fort;
  const a = g.enemies.find((e: any) => e.friend);
  const near = f.battery.cannons.reduce((m: any, c: any) => (Math.hypot(c.x, c.z) < Math.hypot(m.x, m.z) ? c : m));
  const h = a.war.helm;
  Object.assign(h, { x: near.x + 110, z: near.z, yaw: 0, speed: 0 });
  h.step = () => {};
  a.war.hp = a.war.type.hp = 1e6;
  g.session.vm.entry("AddCharacterGoods", [a.captain, a.war.charge.good, 5000]);
  const home = { x: g.helm.x, z: g.helm.z };
  g.helm.x += 20000;
  g.flagship.hp = g.flagship.type.hp;
  const step = g.helm.step;
  g.helm.step = () => {};
  g.flagship.fires.length = 0; // lit by the hit before
  const mine = g.flagship.hp;
  const damage = () => f.battery.cannons.reduce((sum: number, c: any) => sum + c.damage, 0);
  const before = { hp: a.war.hp, damage: damage() };
  let volleys = 0;
  let fortBalls = 0;
  const seen = new Set();
  for (let i = 0; i < 1800; i++) {
    g.frame(0.05);
    for (const s of g.shots) {
      if (seen.has(s)) continue;
      seen.add(s);
      if (s.ball.owner === a.war) volleys++;
      if (s.ball.owner === f.battery.owner) fortBalls++;
    }
  }
  const out = { volleys, fortBalls, hurt: Math.round(before.hp - a.war.hp), damage: Math.round(damage() - before.damage), mode: f.captain.get("Fort.Mode"), mine: g.flagship.hp === mine };
  g.helm.step = step;
  Object.assign(g.helm, home);
  h.x += 30000;
  return out;
});
check("a companion fires on the works, and does them harm", ally.volleys > 0 && ally.damage > 0, ally);
check("and the fort's guns answer her, not the flagship out of reach", ally.fortBalls > 0 && ally.hurt > 0 && ally.mine, ally);

const hit = await page.evaluate(async () => {
  const g = (window as any).potc;
  const f = (window as any).fort;
  g.flagship.hp = 1e7;
  // The nearest water to the works that is deep enough for her: land pushes a ship off.
  let best = Infinity;
  for (let x = -f.radius; x <= f.radius; x += 10) {
    for (let z = -f.radius; z <= f.radius; z += 10) {
      const far = Math.hypot(x, z);
      let deep = far < best;
      for (let a = 0; deep && a < 8; a++) deep = g.seaChart.depth(f.x + x + 30 * Math.sin(a * 0.785), f.z + z + 30 * Math.cos(a * 0.785)) < -10;
      if (!deep) continue;
      best = far;
      Object.assign(g.helm, { x: f.x + x, z: f.z + z, speed: 0, sail: 0 });
    }
  }
  // Round after round on the works, as broadsides would land.
  const { Ball } = { Ball: Object.getPrototypeOf(f.battery).constructor };
  const c = f.battery.cannons;
  const before = Number(f.captain.get("Ship.HP"));
  for (let i = 0; i < c.length; i++) c[i].damage = i < c.length / 2 - 1 ? 100 : 0;
  const near = c[c.length - 1];
  near.damage = 99.9;
  // From the sky onto the stone at its feet.
  const ball = { x: near.x, y: near.y - 10, z: near.z, owner: g.flagship, charge: g.flagship.charge };
  const landed = g.ballOnFort(ball, { x: near.x + 0.5, y: near.y + 20, z: near.z + 0.5 });
  return { landed, before, after: Number(f.captain.get("Ship.HP")), mode: f.captain.get("Fort.Mode"), destroyed: f.battery.destroyed, of: c.length, Ball: !!Ball };
});
check("a ball on the works destroys a gun", hit.landed && hit.after < hit.before, hit);
check("half the guns down opens it to a landing", hit.mode === "1", hit);
await page.waitForTimeout(300);

const storm = await page.evaluate(async () => {
  const g = (window as any).potc;
  const f = (window as any).fort;
  g.frame(0.016);
  const can = !!g.fortToStorm();
  const action = g.seaAction();
  f.captain.set("Ship.Crew.Quantity", 2);
  await g.interact();
  const t0 = performance.now();
  while (performance.now() - t0 < 30000 && (g.loading || !g.boarding)) await new Promise((r) => setTimeout(r, 100));
  return { can, action, boarding: !!g.boarding, where: g.location?.id, people: g.people.length };
});
check("the fort can be stormed", storm.can && storm.action === 2, storm);
check("the landing is a fight in the fort", storm.boarding && !!storm.where, storm);

const taken = await page.evaluate(async () => {
  const g = (window as any).potc;
  const t0 = performance.now();
  g.fighter.hp = g.fighter.maxHp = 1e6;
  while (performance.now() - t0 < 60000 && g.boarding) {
    for (const p of g.people) if (p.side === 2 && !p.dead) g.killPerson(p);
    if (g.boarding?.canLeave) await g.leaveDeck();
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 800));
  return { open: g.shops.ui.open, screen: g.shops.ui.node("Exp") !== undefined, booty: g.shops.ui.stringText?.(g.shops.ui.strings.get("booty") ?? { name: "booty" }), boarding: !!g.boarding };
});
check("the fortcapture screen follows", taken.open && !taken.boarding, taken);
await page.keyboard.press("KeyE");
await page.evaluate(() => {
  const g = (window as any).potc;
  if (g.shops.ui.open) g.shops.ui.cancel();
});
await page.waitForFunction(() => {
  const g = (window as any).potc;
  return !g.loading && !g.helm && g.mesh && /redmond/i.test(g.location.id) && !/fort/i.test(g.location.id);
}, undefined, { timeout: 40000 }).catch(() => {});
const ashore = await page.evaluate(() => {
  const g = (window as any).potc;
  const f = (window as any).fort;
  return { where: g.location.id, mode: f.captain.get("Fort.Mode"), helm: !!g.helm };
});
check("and the player goes ashore in the town, the fort dead", /redmond/i.test(ashore.where) && !/fort/i.test(ashore.where) && ashore.mode === "2", ashore);
console.log("errors", errors.slice(0, 6));
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The bow and stern guns: loaded in the navigator, fired by Space where the camera looks, reloaded, paid for from the
 * hold, able to hit, and used by an enemy ahead. Needs a running dev server.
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
  await g.enterSea("", "", undefined, [{ type: g.shops.randomShip(), x: 0, z: 150, yaw: Math.PI / 2 }]);
  const [enemy] = g.enemies;
  g.turnHostile(enemy);
  g.helm.x = g.helm.z = g.helm.yaw = 0;
  for (const h of [g.helm, enemy.war.helm]) {
    h.speed = h.sail = 0;
    h.step = () => {};
  }
  const f = g.flagship;
  const good = f.charge.good;
  g.session.vm.entry("AddCharacterGoods", [g.session.player, good, 200]);
  (window as any).nav = () => g.seaHud().navigator;
  const { bow, stern, port, starboard } = g.seaHud().navigator;
  const guns = Object.fromEntries(Object.entries(f.guns).map(([k, v]: any) => [k, v.length]));
  return { bow, stern, port, starboard, guns, model: f.type.model };
});
check("the ship has bow and stern guns", start.guns.bow > 0 && start.guns.stern > 0, start);
check("they show as loaded", start.bow === 1 && start.stern === 1, [start.bow, start.stern]);
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/guns-loaded.png`, clip: { x: 1024, y: 0, width: 256, height: 256 } });

/** Look along a heading, press the real Space key, and see which battery went off. */
const shoot = async (yaw: number) => {
  await page.evaluate((yaw) => {
    const g = (window as any).potc;
    g.seaYaw = yaw;
    g.enemies[0].war.loaded.fill(60); // she holds her fire
    (window as any).before = { shot: g.shops.shotAboard(g.session.player, g.flagship.charge), hp: g.enemies[0].war.hp };
    (window as any).mine = [];
    const launch = Object.getPrototypeOf(g).launch;
    g.launch = function (balls: any[]) {
      if (balls[0]?.owner === g.flagship) (window as any).mine.push(...balls.map((b) => ({ yaw: b.yaw, z: b.fromZ })));
      launch.call(this, balls);
    };
  }, yaw);
  await page.keyboard.press("Space", { delay: 80 });
  await page.waitForTimeout(200);
  return page.evaluate(() => {
    const g = (window as any).potc;
    const { bow, stern, port, starboard } = (window as any).nav();
    return { balls: (window as any).mine, spent: (window as any).before.shot - g.shops.shotAboard(g.session.player, g.flagship.charge), ratio: { bow, stern, port, starboard } };
  });
};
const bow = await shoot(0);
check("looking ahead, Space fires the bow guns", bow.balls.length === start.guns.bow && bow.balls.every((b: any) => b.z > 0 && Math.cos(b.yaw) > 0.9), bow);
check("a ball each from the hold", bow.spent === start.guns.bow, bow.spent);
check("only they are loading", bow.ratio.bow < 1 && bow.ratio.stern === 1 && bow.ratio.port === 1 && bow.ratio.starboard === 1, bow.ratio);
await page.screenshot({ path: `${out}/guns-loading.png`, clip: { x: 1024, y: 0, width: 256, height: 256 } });
const again = await shoot(0);
check("they do not fire again until loaded", again.balls.length === 0, again.balls.length);
const stern = await shoot(Math.PI);
check("looking astern, the stern guns", stern.balls.length === start.guns.stern && stern.balls.every((b: any) => b.z < 0 && Math.cos(b.yaw) < -0.9), stern.balls);
const gap = await shoot(Math.PI / 6);
check("between two batteries nothing fires", gap.balls.length === 0 && gap.spent === 0, gap.balls.length);
const side = await shoot(Math.PI / 2);
check("looking to starboard, that broadside", side.balls.length === start.guns["1"], side.balls.length);

const later = await page.evaluate(() => {
  const g = (window as any).potc;
  const foe = g.enemies[0].war;
  const hp = foe.hp;
  g.seaYaw = 0;
  let rounds = 0;
  for (let i = 0; i < 3000 && rounds < 6; i++) {
    foe.loaded.fill(60);
    if (g.flagship.ready("bow")) { g.playerFire(g.flagship); rounds++; }
    g.frame(0.05);
  }
  for (let i = 0; i < 300; i++) { foe.loaded.fill(60); g.frame(0.05); }
  return { hp, after: foe.hp, rounds, ratio: g.flagship.chargeRatio("bow") };
});
check("they load again, and hurt a ship ahead", later.rounds === 6 && later.after < later.hp && later.ratio === 1, later);

const foe = await page.evaluate(() => {
  const g = (window as any).potc;
  const war = g.enemies[0].war;
  war.sinking = false;
  war.hp = war.type.hp;
  war.helm.yaw = Math.PI; // bows on to the player
  war.loadAll();
  const fired: number[] = [];
  const launch = Object.getPrototypeOf(g).launch;
  g.launch = function (balls: any[]) {
    if (balls[0]?.owner === war) fired.push(balls.length);
    launch.call(this, balls);
  };
  for (let i = 0; i < 80 && !fired.length; i++) g.frame(0.05); // AIShip looks for a shot every two to three seconds
  return { fired, bow: war.gunCount("bow"), ratio: war.chargeRatio("bow"), model: war.type.model };
});
check("an enemy ahead of the player uses hers", foe.fired[0] === foe.bow && foe.bow > 0 && foe.ratio < 1, foe);

console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Ships against ships and land on the real game, as touch.dll has it: every harbour's berth clear of the shore, a ship
 * thrown off Oxbay's shore and keeping her way along it, a shoal grinding at her, and one ship ramming another.
 * Needs a running dev server.
 */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: process.argv.includes("--show") ? { width: 1280, height: 720 } : { width: 640, height: 360 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (/collision|Raycaster/.test(m.text())) errors.push(m.text().slice(0, 300));
});
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

const berths = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  const frame = g.frame;
  const out: any[] = [];
  const harbours: [string, string][] = [];
  for (const id of ["FalaiseDeFleur", "Redmond", "IslaMuelle", "Conceicao", "Douwesen", "QuebradasCostillas", "KhaelRoa", "Oxbay"]) {
    harbours.push([id, "reload_1"]);
    if (!["QuebradasCostillas", "KhaelRoa"].includes(id)) harbours.push([id, "reload_2"]);
  }
  for (const [id, reload] of harbours) {
    const began = performance.now();
    g.frame = frame;
    await g.enterSea(id, reload);
    g.frame = () => {}; // time runs only as the test says
    const ms = Math.round(performance.now() - began);
    g.enemies = [];
    g.forts = [];
    const { helm, flagship: f } = g;
    const from = { x: helm.x, z: helm.z };
    const hp = f.hp;
    for (let i = 0; i < 40; i++) g.minds(f, 0, 0.05);
    out.push({ ms, id, reload, mapped: !!g.seaChart?.mapped, points: f.contour.length, keel: f.keel.map((k: any) => +k.y.toFixed(1)), moved: +Math.hypot(helm.x - from.x, helm.z - from.z).toFixed(2), bed: +g.seaChart.depth(from.x, from.z).toFixed(1), aground: helm.aground, lost: hp - f.hp, size: [f.type.length, f.type.beam], widest: +Math.max(...f.contour.map((p: any) => p.across)).toFixed(2), ends: f.contour.filter((p: any) => p.across === 0).map((p: any) => +p.along.toFixed(1)) });
  }
  return out;
});
for (const b of berths) check(`${b.id} ${b.reload}: berthed clear of the shore, with a depth map and a traced hull`, b.mapped && b.points > 10 && b.keel.length === 5 && b.moved < 1, b);

const shore = await page.evaluate(() => {
  const g = (window as any).potc;
  const { helm, flagship: f, seaChart: chart } = g;
  f.invulnerable = false;
  const land = (x: number, z: number) => chart.depth(x, z) >= -10;
  const { minX, maxX, minZ, maxZ } = chart.box;
  // West to east through the middle until the bow is at the shore.
  const z = (minZ + maxZ) / 2;
  let x = minX - 60;
  while (x < maxX && !land(x + f.contour[0].along + 3, z)) x += 0.5;
  const run = (yaw: number, seconds: number) => {
    Object.assign(helm, { x, z, yaw, speed: 8, rotate: 0, sail: 1, deployed: 1 });
    f.hp = f.type.hp;
    let hits = 0;
    let dug = 0;
    let slowest = 8;
    let last = f.hp;
    for (let t = 0; t < seconds; t += 0.05) {
      helm.step(0.05, 0, { angle: yaw, speed: 12 });
      g.minds(f, 0, 0.05);
      if (f.hp < last - 3) hits++;
      last = f.hp;
      slowest = Math.min(slowest, helm.speed);
      if (land(helm.x, helm.z)) dug++;
    }
    return { hits, dug, slowest: +slowest.toFixed(2), speed: +helm.speed.toFixed(2), lost: Math.round(f.type.hp - f.hp), moved: Math.round(Math.hypot(helm.x - x, helm.z - z)) };
  };
  return { ahead: run(Math.PI / 2, 10), along: run(0, 10), other: run(Math.PI, 10) };
});
check("driven at the shore she strikes, loses hull and never gets inland", shore.ahead.hits > 0 && shore.ahead.lost > 15 && shore.ahead.dug === 0 && shore.ahead.slowest < 3, shore);
check("sailing along it she is not held", Math.max(shore.along.moved, shore.other.moved) > 20, shore);

const shoal = await page.evaluate(() => {
  const g = (window as any).potc;
  const { helm, flagship: f, seaChart: chart } = g;
  const sounds: string[] = [];
  const startLoop = g.sound.startLoop.bind(g.sound);
  g.sound.startLoop = (owner: any, name: string, pos: any) => { sounds.push(name); return startLoop(owner, name, pos); };
  const real = chart.depth.bind(chart);
  chart.depth = () => -10.5;
  const over = (perk: boolean) => {
    f.perks = { ...f.perks, SandbankManeuver: perk };
    f.hp = f.type.hp;
    helm.speed = 7;
    for (let t = 0; t < 3; t += 0.05) g.minds(f, 0, 0.05);
    return { lost: f.type.hp - f.hp, speed: helm.speed, aground: helm.aground };
  };
  const plain = over(false);
  const perk = over(true);
  chart.depth = () => -50;
  g.minds(f, 0, 0.05);
  chart.depth = real;
  return { plain, perk, sounds, off: helm.aground, held: g.sound.held.size };
});
check("a shoal grinds at her keel with its own sound, but does not stop her", shoal.plain.lost > 50 && shoal.plain.lost < 125 && shoal.plain.speed === 7 && shoal.sounds.every((s: string) => s === "ship_aground") && shoal.sounds.length === 1 && !shoal.off && shoal.held === 0, shoal);
check("SandbankManeuver spares her", shoal.perk.lost === 0 && shoal.perk.aground, shoal.perk);

const shot = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { helm, flagship: f } = g;
  // Two of the same class, one square into the other's side.
  const other = Object.assign(Object.create(Object.getPrototypeOf(f)), f);
  other.helm = Object.assign(Object.create(Object.getPrototypeOf(helm)), helm);
  Object.assign(helm, { x: 5000, z: 5000, yaw: 0, speed: 10, rotate: 0 });
  const bow = f.contour[0].along;
  const half = Math.max(...f.contour.map((p: any) => p.across));
  Object.assign(other.helm, { x: 5000, z: 5000 + bow + half - 0.3, yaw: Math.PI / 2, speed: 0, rotate: 0 });
  other.perks = {}; f.perks = {};
  f.hp = other.hp = 1000;
  const played: string[] = [];
  g.sound.play = (n: string) => played.push(n);
  const blows: number[] = [];
  let last = f.hp + other.hp;
  for (let t = 0; t < 3; t += 0.05) {
    helm.step(0.05, 0, { angle: 0, speed: 0 });
    other.helm.step(0.05, 0, { angle: 0, speed: 0 });
    g.collideShips([f, other], 0.05);
    if (f.hp + other.hp < last) blows.push(Math.round(last - f.hp - other.hp));
    last = f.hp + other.hp;
  }
  return { blows, played, speeds: [helm.speed, other.helm.speed], hp: [f.hp, other.hp] };
});
check("a ship rammed square in the side at 10 knots: a blow near 200 between the two, not one a frame", shot.blows[0] > 120 && shot.blows[0] <= 200 && shot.blows.length <= 8 && shot.played.includes("coll_ship2ship"), shot);
check("nothing broke", errors.length === 0, errors);
await browser.close();
process.exit(failures ? 1 : 0);

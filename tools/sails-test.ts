import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The sails at sea: full, half and furled, and the foot shaking in the wind. Needs a running dev server.
 *   npx tsx tools/sails-test.ts [folder for pictures] [--show]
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

await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  await g.enterSea("", "", undefined, [{ type: g.shops.randomShip(), x: 90, z: 0, yaw: 0 }]);
  g.helm.x = g.helm.z = g.helm.yaw = 0;
  g.helm.step = () => {};
  g.windBase = null; // no wavering
  g.wind = { angle: 0.3, speed: 12 };
  (window as any).run = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) g.frame(0.05); };
});
for (const [name, order, wanted] of [["full", 1, 1], ["half", 0.5, 0.5], ["furled", 0, 0]] as const) {
  const state = await page.evaluate((order) => {
    const w = window as any;
    const g = w.potc;
    g.helm.sail = order;
    w.run(order === 1 ? 12 : 9);
    g.seaYaw = 0.9;
    w.run(0.1);
    const sails = g.shipModel.sails;
    return { model: g.shops.ship().model, levels: sails.map((s: any) => s.level), out: sails.map((s: any) => s.cloth.out) };
  }, order);
  const right = state.levels.every((l: number, i: number) => state.out[i] === (wanted === 1 || (wanted === 0.5 && l === 1) ? 1 : 0));
  check(`${name}: the right sails are out`, right, state);
  await page.screenshot({ path: `${out}/sails-${name}.png` });
}
const moving = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  g.helm.sail = 1;
  w.run(12);
  const cloth = g.shipModel.sails.filter((s: any) => s.cloth.kind === "square");
  const sail = cloth[0] ?? g.shipModel.sails[0];
  const p = sail.mesh.geometry.getAttribute("position").array;
  const at = (cloth[0] ? 6 * 17 + 16 : 136 + 8) * 3;
  const seen: number[][] = [];
  for (let i = 0; i < 20; i++) { w.run(0.05); seen.push([p[at], p[at + 1], p[at + 2]]); }
  const spread = Math.max(...[0, 1, 2].map((c) => Math.max(...seen.map((s) => s[c])) - Math.min(...seen.map((s) => s[c]))));
  const t = performance.now();
  for (let i = 0; i < 100; i++) g.shipModel.update(1, g.wind, i * 0.05);
  return { spread, ms: (performance.now() - t) / 100, sails: g.shipModel.sails.length };
});
check("the foot of a sail shakes in the wind", moving.spread > 0.1, moving);
check("cheap enough to move every frame", moving.ms < 3, moving.ms);
const swing = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  const model = g.shipModel;
  const yards = model.sails.filter((s: any) => s.yard).map((s: any) => s.yard);
  const ropes = model.ropes;
  const p = ropes.geometry.getAttribute("position");
  // The rope tied to a yard furthest from the mast, and where its end on the yard is.
  const reach = (r: any) => Math.max(...[r.b, r.e].map((e: any) => (yards.some((y: any) => y.toShip === e.toShip) ? Math.hypot(e.at.x, e.at.z) : 0)));
  const tied = [...ropes.ropes].sort((a: any, b: any) => reach(b) - reach(a))[0];
  const long = [...ropes.ropes].sort((a: any, b: any) => b.segments - a.segments)[0];
  const end = () => { const at = yards.some((y: any) => y.toShip === tied.b.toShip) ? tied.first : tied.first + 1 + (tied.segments + 1) * 5; return [p.getX(at), p.getY(at), p.getZ(at)]; };
  const side = (angle: number) => {
    g.wind = { angle: g.helm.yaw + angle, speed: 12 };
    w.run(2);
    return { angles: yards.map((y: any) => +y.angle.toFixed(2)), limits: yards.map((y: any) => [y.limits.minus, y.limits.plus].map((l: number) => +l.toFixed(2))), end: end() };
  };
  const right = side(Math.PI / 2);
  const left = side(-Math.PI / 2);
  const astern = side(0);
  const middle = long.first + 1 + Math.floor(long.segments / 2) * 5;
  const y: number[] = [];
  for (let i = 0; i < 50; i++) { w.run(0.05); y.push(p.getY(middle)); }
  return { right, left, astern, sway: Math.max(...y) - Math.min(...y) };
});
check("the yards turn with a wind on the beam", swing.right.angles.every((a: number, i: number) => a < 0 && Math.abs(a + swing.right.limits[i][0]) < 0.03), swing.right);
check("and the other way with it on the other side", swing.left.angles.every((a: number, i: number) => a > 0 && Math.abs(a - swing.left.limits[i][1]) < 0.03), swing.left.angles);
check("and stand square with it astern", swing.astern.angles.every((a: number) => Math.abs(a) < 0.03), swing.astern.angles);
check("a rope's end goes with its yard", Math.hypot(...swing.right.end.map((v: number, i: number) => v - swing.left.end[i])) > 0.5, [swing.right.end, swing.left.end]);
check("the ropes sway", swing.sway > 0.01, swing.sway);
for (const [name, angle] of [["right", 1.3], ["left", -1.3]] as const) {
  await page.evaluate((angle) => { const w = window as any; w.potc.wind = { angle: w.potc.helm.yaw + angle, speed: 12 }; w.potc.seaYaw = 0.9; w.run(2); }, angle);
  await page.screenshot({ path: `${out}/sails-wind-${name}.png` });
}
check("no page errors", !errors.length, errors);
console.log(failures ? `${failures} FAILED` : "all passed");
await browser.close();
process.exit(failures ? 1 : 0);

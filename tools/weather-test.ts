import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The wind that wavers, the sun's glow and flares, the rainbow, the sky and land in the sea, and the ships' wakes.
 * Needs a running dev server. The pictures go to shots/.
 */
const out = "shots";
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
page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(m.text().slice(0, 400)); });
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

/** Off an island in a chosen weather, the ship under way, and the camera in the test's hands. */
const go = (weather: string, island: string, foes = false) =>
  page.evaluate(async ({ weather, island, foes }) => {
    const w = window as any;
    const g = w.potc;
    if (g.shops.ui.open) g.shops.ui.close();
    g.session.player.path("quest", false).children.delete("story_leavingoxbay");
    const presets = g.session.vm.globals.get("weathers");
    const n = presets.findIndex((p: any) => p.get("id") === weather);
    g.session.vm.globals.set("inextweathernum", n);
    w.frame ??= Object.getPrototypeOf(g).frame;
    delete g.frame;
    await g.enterSea(island, island ? g.shops.island(island).reloads[0].name : "", undefined, foes ? [{ type: g.shops.randomShip(), x: 90, z: 0, yaw: 0 }] : []);
    g.frame = () => {}; // the page's own loop stands still, and the test turns the wheel
    w.run = (seconds: number, step = 0.05) => { for (let t = 0; t < seconds - 1e-6; t += step) w.frame.call(g, step); };
    const { x, y, z } = g.heavens.sun;
    return { n, id: presets[g.session.vm.globals.get("icurweathernum")].get("id"), sun: [x, y, z], angle: g.heavens.settings.angle, flares: g.heavens.flares.length, bow: !!g.heavens.bow, wind: { ...g.windBase } };
  }, { weather, island, foes });
/** One look from a place, in game coordinates. */
const look = (from: number[], at: number[], file?: string) =>
  page.evaluate(({ from, at }) => {
    const w = window as any;
    const g = w.potc;
    g.updateSeaCamera = () => {};
    const { camera } = g;
    camera.position.set(from[0], from[1], -from[2]);
    camera.lookAt(from[0] + at[0], from[1] + at[1], -(from[2] + at[2]));
    camera.updateMatrixWorld();
    const way = camera.getWorldDirection(camera.position.clone());
    for (let i = 0; i < 8; i++) g.updateHeavens(0.05, way);
    g.draw();
    const gl = g.renderer.getContext();
    const px = new Uint8Array(4 * 1280 * 720);
    gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const mean = (x0: number, y0: number, x1: number, y1: number) => {
      const sum = [0, 0, 0];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) sum[c] += px[(y * 1280 + x) * 4 + c];
      return sum.map((s) => Math.round(s / ((x1 - x0) * (y1 - y0))));
    };
    return { middle: mean(600, 330, 680, 390), all: mean(0, 0, 1280, 720), low: mean(400, 60, 880, 200), alpha: g.heavens.alpha, png: g.renderer.domElement.toDataURL("image/png") };
  }, { from, at }).then(async ({ png, ...rest }) => {
    if (file) (await import("node:fs")).writeFileSync(`${out}/${file}.png`, Buffer.from(png.split(",")[1], "base64"));
    return rest;
  });

const day = await go("Blue Sky", "Oxbay", true);
check("the weather asked for", day.id === "Blue Sky", day);
check("eight flares, no rainbow", day.flares === 8 && !day.bow, day);
const wind = await page.evaluate(() => {
  const g = (window as any).potc;
  const seen: number[] = [];
  for (let i = 0; i < 40; i++) { (window as any).run(0.5, 0.25); seen.push(g.wind.speed); }
  return { base: g.windBase.speed, min: Math.min(...seen), max: Math.max(...seen), script: Number(g.session.vm.globals.get("weather").get("Wind.Speed")) === g.wind.speed };
});
check("the wind wavers about what the scripts drew, and the scripts see it", wind.min < wind.base && wind.max > wind.base && wind.max / wind.base < 1.07 && wind.script, wind);

const [sx, sy, sz] = day.sun;
const high = [0, 400, 0];
const sun = await look(high, [sx, sy, sz], "weather-sun");
check("the glow is full on a bare sky", sun.alpha === 1, sun);
const hid = await page.evaluate(() => {
  const g = (window as any).potc;
  const real = g.sunHidden;
  const out: any = {};
  for (const [name, v] of Object.entries({ wall: { solid: true, sails: false }, sail: { solid: false, sails: true } })) {
    g.sunHidden = () => v;
    const way = g.camera.getWorldDirection(g.camera.position.clone());
    for (let i = 0; i < 10; i++) g.updateHeavens(0.05, way);
    out[name] = { alpha: g.heavens.alpha, behind: g.heavens.behind.material.color.r };
  }
  g.sunHidden = real;
  return out;
});
check("behind a wall half the glow is left, tested for depth", hid.wall.alpha === 0 && hid.wall.behind === 0.5, hid);
check("a sail lets a fifth through", Math.abs(hid.sail.alpha - 0.2) < 1e-6, hid);
const shade = await page.evaluate(() => {
  // The eye close under her own canvas, on the far side from the sun; then with the hull or a mast between.
  const g = (window as any).potc;
  const { x, y, z } = g.heavens.sun;
  g.helm.sail = 1;
  (window as any).run(3);
  g.shipModel.group.updateMatrixWorld(true);
  const from = (mesh: any) => {
    mesh.geometry.computeBoundingBox();
    const at = mesh.geometry.boundingBox.getCenter(g.camera.position.clone()).applyMatrix4(mesh.matrixWorld);
    g.camera.position.set(at.x - x * 40, at.y - y * 40, at.z + z * 40);
    return g.sunHidden();
  };
  return { sails: g.shipModel.canvas.some((m: any) => from(m).sails), solids: from(g.shipModel.solids[0]).solid };
});
check("her sails and her hull each hide it", shade.sails && shade.solids, shade);

// The land's stand-in in the water: the same view with it and without.
const place = await page.evaluate(() => {
  const g = (window as any).potc;
  const box = g.shipModel.group.position;
  const inland = Math.hypot(box.x, box.z);
  let model: any = null;
  g.level.children.forEach((c: any) => { if (/_refl$/i.test(c.name)) model = c; });
  return { ship: [box.x, box.z], inland, model: model?.name, layers: model ? model.children[0].layers.mask : 0 };
});
check("the island's own _refl model is there, for the mirror alone", !!place.model && place.layers === 4, place);
const off = [place.ship[0] * 1.15, 25, place.ship[1] * 1.15];
const towards = [-place.ship[0] / place.inland, -0.06, -place.ship[1] / place.inland];
const land = await look(off, towards, "weather-land");
const bare = await page.evaluate(() => {
  const g = (window as any).potc;
  const model = g.level.children.find((c: any) => /_refl$/i.test(c.name));
  const pixels = () => {
    const at = new Uint8Array(4 * 256 * 256);
    g.renderer.readRenderTargetPixels(g.mirror.target, 0, 0, 256, 256, at, 4);
    const all = [at];
    for (const face of [1, 4, 5]) { const more = new Uint8Array(4 * 256 * 256); g.renderer.readRenderTargetPixels(g.mirror.target, 0, 0, 256, 256, more, face); all.push(more); }
    return all;
  };
  g.draw();
  const w = pixels();
  model.visible = false;
  g.draw();
  const o = pixels();
  model.visible = true;
  return w.map((f, i) => f.reduce((n, v, k) => n + (Math.abs(v - o[i][k]) > 8 ? 1 : 0), 0));
});
check("the land is mirrored", bare.some((n) => n > 1000), { bare, land });

// Her wake.
await page.evaluate(() => {
  const g = (window as any).potc;
  const { helm } = g;
  Object.assign(helm, { x: 3000, z: 3000, yaw: 0, speed: 12 });
  helm.step = (dt: number) => { helm.z += 6 * dt; };
  g.wakes.clear();
  (window as any).run(20);
});
const wake = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = g.wakes.of(g.shipModel);
  return { n: w.nodes.length, widest: Math.max(...w.nodes.map((x: any) => x.width)), x: g.helm.x, z: g.helm.z };
});
check("she leaves a wake of three-metre stretches for twenty seconds", wake.n > 35 && wake.n <= 42 && wake.widest > 20, wake);
const from = [wake.x + 30, 45, wake.z - 120];
const foamy = await look(from, [-30, -45, 60], "weather-wake");
const calm = await page.evaluate(() => (window as any).potc.wakes.clear());
void calm;
const flat = await look(from, [-30, -45, 60]);
const lift = foamy.middle.reduce((s, v, i) => s + v - flat.middle[i], 0);
check("and it shows on the water", lift > 6, { foamy: foamy.middle, flat: flat.middle });

const evening = await go("Evening After Rain", "");
check("the rainbow after the evening's rain, under a turned sky", evening.bow && Math.abs(evening.angle - 3.2) < 1e-6, evening);
const bow = await look([0, 20, 0], [608 - 1200, 330, 1368 + 530], "weather-rainbow");
const without = await page.evaluate(() => { (window as any).potc.heavens.bow.visible = false; });
void without;
const plain = await look([0, 20, 0], [608 - 1200, 330, 1368 + 530]);
check("which is seen", bow.all.some((v, i) => v > plain.all[i]), { bow, plain });
await look([0, 60, 0], evening.sun, "weather-evening-sun");
const storm = await go("Day Storm", "");
if (storm.id === "Day Storm") {
  const turned = await page.evaluate(() => { const g = (window as any).potc; const a = g.heavens.angle; (window as any).run(5, 0.1); return { a, b: g.heavens.angle }; });
  check("a storm's sky turns", turned.b - turned.a > 0.015 && turned.b - turned.a < 0.045, turned);
  check("with no glow", !storm.flares && !(await page.evaluate(() => (window as any).potc.heavens.front)), storm);
} else check("a day storm", false, storm);

const cost = await go("Blue Sky", "Oxbay", true).then(() => page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const gl = g.renderer.getContext();
  const px = new Uint8Array(4);
  const time = () => { const t = performance.now(); for (let i = 0; i < 60; i++) g.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return (performance.now() - t) / 60; };
  time();
  const all = time();
  const render = g.mirror.render;
  g.mirror.render = () => {};
  const without = time();
  g.mirror.render = render;
  return { all, without };
}));
console.log("a frame in ms, and without the mirror", cost);
check("no errors", errors.length === 0, errors.slice(0, 5));
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

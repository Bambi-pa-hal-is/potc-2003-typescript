import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Sails the world map in headless Chrome and checks what reaches the screen, not what the numbers say:
 * whether each drawn model's bow points where its ship goes, for the player and for ships spawned while
 * the player faces every way. Needs a running dev server.
 */
const show = process.argv.includes("--show"); // a real window at a pace you can follow
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist"] : ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const linger = (ms: number) => (show ? page.waitForTimeout(ms) : Promise.resolve());
await fakePointerLock(page);
let bad = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
  if (!ok) bad++;
};
const errors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 120000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
await page.waitForTimeout(2000);

// Out of the port as a player does: the game starts beside the sea door, so close the menu and press E.
await page.evaluate(() => {
  const g = (window as any).potc;
  g.shops.ui.close();
  // Leaving Oxbay the first time is the invasion, which tools/quest-sea-test.ts follows.
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
});
await page.waitForTimeout(600);
const door = await page.evaluate(() => (window as any).potc.status.prompt);
console.log("at the door:", door);
await page.keyboard.press("KeyE");
const left = await page
  .waitForFunction(() => (window as any).potc.helm && !(window as any).potc.loading && !(window as any).potc.fade, undefined, { timeout: 40000 })
  .then(() => true)
  .catch(() => false);
const report = await page.evaluate(() => {
  const g = (window as any).potc;
  return { helm: !!g.helm, loading: g.loading, fade: g.fade, location: g.location?.id, message: g.status.message };
});
console.log("left port:", left, JSON.stringify(report));
if (!left) {
  await page.screenshot({ path: path.join(out, "map-00-stuck.png") });
  console.log("errors:", errors.join("\n") || "none");
  await browser.close();
  process.exit(1);
}

check("Oxbay coastal waters load the shipped island foam map", await page.evaluate(() => {
  const g = (window as any).potc;
  return g.location?.id === "Oxbay" && g.sea?.material.uniforms.hasShoreMap.value &&
    g.shoreMap?.texture.image.width > 0;
}));

// A quiet map in open water: only the ships this test puts there. E at sea opens it, as it does for a player.
await page.evaluate(() => {
  const g = (window as any).potc;
  g.generator.update = () => null;
  g.stormGenerator.update = () => null;
});
await page.keyboard.press("KeyM");
// The loading picture has to go too: it draws over the map, so a map behind it looks like a hang.
const mapped = await page
  .waitForFunction(() => (window as any).potc.mapShip && !(window as any).potc.loading && !(window as any).potc.fade, undefined, { timeout: 40000 })
  .then(() => true)
  .catch(() => false);
await page.screenshot({ path: path.join(out, "map-00-after-loading.png") });
console.log("reached the map:", mapped, JSON.stringify(await page.evaluate(() => ({ map: !!(window as any).potc.mapShip, fade: (window as any).potc.fade }))));
if (!mapped) {
  console.log("errors:", errors.join("\n") || "none");
  await browser.close();
  process.exit(1);
}
// Land shows only if it is double-sided, as its objects' flags say: culled, an island is a blank shape.
const sides = await page.evaluate(() => {
  const g = (window as any).potc;
  let total = 0;
  let open = 0;
  g.level.traverse((o: any) => {
    if (!o.isMesh || o.geometry.index?.count < 100000) return; // only the islands are this big
    for (const group of o.geometry.groups) {
      total += group.count;
      if (o.material[group.materialIndex].side === 2) open += group.count; // THREE.DoubleSide
    }
  });
  return { total, open };
});
// A few coincident twins are culled on purpose, and that must stay a few.
check("nearly all the land is double-sided", sides.total > 0 && sides.open / sides.total > 0.9, JSON.stringify(sides));
// WdmIslands: Oxbay has been stood in, so its town is marked, with the nation's flag the scripts gave it.
const marks = await page.evaluate(() => {
  const g = (window as any).potc;
  // Town labels show only from below heightViewLabel, as WdmIslands has it.
  const pitch = g.seaPitch;
  const from = (p: number) => {
    g.seaPitch = p;
    for (let i = 0; i < 20; i++) g.frame(0.05);
    return g.overlayView(0).hud.labels;
  };
  const above = from(1.4).find((l: any) => l.icon && l.text === "Oxbay")?.alpha ?? 0;
  const labels = from(0);
  g.seaPitch = pitch;
  return { above, island: labels.some((l: any) => l.text === "Oxbay" && !l.icon), town: labels.find((l: any) => l.icon && l.text === "Oxbay"), seen: g.shops.mapSeen, counter: !!g.mapCounter, compass: !!g.mapCompass };
});
check("the calendar and compass are up", marks.counter && marks.compass);
check("the island and its opened town are labelled", marks.island && !!marks.town && marks.town.alpha > 0.5 && marks.above === 0, JSON.stringify(marks).slice(0, 300));
await page.evaluate(() => {
  const g = (window as any).potc;
  g.mapShip.x = 0;
  g.mapShip.z = 150;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(out, "map-01-start.png") });

const hold = async (keys: Record<string, boolean>, ms: number) => {
  await page.evaluate((k) => Object.assign((window as any).potc.input, k), keys);
  await page.waitForTimeout(ms);
  await page.evaluate((k) => {
    for (const key of Object.keys(k)) (window as any).potc.input[key] = false;
  }, keys);
};

/** Where a model's +z axis points in game coordinates, from the matrix the renderer really uses. */
const bowOf = `(model) => {
  model.updateWorldMatrix(true, false);
  const m = model.matrixWorld.elements;
  return [m[8], -m[10]]; // display space mirrors z
}`;

const playerStep = async () => {
  const take = () => page.evaluate((src) => {
    const g = (window as any).potc;
    const bow = eval(src)(g.mapModel);
    return { x: g.mapShip.x, z: g.mapShip.z, yaw: g.mapShip.yaw, speed: g.mapShip.speed, bow };
  }, bowOf);
  const a = await take();
  await page.waitForTimeout(800);
  const b = await take();
  const mx = b.x - a.x;
  const mz = b.z - a.z;
  return { ...b, agreement: (mx * b.bow[0] + mz * b.bow[1]) / (Math.hypot(mx, mz) * Math.hypot(b.bow[0], b.bow[1]) || 1) };
};

await hold({ forward: true }, 300);
await page.waitForTimeout(2000);
const straight = await playerStep();
check("player sails bow first", straight.agreement > 0.98, `agreement ${straight.agreement.toFixed(3)} speed ${straight.speed.toFixed(1)}`);
await page.screenshot({ path: path.join(out, "map-02-sailing.png") });

const before = straight.yaw;
await hold({ right: true }, 1500);
const after = await playerStep();
check("D turns to starboard", after.yaw > before, `yaw ${before.toFixed(2)} -> ${after.yaw.toFixed(2)}`);
check("player sails bow first after turning", after.agreement > 0.9, `agreement ${after.agreement.toFixed(3)}`);
await hold({ backward: true }, 1500);

// The bug only showed for ships spawned while the player faced away from +z, so spawn one per quadrant.
const world = await page.evaluate(() => {
  const g = (window as any).potc;
  const me = g.mapShip;
  me.collide();
  me.x = 0;
  me.z = 150;
  const Ship = me.constructor;
  const goal = g.mapIslands[0];
  const spots = [
    [45, 20, 2.5, "follow", 3, 0.5],
    [-45, 20, 0.4, "follow", 1, 2.2],
    [30, -40, 4, "merchant", 0, 3.1],
    [-30, -40, 1.2, "merchant", 2, -2.4],
  ] as const;
  for (const [dx, dz, yaw, kind, nation, playerYaw] of spots) {
    me.yaw = playerYaw;
    g.mapView.place(me);
    // The scripts roll for each encounter, and a roll can come up empty: try until this one comes.
    const had = g.encounters.length;
    for (let i = 0; i < 40 && g.encounters.length === had; i++) g.addEncounter({ kind, ship: new Ship(me.x + dx, me.z + dz, yaw), life: 600, goal, nation, fadeIn: 1, fade: 1 });
  }
  return g.encounters.length;
});
check("ships added", world === 4, String(world));

const watch = () => page.evaluate((src) => {
  const g = (window as any).potc;
  return g.encounters.map(({ e, view }: any) => {
    const bow = eval(src)(view.model);
    return { kind: e.kind, x: e.ship.x, z: e.ship.z, speed: e.ship.speed, bow, visible: view.model.visible };
  });
}, bowOf);

let last = await watch();
const scores: number[][] = last.map(() => []);
for (let i = 0; i < 4; i++) {
  await page.waitForTimeout(700);
  const now = await watch();
  now.forEach((n: any, k: number) => {
    const p = last[k];
    const mx = n.x - p.x;
    const mz = n.z - p.z;
    if (n.speed > 5 && Math.hypot(mx, mz) > 0.5) scores[k].push((mx * n.bow[0] + mz * n.bow[1]) / (Math.hypot(mx, mz) * Math.hypot(n.bow[0], n.bow[1])));
  });
  last = now;
}
scores.forEach((list, k) => {
  const worst = Math.min(...list);
  check(`${last[k].kind} ${k} sails bow first`, list.length > 0 && worst > 0.75, `worst ${worst.toFixed(2)} over ${list.length} samples`);
});
await page.screenshot({ path: path.join(out, "map-03-ships.png") });
await page.screenshot({ path: path.join(out, "map-04-closeup.png"), clip: { x: 340, y: 110, width: 600, height: 500 } });
await linger(3000);

// Sailing off the map must land at sea cleanly, in the nation's colours, with the sea scene back.
// A hunter may have caught the player already, which starts the same fight on its own.
const sails = await page.evaluate(async () => {
  const g = (window as any).potc;
  if (g.mapShip && !g.loading) await g.engage(g.encounters[1].e);
  while (g.loading) await new Promise((done) => setTimeout(done, 100));
  return { helm: !!g.helm, enemies: g.enemies.length, mapped: !!g.mapShip, pitch: g.seaPitch };
});
check("an encounter leads to a sea fight", sails.helm && sails.enemies >= 1 && !sails.mapped, JSON.stringify(sails));
await linger(3000);
// Two hulls driven together in the real game loop: damage, a blow you can see, and no sailing through.
const before2 = await page.evaluate(() => {
  const g = (window as any).potc;
  const me = g.flagship;
  const foe = g.enemies[0].war;
  // The foe's type is random. A small one sinks and leaves g.enemies, and a huge one can sink the player.
  (window as any).foe = foe;
  (window as any).me = me;
  foe.helm.yaw = me.helm.yaw + Math.PI;
  foe.helm.x = me.helm.x + Math.sin(me.helm.yaw) * 90;
  foe.helm.z = me.helm.z + Math.cos(me.helm.yaw) * 90;
  me.helm.speed = 12;
  foe.helm.speed = 12;
  return { me: me.hp, foe: foe.hp };
});
await page.waitForFunction(
  (hp) => {
    const g = (window as any).potc;
    return g.flagship.hp < hp;
  },
  before2.me,
  { timeout: 30000 },
).catch(() => {});
await linger(4000);
const rammed = await page.evaluate(() => {
  const g = (window as any).potc;
  const me = (window as any).me;
  const foe = (window as any).foe;
  return { me: me.hp, foe: foe.hp, gap: Math.hypot(me.helm.x - foe.helm.x, me.helm.z - foe.helm.z), least: me.type.length + foe.type.beam };
});
// The blow is shared by weight, so a far heavier ship can feel nothing. One of them must.
check("ships collide and take hull damage", rammed.me < before2.me || rammed.foe < before2.foe, `hull ${before2.me.toFixed(0)} -> ${rammed.me.toFixed(0)}, foe ${before2.foe.toFixed(0)} -> ${rammed.foe.toFixed(0)}`);
check("hulls do not pass through each other", rammed.gap > Math.min(rammed.least * 0.5, 4), `centres ${rammed.gap.toFixed(1)} m apart`);
await page.screenshot({ path: path.join(out, "map-05-rammed.png") });
await linger(3000);

// A storm: the hull has to ride the swell, and the swell has to hide the water behind it.
await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enterSea(null, "", { x: 0, z: 0, yaw: 0.8, originX: 0, originZ: 0 }, [], true);
});
await page.waitForFunction(() => (window as any).potc.helm && !(window as any).potc.loading && !(window as any).potc.fade, undefined, { timeout: 40000 });
const rode = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.thunderIn = 1e9; // no lightning in the pictures
  g.seaPitch = 0.02;
  let low = Infinity;
  let high = -Infinity;
  let worst = 0;
  const start = performance.now();
  while (performance.now() - start < 6000) {
    await new Promise((done) => requestAnimationFrame(done));
    const y = g.shipModel.group.position.y;
    low = Math.min(low, y);
    high = Math.max(high, y);
    worst = Math.max(worst, Math.abs(y - g.sea.waves.sample(g.helm.x, g.helm.z).y));
  }
  return { rise: high - low, worst, storm: g.stormy };
});
check("the ship rides the storm's swell", rode.storm && rode.rise > 1.5 && rode.worst < 2, `rises ${rode.rise.toFixed(1)} m, at most ${rode.worst.toFixed(2)} m off the water`);
await page.screenshot({ path: path.join(out, "map-06-storm.png") });
await linger(6000);

console.log("pointer lock requests blocked:", await page.evaluate(() => (window as any).lockRequests));
if (errors.length) console.log("errors:", errors.slice(0, 5).join("\n"));
await browser.close();
console.log(bad || errors.length ? "FAILED" : "all ok");
process.exit(bad || errors.length ? 1 : 0);

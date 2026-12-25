import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Lizards, rats, the eagle, flies round the lamps, the splash of someone who drops into the sea and the streak of a
 * swung blade. Needs a running dev server.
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
await page.evaluate(() => {
  const w = window as any;
  w.potc.shops.ui.close();
  /** Puts the camera at a place in the game's own coordinates, looking at another. */
  w.look = (eye: number[], at: number[]) => {
    w.potc.updateCamera = () => {
      w.potc.camera.position.set(eye[0], eye[1], -eye[2]);
      w.potc.camera.lookAt(at[0], at[1], -at[2]);
    };
  };
});

/** Goes there with every die falling the animals' way. */
const visit = (place: string, hour: number, lucky = true) =>
  page.evaluate(
    async ([place, hour, lucky]) => {
      const g = (window as any).potc;
      delete g.updateCamera;
      g.session.vm.entry("SetCurrentTime", [hour, 0]);
      const release = g.releaseWildlife;
      g.releaseWildlife = async function (type: string) {
        const random = Math.random;
        if (lucky) Math.random = () => 0.3;
        const done = release.call(this, type); // the dice are thrown before it first waits
        Math.random = random;
        await done;
      };
      await g.enter(place, "reload", "reload1");
      g.releaseWildlife = release;
      const w = g.wildlife;
      const names = w.bodies.map((b: any) => b.character.group.name);
      return {
        at: g.location.id,
        lizards: names.filter((n: string) => n === "lizard").length,
        rats: names.filter((n: string) => n === "rat").length,
        eagle: !!w.eagle,
        lamps: w.flies.length,
        lampLocators: g.locators.filter((l: any) => ["lamp", "fonar"].includes(l.groupName.toLowerCase())).length,
        night: g.night,
      };
    },
    [place, hour, lucky] as const,
  );
const shot = async (file: string) => {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${file}.png` });
};
/** From a metre or so off, on the side with the clearest view of an animal. */
const lookAtAnimal = async (name: string, away: number, file: string) => {
  await page.waitForTimeout(1200); // the loading picture fades
  const at = await page.evaluate(
    async ([name, away]) => {
      const w = window as any;
      const g = w.potc;
      const three = await import(performance.getEntriesByType("resource").map((r) => r.name).find((n) => /deps\/three\.js/.test(n))!);
      const body = g.wildlife.bodies.find((b: any) => b.character.group.name === name);
      const p = body.character.group.position;
      const target = new three.Vector3(p.x, p.y + 0.1, p.z);
      let best = { clear: -1, dir: new three.Vector3() };
      for (let a = 0; a < 16; a++) {
        const dir = new three.Vector3(Math.cos((a * Math.PI) / 8), 0.6, Math.sin((a * Math.PI) / 8)).normalize();
        const clear = Math.min(30, ...new three.Raycaster(target, dir, 0.1, 30).intersectObjects(g.colliders, false).map((h: any) => h.distance));
        if (clear > best.clear) best = { clear, dir };
      }
      const e = target.clone().addScaledVector(best.dir, Math.min(away, best.clear * 0.9));
      w.look([e.x, e.y, e.z], [target.x, target.y, target.z]);
      return [p.x, p.y, p.z].map((v: number) => +v.toFixed(2));
    },
    [name, away] as const,
  );
  await shot(file);
  return at;
};
/** The animals run about for a while, the player among them, and none leaves the floor. */
const runAbout = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    const { bodies } = g.wildlife;
    const start = bodies.map((b: any) => ({ ...b.animal.pos }));
    const p = bodies[0].animal.pos;
    const eye = { x: p.x, y: p.y, z: p.z };
    const clips = new Set<string>();
    let lost = 0;
    const steps = 400;
    const t = performance.now();
    for (let i = 0; i < steps; i++) {
      // Someone treads on each of them in turn.
      const near = bodies[Math.floor(i / 10) % bodies.length].animal.pos;
      g.wildlife.update(0.05, { ...near }, eye);
      for (const b of bodies) {
        clips.add(b.animal.pose.clip);
        if (g.mesh.findNode(b.animal.pos).node < 0 || !Number.isFinite(b.character.group.position.y)) lost++;
      }
    }
    const ms = (performance.now() - t) / steps;
    const moved = bodies.filter((b: any, i: number) => Math.hypot(b.animal.pos.x - start[i].x, b.animal.pos.z - start[i].z) > 0.3).length;
    return { bodies: bodies.length, moved, lost, clips: [...clips].sort(), msPerFrame: +ms.toFixed(2) };
  });

const jungle = await visit("Oxbay_jungle_01", 12);
check("the jungle by day has eight lizards and an eagle", jungle.lizards === 8 && jungle.eagle, jungle);
check("a lizard is there to see", true, await lookAtAnimal("lizard", 1.2, "animal-lizard"));
const lizards = await runAbout();
check("lizards dart from the player's feet and keep to the ground", lizards.moved > 0 && lizards.lost === 0, lizards);
const eagle = await page.evaluate(() => {
  const w = window as any;
  const p = w.potc.wildlife.eagle.character.group.position;
  w.look([p.x - 5, p.y - 4, p.z - 5], [p.x, p.y, p.z]);
  return [p.x, p.y, p.z];
});
await shot("animal-eagle");
check("the eagle is in the air", eagle.every(Number.isFinite), eagle);
const dark = await visit("Oxbay_jungle_01", 23);
check("no eagle by night", !dark.eagle && dark.lizards === 8, dark);

const cave = await visit("Oxbay_cave", 12);
check("a cave has its rats, sixteen or more", cave.rats >= 16 && cave.rats <= 32, cave);
check("a rat is there to see", true, await lookAtAnimal("rat", 0.9, "animal-rat"));
const rats = await runAbout();
check("the rats run, panic and eat, on the floor", rats.moved > 5 && rats.lost === 0 && rats.clips.includes("panic_run") && rats.clips.includes("idle"), rats);
check("and cost little", rats.msPerFrame < 8, rats.msPerFrame);

const town = await visit("Redmond_town_01", 23);
check("each street lamp has its flies by night", town.night && town.lamps === town.lampLocators, town);
if (town.lamps) {
  await page.waitForTimeout(1200);
  const flies = await page.evaluate(() => {
    const w = window as any;
    const f = w.potc.wildlife.flies.reduce((a: any, b: any) => ((b.flies.length > a.flies.length ? b : a)));
    w.look([f.x + 1.5, f.y - 0.3, f.z + 1.5], [f.x, f.y, f.z]);
    return new Promise((r) => setTimeout(() => r({ flies: f.sprites.length, drawn: w.potc.particles.batches.get("LocEfx/firefly.tga/false/false/4/true/false")?.count }), 500));
  });
  await shot("animal-flies");
  check("and they are drawn", (flies as any).drawn > 0, flies);
}

const port = await visit("Oxbay_port", 12);
await page.waitForTimeout(1200);
const splash = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const sounds: string[] = [];
  const play = g.sound.play;
  g.sound.play = function (name: string, ...rest: any[]) {
    sounds.push(name);
    return play.call(this, name, ...rest);
  };
  // The deepest floor under the sea, and a fall into it.
  const p = g.mesh.ptc;
  let deep = -1;
  for (let t = 0; t < p.triangleCount; t++) if (deep < 0 || g.mesh.centre(t).y < g.mesh.centre(deep).y) deep = t;
  const c = g.mesh.centre(deep);
  const surface = g.player.water.sample(c.x, c.z).y;
  g.player.place(g.mesh, c, 0);
  Object.assign(g.player.pos, { y: surface + 1.5 });
  g.player.air = true;
  g.player.vy = -1;
  g.player.airTime = 0;
  w.look([c.x + 2.5, surface + 1.2, c.z + 2.5], [c.x, surface + 0.4, c.z]);
  let most = 0;
  let drawn = 0;
  for (let i = 0; i < 40 && !g.bodySplashes.length; i++) g.frame(0.02);
  for (let i = 0; i < 8; i++) {
    g.frame(0.03);
    most = Math.max(most, g.bodySplashes.length);
    drawn = Math.max(drawn, g.particles.batches.get("LocEfx/chrsplprt.tga/false/false/1/false/false")?.count ?? 0);
  }
  g.sound.play = play;
  const { frame } = g;
  g.frame = () => frame.call(g, 0); // held for the picture
  return { depth: surface - c.y, most, drawn, heard: sounds.includes("jump_water") };
});
await shot("animal-splash");
await page.evaluate(() => {
  const g = (window as any).potc;
  delete g.frame;
});
check("someone who drops into the sea splashes once, and is heard", splash.most === 1 && splash.drawn === 64 && splash.heard, { port: port.at, ...splash });
const over = await page.evaluate(() => {
  const g = (window as any).potc;
  for (let i = 0; i < 80; i++) g.frame(0.05);
  return { left: g.bodySplashes.length, others: g.particles.others.size - g.wildlife.flies.length };
});
check("and it is over in a second", over.left === 0 && over.others === 0, over);

await page.evaluate(() => delete (window as any).potc.updateCamera);
await visit("Oxbay_port", 12);
await page.waitForTimeout(1200);
const swing = await page.evaluate(() => {
  const w = window as any;
  const g = w.potc;
  if (!g.player.fighting) g.toggleFight();
  for (let i = 0; i < 60; i++) g.frame(0.03);
  const { x, y, z } = g.player.pos;
  const yaw = g.player.bodyYaw;
  w.look([x + Math.sin(yaw) * 2.4, y + 1.5, z + Math.cos(yaw) * 2.4], [x, y + 1.2, z]);
  g.cameraGap = 3; // the body is hidden when the camera is close, as in first person
  const trail = () => g.bladeTrails.get(g.character)?.mesh;
  const before = !!trail()?.visible;
  g.attack();
  let widest = 0;
  let seen = 0;
  let frames = 0;
  const { frame } = g;
  for (; frames < 80; frames++) {
    g.frame(0.016);
    if (trail()?.visible) {
      seen++;
      const p = trail().geometry.getAttribute("position");
      const n = trail().geometry.drawRange.count / 3;
      const width = Math.hypot(p.getX(1) - p.getX(n), p.getY(1) - p.getY(n), p.getZ(1) - p.getZ(n));
      widest = Math.max(widest, width);
      if (width > 0.8) break;
    }
  }
  g.frame = () => frame.call(g, 0);
  const p = trail()?.geometry.getAttribute("position");
  return { before, seen, widest: +widest.toFixed(2), edge: p && +Math.hypot(p.getX(0) - p.getX(1), p.getY(0) - p.getY(1), p.getZ(0) - p.getZ(1)).toFixed(2), clip: g.character.animator.actionName };
});
await shot("animal-blade");
check("a swung blade leaves a streak, and a held one none", !swing.before && swing.seen > 0 && swing.widest > 0.5, swing);
const still = await page.evaluate(() => {
  const g = (window as any).potc;
  delete g.frame;
  for (let i = 0; i < 150; i++) g.frame(0.03);
  return { swinging: !!g.bladeTrails.get(g.character)?.mesh.visible, trails: g.bladeTrails.size };
});
check("the streak goes out with the swing", !still.swinging, still);

check("no page or script errors", errors.length === 0, errors.slice(0, 5));
console.log(failures ? `${failures} failed` : "all passed");
await browser.close();
process.exit(failures ? 1 : 0);

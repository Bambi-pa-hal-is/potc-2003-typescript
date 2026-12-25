import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * What a place on land shows by itself: smoke, hearths, candles, torches and the waterfall's mist, as many as the place
 * has locators for. Needs a running dev server.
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
await page.evaluate(async () => {
  const w = window as any;
  w.potc.shops.ui.close();
  // The copy the page runs: after an edit the dev server serves it under another address, and a plain import is a second one.
  const loaded = performance.getEntriesByType("resource").map((r) => r.name).find((n) => n.includes("/src/engine/particles.ts")) ?? "/src/engine/particles.ts";
  w.presets = (await import(loaded)).PRESETS;
});

/** Goes there at an hour, and counts the systems by name and the place's locators by group. */
const visit = (place: string, hour: number) =>
  page.evaluate(
    async ([place, hour]) => {
      const w = window as any;
      const g = w.potc;
      g.session.vm.entry("SetCurrentTime", [hour, 0]);
      await g.enter(place, "reload", "reload1");
      const count = (names: string[]) => names.reduce((m: any, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }), {});
      const systems = count((g.particles?.systems ?? []).map((s: any) => Object.entries(w.presets).find(([, p]) => p === s.preset)?.[0]));
      const groups = count(g.locators.map((l: any) => l.groupName.toLowerCase()));
      return { at: g.location.id, systems, groups, night: g.night };
    },
    [place, hour] as const,
  );
/** Lets it burn a while, then looks at the first of a kind from nearby. */
const look = async (kind: string, away: number, up: number, file: string): Promise<unknown[]> => {
  await page.waitForTimeout(1200); // the loading picture fades
  const drawn = await page.evaluate(
    async ([kind, away, up]) => {
      const w = window as any;
      const g = w.potc;
      for (let t = 0; t < 12; t += 0.05) g.particles.update(0.05);
      const s = g.particles.systems.find((x: any) => x.preset === w.presets[kind]);
      if (!s) return [];
      // From the side with the clearest view: the walls the player walks into are what the ray meets.
      const three = await import(performance.getEntriesByType("resource").map((r) => r.name).find((n) => /deps\/three\.js/.test(n))!);
      const target = new three.Vector3(s.x, s.y + 0.15, s.z);
      let best = { clear: -1, dir: new three.Vector3(1, 0, 0) };
      for (let a = 0; a < 24; a++) {
        const dir = new three.Vector3(Math.cos((a * Math.PI) / 12) * away, up, Math.sin((a * Math.PI) / 12) * away).normalize();
        const ray = new three.Raycaster(target, dir, 0.05, 30);
        const clear = Math.min(30, ...ray.intersectObjects(g.colliders, false).map((h: any) => h.distance));
        if (clear > best.clear) best = { clear, dir };
      }
      const eye = target.clone().addScaledVector(best.dir, Math.min(Math.hypot(away, up), best.clear * 0.9));
      g.updateCamera = () => {
        g.camera.position.set(eye.x, eye.y, -eye.z);
        g.camera.lookAt(target.x, target.y, -target.z);
      };
      return [...g.particles.batches.values()].filter((b: any) => b.mesh.visible).map((b: any) => [b.mesh.name, b.count]);
    },
    [kind, away, up] as const,
  );
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${file}.png` });
  await page.evaluate(() => delete (window as any).potc.updateCamera);
  return drawn;
};

let drawn: unknown[];
const church = await visit("Redmond_church", 12);
check("a church's candles all burn", church.systems.candle > 0 && church.systems.candle === church.groups.candles_p, church);
drawn = await look("candle", 1.2, 0.2, "land-candles");
check("and are drawn", drawn.length > 0, drawn);

const tavern = await visit("Redmond_tavern", 21);
check("a tavern's hearth burns", tavern.systems.fire === (tavern.groups.heaters_p ?? 0) + (tavern.groups.fire ?? 0) && tavern.systems.fire > 0, tavern);
drawn = await look("fire", 3, 0.5, "land-hearth");
check("and is drawn", drawn.length > 0, drawn);

const mine = await visit("Oxbay_mine", 12);
check("torches burn underground by day", mine.systems.torch > 0 && mine.systems.torch === mine.groups.torchlightes_p, mine);
drawn = await look("torch", 1.5, 0.2, "land-torch");
check("and are drawn", drawn.length > 0, drawn);

const chimneys: number[] = [];
for (let i = 0; i < 4; i++) chimneys.push((await visit("Douwesen_town", 12)).systems.smoke ?? 0);
check("a town's chimneys smoke, about three in ten", chimneys.some((n) => n > 0) && chimneys.every((n) => n < 13), chimneys);
drawn = await look("smoke", 12, 0, "land-chimney");
check("the chimney's smoke is drawn", drawn.length > 0, drawn);

const noon = await visit("QC_town", 12);
const late = await visit("QC_town", 23);
check("street torches burn only at night", !noon.systems.torch && late.systems.torch === late.groups.torchlightes_o_p, { noon: noon.systems, late: late.systems, night: late.night });

const falls = await visit("Douwesen_town_exit", 12);
check("the waterfall mists", falls.systems.waterfog === 2, falls.systems);
drawn = await look("waterfog", 14, 3, "land-waterfog");
check("the mist is drawn", drawn.length > 0, drawn);

const alcove = await visit("Treasure_Alcove", 12);
check("the alcove's lights rise", alcove.systems.stars === 6, alcove.systems);
drawn = await look("stars", 6, 1, "land-stars");
check("the stars' light is drawn", drawn.length > 0, drawn);

check("no page or script errors", errors.length === 0, errors.slice(0, 5));
console.log(failures ? `${failures} failed` : "all passed");
await browser.close();
process.exit(failures ? 1 : 0);

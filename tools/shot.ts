import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Drives the running dev server in headless Chrome and captures what it renders. */
const show = process.argv.includes("--show"); // a real window to watch
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`);
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("requestfailed", (r) => errors.push(`failed: ${r.url()}`));
const missing = new Set<string>();
page.on("response", (r) => {
  if (r.status() === 404) missing.add(decodeURIComponent(r.url().replace(/^.*\/game\//, "")));
});

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 120000 });
console.log("overlay:", await page.textContent("#overlay-text"));

await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
await page.waitForTimeout(3000);

const state = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    if (!g) return null;
    const p = g.player;
    return {
      location: g.status.location,
      locations: g.locationCount,
      pos: [p.pos.x, p.pos.y, p.pos.z].map((v: number) => +v.toFixed(2)),
      node: p.node,
      yaw: +p.viewYaw.toFixed(2),
      action: g.character?.animator.actionName,
      prompt: g.status.prompt,
      colliders: g.debug.colliders,
    };
  });

console.log(JSON.stringify(await state()));
await page.screenshot({ path: path.join(out, "01-start.png") });

const keyed = async (input: Record<string, boolean>, ms: number) => {
  await page.evaluate((i) => Object.assign((window as any).potc.input, i), input);
  await page.waitForTimeout(ms);
  await page.evaluate(
    (i) => {
      const g = (window as any).potc;
      for (const k of Object.keys(i)) g.input[k] = false;
    },
    input,
  );
};

await keyed({ forward: true }, 2500);
console.log(JSON.stringify(await state()));
await page.screenshot({ path: path.join(out, "02-running.png") });

await page.evaluate(() => {
  const g = (window as any).potc;
  g.input.lookX = 300;
  g.input.lookY = -80;
});
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(out, "03-turned.png") });

await page.evaluate(() => [1, 2, 3].forEach(() => (window as any).potc.zoomCamera(-300)));
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(out, "04-first-person.png") });
await page.evaluate(() => (window as any).potc.zoomCamera(300));

// Walk to the town gate and use it through the same path the E key takes.
const door = await page.evaluate(async () => {
  const g = (window as any).potc;
  const before = g.status.location;
  await g.enter("Oxbay_port", "reload", "reload1");
  await new Promise((r) => setTimeout(r, 800));
  const prompt = g.status.prompt;
  await g.interact();
  await new Promise((r) => setTimeout(r, 1500));
  return { before, prompt, after: g.status.location, id: g.location.id, node: g.player.node };
});
console.log("door:", JSON.stringify(door));
await page.screenshot({ path: path.join(out, "05-through-door.png") });

if (process.argv.includes("--sweep")) {
  const sweep = await page.evaluate(async () => {
    const g = (window as any).potc;
    const bad: string[] = [];
    let ok = 0;
    // Each time of day has its own models, walk patches and baked lighting.
    for (const hour of [13, 1, 19, 6]) {
      for (const id of g.locationIds) {
        try {
          g.session.vm.entry("SetCurrentTime", [hour, 0]);
          g.pullDate();
          await g.enter(id, "reload", "");
          if (g.player.node < 0) bad.push(`${id} at ${hour}: not on walk mesh`);
          else ok++;
        } catch (e) {
          bad.push(`${id} at ${hour}: ${(e as Error).message}`);
        }
      }
    }
    return { ok, bad };
  });
  console.log(`sweep: ${sweep.ok} loaded, ${sweep.bad.length} failed`);
  for (const line of sweep.bad.slice(0, 40)) console.log(`  ${line}`);
}

const models = [...missing].filter((m) => /.(gm|ptc|tx)$/i.test(m));
if (models.length) console.log(`missing models and textures (${models.length}):`, models.slice(0, 30));
if (missing.size) console.log(`404s (${missing.size}):`, [...missing].slice(0, 12));
console.log(errors.length ? `console (${errors.length}):\n${[...new Set(errors)].slice(0, 15).join("\n")}` : "console clean");
await browser.close();

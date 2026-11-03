import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Stands in a location and photographs it, to compare ground and backdrops with the real game. */
const out = process.argv[2] ?? "shots";
const places = process.argv.slice(3);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
page.on("pageerror", (e) => console.log("pageerror:", e.message.slice(0, 300)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) console.log("console:", m.text().slice(0, 300));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => (window as any).potc?.shops?.ui?.open, undefined, { timeout: 120000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());
for (const place of places.length ? places : ["Oxbay_town:reload:reload1"]) {
  const [id, group = "reload", name] = place.split(":");
  await page.evaluate(
    async ([i, g, n]) => {
      const game = (window as any).potc;
      await game.enter(i, g, n ?? game.table.get(i.toLowerCase()).reloads[0].name);
      game.player.pitch = 0.3; // look at the ground, not the sky
    },
    [id, group, name],
  );
  await page.waitForFunction(() => !(window as any).potc.loading && !(window as any).potc.fade, undefined, { timeout: 40000 });
  // A fourth part names a draw level: stand on the walk mesh by the model drawn there, and face it.
  const level = Number(place.split(":")[3]);
  if (level) {
    const seen = await page.evaluate((order) => {
      const g = (window as any).potc;
      let found: any = null;
      g.level.traverse((o: any) => {
        if (o.isMesh && o.renderOrder === order) found = o;
      });
      if (!found) return null;
      found.geometry.computeBoundingBox();
      const { min, max } = found.geometry.boundingBox;
      const at = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
      const yaw = Math.atan2(at.x - g.player.pos.x, at.z - g.player.pos.z);
      // Back along the line to the player, to where the walk mesh still reaches.
      for (const back of [6, 10, 15, 20, 30, 40]) {
        const d = Math.hypot(at.x - g.player.pos.x, at.z - g.player.pos.z) || 1;
        const k = back / d;
        const spot = { x: at.x + (g.player.pos.x - at.x) * k, y: at.y + 2, z: at.z + (g.player.pos.z - at.z) * k };
        try {
          g.player.place(g.mesh, spot, yaw);
          g.player.viewYaw = g.player.bodyYaw = yaw;
          g.player.pitch = 0.15;
          return { at, back, player: g.player.pos };
        } catch {
          continue;
        }
      }
      return { at, back: 0, player: g.player.pos };
    }, level);
    console.log(id, "level", level, JSON.stringify(seen));
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, `ground-${id}${level ? `-${level}` : ""}.png`) });
  console.log(id, "done");
}
await browser.close();

import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** The same places at each time of day, with the weather, lighting and lights the scripts choose for it. */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
const missing = new Set<string>();
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("response", (r) => {
  if (r.status() === 404) missing.add(decodeURIComponent(r.url().replace(/^.*\/game\//, "")));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());

const places: [string, string, string, string][] = [
  ["town", "Oxbay_town", "reload", "reload1"],
  ["port", "Oxbay_port", "reload", "reload2_back"],
  ["inside", "Oxbay_store", "reload", "reload1"],
];
for (const [label, hour] of [["morning", 6], ["day", 13], ["evening", 19], ["night", 1]] as const) {
  for (const [name, id, group, locator] of places) {
    const info = await page.evaluate(
      async ([h, where, g, l]) => {
        const game = (window as any).potc;
        game.session.vm.entry("SetCurrentTime", [h, 0]);
        game.frame(0.016);
        await game.enter(where, g, l);
        return { lighting: game.lightingName, night: game.night, date: game.mapDate.text, people: game.debug.people, lights: game.lights.length };
      },
      [hour, id, group, locator] as [number, string, string, string],
    );
    await page.waitForTimeout(2600);
    await page.screenshot({ path: path.join(out, `time-${label}-${name}.png`) });
    console.log(label, name, JSON.stringify(info));
  }
}
console.log("missing", [...missing].slice(0, 30));
console.log("errors", errors.slice(0, 10));
await browser.close();
process.exit(errors.length ? 1 : 0);

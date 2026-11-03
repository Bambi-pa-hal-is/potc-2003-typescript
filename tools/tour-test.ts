import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Walks the guided tour headless, checking every stop sets up without errors. Needs a running dev server. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text());
  if (m.type() === "warning" && m.text().startsWith("tour")) errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
await page.goto("http://127.0.0.1:5180/?tour");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
const panel = () => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.textContent?.startsWith("Stop "))?.textContent ?? "");
let bad = 0;
for (let stop = 1; ; stop++) {
  const ready = await page
    .waitForFunction((n) => [...document.querySelectorAll("div")].some((d) => d.textContent?.startsWith(`Stop ${n} of`) && d.textContent.includes("Page Down")), stop, { timeout: 90000 })
    .then(() => true)
    .catch(() => false);
  const text = await panel();
  const where = await page.evaluate(() => { const g = (window as any).potc; return g.mapShip ? "map" : g.helm ? "sea" : g.location?.id; });
  console.log(`${ready ? "ok  " : "FAIL"} ${text.slice(0, 70)} [${where}]`);
  if (!ready) bad++;
  if (ready && stop === 4) {
    const strike = await page.evaluate(() => {
      const g = (window as any).potc;
      if (!g.lightning) return false;
      g.lightning.next = 0;
      g.updateLightning(0);
      return g.lightning.bolt.visible && g.lightning.flash.visible &&
        g.lightning.columns === 4 && g.lightning.bolt.material.map.repeat.x === 0.25;
    });
    console.log(strike ? "ok   storm draws the shipped lightning atlas and glow" : "FAIL storm lightning did not start");
    if (!strike) bad++;
  }
  if (!ready || /of (\d+)/.exec(text)?.[1] === String(stop)) {
    if (text.startsWith(`Stop ${stop} of ${stop}`) || !ready) break;
  }
  await page.waitForTimeout(1500);
  if (ready && stop === 3) {
    const foam = await page.evaluate(() => {
      const g = (window as any).potc;
      const sides = [...g.foams.values()].flatMap((entry: any) => entry.sides);
      return sides.length > 0 && sides.every((side: any) =>
        !side.mesh.material.depthTest && side.mesh.material.uniforms.sceneDepth.value);
    });
    console.log(foam ? "ok   bow foam tests world depth without testing sea depth" : "FAIL bow foam depth setup");
    if (!foam) bad++;
  }
  await page.keyboard.press("PageDown");
}
console.log("errors:", errors.join("\n") || "none");
await browser.close();
process.exit(bad || errors.length ? 1 : 0);

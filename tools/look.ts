import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * A look at one thing: npx tsx tools/look.ts out.png "async (g) => { ... }". The function runs in the page with the game,
 * past the menu, and what it returns is printed. Then the screenshot is taken.
 */
const [file, script, waitMs] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/404/.test(m.text())) console.log("error:", m.text().slice(0, 300));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());
await page.waitForTimeout(300);
console.log(JSON.stringify(await page.evaluate(`(${script})(window.potc)`)));
await page.waitForTimeout(Number(waitMs ?? 2500));
await page.screenshot({ path: path.resolve(file) });
await browser.close();

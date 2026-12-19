import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** F2, character, Abilities: the list of the game's 35 perks shows, scrolls, and a free point buys one. */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
  if (!ok) failures++;
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 120000 });
await page.waitForFunction(() => (window as any).potc?.shops?.ui.open, undefined, { timeout: 30000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());
await page.evaluate(() => (window as any).potc.newGame());
await page.waitForTimeout(3000);

const state = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    const ui = g.shops.ui;
    const list = ui.textList("PERKSWINDOW");
    const chr = g.session.player;
    return {
      groups: list?.groups.length ?? 0,
      first: list?.first,
      sel: list?.sel,
      names: list?.groups.slice(0, 3),
      current: ui.current,
      free: chr.get("perks.FreePoints"),
      owned: [...(chr.path("perks.list", false)?.children.keys() ?? [])],
      icons: ["PERK_ICON_0", "PERK_ICON_4"].map((n) => !!ui.node(n)?.use),
      scroller: ui.scrollers.get("scroll"),
    };
  });
const press = async (command: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.evaluate((c) => {
      const ui = (window as any).potc.shops.ui;
      ui.command(ui.current, c);
    }, command);
    await page.waitForTimeout(120);
  }
};

await page.evaluate(() => (window as any).potc.shops.openMenuScreen("abilityview"));
await page.waitForTimeout(800);
const first = await state();
check("the list has every perk, named", first.groups === 35 && first.names[0] === "Basic Defense", first);
check("five rows have their icons", first.icons.every(Boolean), first.icons);
await page.screenshot({ path: `${out}/abilities-01-list.png` });

await press("downstep", 7);
const scrolled = await state();
check("down scrolls the list and moves the roller", scrolled.sel === 7 && scrolled.first === 3 && scrolled.scroller > 0, scrolled);

await press("upstep", 7);
await press("activate");
await page.waitForTimeout(400);
const described = await state();
check("activating a perk opens its description", described.current === "CANCEL_BUTTON", described);
await page.screenshot({ path: `${out}/abilities-02-describe.png` });

await page.evaluate(() => {
  const ui = (window as any).potc.shops.ui;
  ui.select("OK_BUTTON");
  ui.command("OK_BUTTON", "activate");
});
await page.waitForTimeout(500);
const bought = await state();
check("Ok spends the free point and gives the perk", bought.free === "0" && bought.owned.includes("basicdefense"), bought);
check("the list is back", bought.current === "PERKSWINDOW", bought.current);
await page.screenshot({ path: `${out}/abilities-03-bought.png` });

console.log(errors.length ? `errors:\n${[...new Set(errors)].join("\n")}` : "no page errors");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

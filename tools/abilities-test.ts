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
check("down scrolls the list and moves the roller", scrolled.sel === 7 && scrolled.first === 3 && Math.abs(scrolled.scroller - 7 / 34) < 0.001, scrolled);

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

// The same with the real mouse. The screen is 640x480 in a 4:3 box in the middle of the page; a row is 68 of it.
const spot = (node: string, dx: number, dy: number) =>
  page.evaluate(([name, x, y]) => {
    const p = (window as any).potc.shops.ui.node(name).value("position").split(",").map(Number);
    return [p[0] + (x as number), p[1] + (y as number)];
  }, [node, dx, dy] as const);
// Screen place to canvas place, by asking the renderer's own hit test where the scroller's corners lie.
const k = 720 / 540;
const at = async (node: string, dx: number, dy: number): Promise<[number, number]> => {
  const [x, y] = await spot(node, dx, dy);
  return [640 + (x - 320) * k, 360 + (y - 240) * k];
};
const move = async (p: [number, number]) => {
  await page.mouse.move(...p);
  await page.waitForTimeout(150);
};
await move(await at("PERKSWINDOW", 200, 2 * 68 + 10));
const hovered = await state();
check("the mouse over a row chooses it", hovered.sel === 2 && hovered.first === 0, [hovered.sel, hovered.first]);
await page.mouse.wheel(0, 300);
await page.waitForTimeout(200);
const wheeled = await state();
check("the wheel scrolls, and the row under the mouse stays chosen", wheeled.first === 3 && wheeled.sel === 5, [wheeled.sel, wheeled.first]);
await page.mouse.wheel(0, 9000);
await page.waitForTimeout(200);
check("down to the end", (await state()).first === 30, (await state()).first);
await page.screenshot({ path: `${out}/abilities-04-end.png` });
await page.mouse.wheel(0, -9000);
await page.waitForTimeout(200);
check("and back", (await state()).first === 0);

await move(await at("SCROLL", 10, 10));
await page.mouse.down();
await move(await at("SCROLL", 10, 221));
const half = await state();
await move(await at("SCROLL", -200, 440));
const low = await state();
await page.mouse.up();
await page.waitForTimeout(200);
const dropped = await state();
check("the roller drags", half.sel >= 16 && half.sel <= 18 && low.sel === 34, [half.sel, low.sel, low.scroller]);
check("letting go of it opens nothing", dropped.current === "PERKSWINDOW" && !errors.length, dropped.current);

await page.mouse.wheel(0, -9000);
await page.mouse.click(...(await at("PERKSWINDOW", 200, -10))); // the top of the first row's light
await page.waitForTimeout(300);
const shown = await page.evaluate(() => {
  const ui = (window as any).potc.shops.ui;
  return { current: ui.current, name: ui.root.get("strings.PerkName"), first: ui.textList("PERKSWINDOW").groups[0] };
});
check("a click opens the row it is on, with its name", shown.current === "CANCEL_BUTTON" && shown.name === shown.first, shown);
await page.screenshot({ path: `${out}/abilities-05-mouse.png` });
await page.mouse.click(...(await at("PERKSWINDOW", 200, 4 * 68 - 40)));
await page.waitForTimeout(200);
check("the list behind the description is out of reach", (await state()).current === "CANCEL_BUTTON");
await page.mouse.click(...(await at("CANCEL_BUTTON", 100, 15)));
await page.waitForTimeout(300);
check("Cancel goes back to the list", (await state()).current === "PERKSWINDOW");

console.log(errors.length ? `errors:\n${[...new Set(errors)].join("\n")}` : "no page errors");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

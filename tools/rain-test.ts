import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Rain falls in the street and at sea, and not under a roof, however the place is reached. Needs a running dev server. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

await page.evaluate(() => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  const vm = g.session.vm;
  const rainy = vm.globals.get("weathers").findIndex((w: any) => Number(w.get("Rain.NumDrops")) > 0 && !Number(w.get("Storm")));
  if (rainy < 0) throw new Error("no rainy weather");
  (window as any).look = () => ({
    wet: Number(vm.globals.get("rain").get("NumDrops")) > 0,
    rain: !!g.rain,
    pass: g.rain ? (g.rain.group.parent === g.afterSea ? "sea" : "land") : "",
  });
  (window as any).goRainy = () => vm.globals.set("inextweathernum", rainy);
});
const go = (id: string, travel = false) =>
  page.evaluate(async ([id, travel]) => {
    const g = (window as any).potc;
    (window as any).goRainy();
    if (travel) {
      const vm = g.session.vm;
      vm.call("PlayerFastTravel", [Number(vm.call("FindLoadedLocation", [])), id]);
      for (let i = 0; i < 300 && (g.loading || g.location?.id.toLowerCase() !== String(id).toLowerCase()); i++) await new Promise((r) => setTimeout(r, 100));
    } else await g.enter(id, "reload", "reload1");
    return { at: g.location?.id, ...(window as any).look() };
  }, [id, travel] as const);

const port = await go("Oxbay_port");
check("it rains in the port, over the sea", port.wet && port.rain && port.pass === "sea", port);
const yard = await go("Oxbay_shipyard");
check("not in the shipyard, though the weather is wet", yard.wet && !yard.rain, yard);
const town = await go("Oxbay_town");
check("it rains in the town again", town.rain, town);
const tavern = await go("Oxbay_tavern");
check("not in the tavern", tavern.wet && !tavern.rain, tavern);
await go("Oxbay_town");
const quick = await go("Oxbay_shipyard", true);
check("nor in the shipyard by fast travel", /shipyard/i.test(quick.at) && quick.wet && !quick.rain, quick);
const sea = await page.evaluate(async () => {
  const g = (window as any).potc;
  (window as any).goRainy();
  await g.enterSea("Oxbay", "reload_1");
  return (window as any).look();
});
check("it rains at sea", sea.rain && sea.pass === "sea", sea);
const map = await page.evaluate(async () => {
  (window as any).goRainy();
  await (window as any).potc.enterMap();
  return (window as any).look();
});
check("not on the world map", !map.rain, map);

console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

/**
 * The map on M in the real game: the location from above, the player, the doors, and the way the story goes.
 * Loads side-by-side checkpoints for real story states. Needs maps/ (npm run maps) and sbs-checkpoints/.
 * usage: npx tsx tools/landmap-test.ts   Pictures go to shots/map-*.png.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

const root = path.resolve(import.meta.dirname, "..");
const url = "http://127.0.0.1:5193/";
const shots = path.join(root, "shots");
mkdirSync(shots, { recursive: true });
const server = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "--port", "5193", "--strictPort", "--logLevel", "warn"], { cwd: root, stdio: "inherit" });
for (let i = 0; !(await fetch(`${url}maps/none.png`).then(() => true, () => false)); i++) {
  if (i > 60 || server.exitCode !== null) throw new Error("the server did not start");
  await new Promise((r) => setTimeout(r, 500));
}
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--mute-audio"],
});

/** What the open map shows. */
const shown = () => {
  const q = (s: string) => [...document.querySelectorAll<HTMLElement>(`#landmap ${s}`)];
  const at = (e?: HTMLElement) => (e ? [parseFloat(e.style.left), parseFloat(e.style.top)] : null);
  return {
    open: !document.querySelector<HTMLElement>("#landmap")!.hidden,
    title: q(".title span")[0]?.textContent,
    task: q(".task")[0]?.textContent,
    way: q(".way")[0]?.textContent,
    doors: q(".door .label").map((e) => e.textContent),
    next: q(".door.next .label").map((e) => e.textContent),
    here: q(".door.here .label").map((e) => e.textContent),
    you: at(q(".you:not([hidden])")[0]),
    goal: at(q(".goal:not([hidden])")[0]),
    picture: q(".sheet")[0]?.style.backgroundImage ?? "",
    locked: !!document.pointerLockElement,
    menu: !!(window as any).potc.shops.ui.open,
  };
};

async function run(step: string, more?: (page: import("playwright-core").Page) => Promise<void>): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await fakePointerLock(page);
  await page.goto(url, { waitUntil: "commit", timeout: 60000 });
  await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 120000 });
  await page.waitForFunction(() => (window as any).potc?.shops?.ui, undefined, { timeout: 60000 });
  await page.evaluate(async (d) => {
    const g = (window as any).potc;
    g.shops.ui.close();
    await g.shops.store.write({ name: "map-test", describe: "map-test", time: "", size: d.length }, d);
    await g.loadGame("map-test");
    document.querySelector("#view")!.requestPointerLock();
  }, readFileSync(path.join(root, "sbs-checkpoints", `step-${step}`, "port.json"), "utf8"));
  await page.waitForFunction(() => (window as any).potc.landMap() && !(window as any).potc.status.dialog, undefined, { timeout: 60000 });
  await page.waitForTimeout(700);
  await page.keyboard.press("KeyM");
  await page.waitForTimeout(900);
  const s = await page.evaluate(shown);
  check(`${step}: M opens the map`, s.open && s.picture.includes("/maps/") && !s.locked && !s.menu, { title: s.title, picture: s.picture });
  check(`${step}: the player is on it`, !!s.you, s.you);
  check(`${step}: doors`, s.doors.length > 0, s.doors.join(", "));
  check(`${step}: task and way`, !!s.task && (s.next.length > 0 || !!s.goal), `${s.task} | ${s.way} | goal ${s.goal}`);
  await page.screenshot({ path: path.join(shots, `map-${step}.png`) });
  await more?.(page);
  check(`${step}: no errors`, !errors.length, errors);
  await page.close();
}

try {
  await Promise.all([
    run("02", async (page) => {
      const before = await page.evaluate(shown);
      await page.keyboard.down("KeyW");
      await page.waitForTimeout(700);
      await page.keyboard.up("KeyW");
      const walked = await page.evaluate(shown);
      check("walking moves the arrow", JSON.stringify(before.you) !== JSON.stringify(walked.you), [before.you, walked.you]);
      await page.evaluate(() => document.querySelector<HTMLElement>("#landmap .door:not(.sea) .dot")!.click());
      await page.waitForTimeout(500);
      const inside = await page.evaluate(shown);
      check("a click on a door shows the place behind it", inside.title !== before.title && !inside.you, inside.title);
      await page.screenshot({ path: path.join(shots, "map-inside.png") });
      await page.click("#landmap .left", { button: "right" });
      await page.waitForTimeout(500);
      const back = await page.evaluate(shown);
      check("right click on a town shows its island", back.title === "Oxbay" && back.picture.includes("island_oxbay") && back.here.length === 1, [back.doors, back.here]);
      await page.screenshot({ path: path.join(shots, "map-island.png") });
      await page.mouse.click(1270, 700, { button: "right" }); // off the map, too
      await page.waitForTimeout(500);
      const world = await page.evaluate(shown);
      check("again shows the world", world.picture.includes("world") && world.doors.length === 8, [world.title, world.doors, world.here, world.next]);
      await page.screenshot({ path: path.join(shots, "map-world.png") });
      await page.click("#landmap .left", { button: "right" });
      await page.waitForTimeout(300);
      check("the world is the last", (await page.evaluate(shown)).title === world.title);
      const enter = async (label: string) => {
        await page.evaluate((l) => [...document.querySelectorAll<HTMLElement>("#landmap .door .label")].find((e) => e.textContent === l)!.click(), label);
        await page.waitForTimeout(500);
        return page.evaluate(shown);
      };
      const redmond = await enter("Redmond");
      check("a click on an island zooms into it", redmond.picture.includes("island_redmond") && !redmond.here.length, redmond.doors);
      await page.screenshot({ path: path.join(shots, "map-redmond.png") });
      const port = await enter("Redmond Port");
      check("and on its port into that", port.picture.includes("redmond_port") && !port.you, port.doors);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(700);
      const closed = await page.evaluate(shown);
      check("Esc closes it without the menu", !closed.open && !closed.menu && closed.locked, closed);
      await page.keyboard.press("KeyM");
      await page.waitForTimeout(300);
      const again = await page.evaluate(shown);
      await page.keyboard.press("KeyM");
      await page.waitForTimeout(500);
      const shut = await page.evaluate(shown);
      check("M opens it again and closes it", again.open && !shut.open && shut.locked && !shut.menu);
    }),
    run("05-arrived", async (page) => {
      const titles: unknown[] = [];
      for (let i = 0; i < 3; i++) {
        await page.click("#landmap .right", { button: "right" });
        await page.waitForTimeout(400);
        titles.push((await page.evaluate(shown)).picture.match(/maps\/(.*)\.webp/)?.[1]);
      }
      check("a room, its street, its island, the world", JSON.stringify(titles) === '["oxbay_town","island_oxbay","world"]', titles);
    }),
    run("36-arrived"),
  ]);
} finally {
  await browser.close();
  server.kill();
}
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);

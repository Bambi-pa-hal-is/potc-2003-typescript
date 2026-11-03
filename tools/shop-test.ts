import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The item grids and leaving screens, through the real page: clicks at real pixels on the real canvas, the wheel
 * and keys. Unit tests pass list indices straight in, so they cannot tell if a click lands on the wrong tile.
 */
const show = process.argv.includes("--show"); // a real window to watch
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => (window as any).potc?.shops?.ui?.open, undefined, { timeout: 120000 });

let bad = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${JSON.stringify(detail)}`);
  if (!ok) bad++;
};

// The game opens on the main menu, and at the start there is nothing behind it for E to go back to.
await page.waitForTimeout(500);
await page.keyboard.press("KeyE");
await page.waitForTimeout(300);
check("E does not close the main menu", await page.evaluate(() => (window as any).potc.shops.ui.open));
await page.evaluate(() => (window as any).potc.shops.ui.close());
await page.waitForTimeout(400);
const list = (node: string) =>
  page.evaluate((n) => {
    const ui = (window as any).potc.shops.ui;
    return { open: ui.open, current: Number(ui.root.get(`${n}.current`)), top: ui.gridTop(n), size: Number(ui.root.get(`${n}.ListSize`)) };
  }, node);

// Where tiles land at 1280x720.
const tile = (index: number) => {
  // The first tile's middle is read off the drawn screen, so a wrong sum in the hit test cannot agree with it.
  const firstX = 268;
  const firstY = 133;
  const step = 83;
  return { x: firstX + (index % 10) * step, y: firstY + Math.floor(index / 10) * step };
};

await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.shops.openStore(2);
});
await page.waitForFunction(() => (window as any).potc.shops.ui.open, undefined, { timeout: 15000 });
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(out, "shop-01-store.png") });

for (const index of [3, 7, 14, 19, 0]) {
  const { x, y } = tile(index);
  await page.mouse.click(x, y);
  await page.waitForTimeout(150);
  const now = await list("scrollitems");
  check(`a click at tile ${index} selects it`, now.current === index, now.current);
}
const edge = tile(0);
await page.mouse.click(edge.x - 60, edge.y - 60); // above and left of every tile
await page.waitForTimeout(150);
check("a click outside the tiles selects nothing", (await list("scrollitems")).current === 0);

await page.mouse.move(640, 130);
await page.mouse.wheel(0, 120);
await page.waitForTimeout(250);
const wheeled = await list("scrollitems");
check("the wheel moves down a row", wheeled.top === 10 && wheeled.current === 10, wheeled);
await page.mouse.click(tile(0).x, tile(0).y);
await page.waitForTimeout(150);
check("a click after scrolling counts from the row on show", (await list("scrollitems")).current === 10);

await page.keyboard.press("KeyE");
await page.waitForFunction(() => !(window as any).potc.shops.ui.open, undefined, { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(400);
const after = await page.evaluate(() => ({ open: (window as any).potc.shops.ui.open, locked: document.pointerLockElement?.id ?? null }));
check("E leaves the shop and takes the mouse back", !after.open && after.locked === "view", after);

// Held down, as when walking up and pressing E: the first press opens, and its repeats must not shut it.
await page.evaluate(async () => {
  await (window as any).potc.shops.openStore(2);
});
await page.waitForFunction(() => (window as any).potc.shops.ui.open, undefined, { timeout: 15000 });
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", repeat: true })));
await page.waitForTimeout(200);
check("a held E does not shut the shop", await page.evaluate(() => (window as any).potc.shops.ui.open));
await page.keyboard.press("KeyE");
await page.waitForFunction(() => !(window as any).potc.shops.ui.open, undefined, { timeout: 5000 }).catch(() => {});

// A conversation, the same way.
const talked = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_town", "reload", "reload1");
  const p = g.people.find((q: any) => !q.dead && /Citizen/.test(q.def.type) && q.def.attrs.has("dialog.filename"));
  if (p.walker) {
    p.walker.walking = false;
    p.walker.wait = 1e6;
  }
  const { x, y, z } = p.pos;
  g.player.place(g.mesh, { x: x + 1.2, y, z }, -Math.PI / 2);
  g.frame(0.016);
  await g.talk(g.nearbyPerson);
  return !!g.status.dialog;
});
await page.waitForTimeout(400);
await page.keyboard.press("KeyE");
await page.waitForTimeout(500);
const ended = await page.evaluate(() => ({ dialog: !!(window as any).potc.status.dialog, locked: document.pointerLockElement?.id ?? null }));
check("E ends a conversation and takes the mouse back", talked && !ended.dialog && ended.locked === "view", ended);

// A real chest in a real location: walk up, E to open, loot by click, E, E.
const chest = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Conceicao_tavern_upstairs", "reload", g.table.get("conceicao_tavern_upstairs").reloads[0].name);
  const box = g.locators.find((l: any) => l.groupName.toLowerCase() === "box");
  if (!box) return { box: null, location: g.location.id };
  g.player.place(g.mesh, { x: box.matrix[12] + 0.6, y: box.matrix[13], z: box.matrix[14] }, 0);
  g.frame(0.016);
  return { box: box.name, location: g.location.id, prompt: g.status.prompt };
});
check("that room has a chest", !!chest.box, chest.location);
if (chest.box) {
  check("a chest offers to open", chest.prompt === "E  Open", chest.prompt);
  await page.keyboard.press("KeyE");
  await page.waitForFunction(() => (window as any).potc.shops.ui.open, undefined, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(400);
  check("E opens it", await page.evaluate(() => (window as any).potc.shops.ui.boxOpen));
  await page.screenshot({ path: path.join(out, "shop-02-chest.png") });
  // Loot is random. An empty chest leaves on the first E, and another would open it again.
  for (let i = 0; i < 3 && (await page.evaluate(() => (window as any).potc.shops.ui.open)); i++) {
    await page.keyboard.press("KeyE");
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(300);
  const left = await page.evaluate(() => ({ open: (window as any).potc.shops.ui.open, locked: document.pointerLockElement?.id ?? null }));
  check("E takes everything and leaves with the mouse back", !left.open && left.locked === "view", left);
}

// Something lying on the ground in a real location: the prompt, E, and it is in the bag and off the ground.
const ground = await page.evaluate(async () => {
  const g = (window as any).potc;
  const roll = Math.random;
  Math.random = () => 0; // what lies there is a random roll, and some rolls leave nothing
  await g.enter("Conceicao_town", "reload", g.table.get("conceicao_town").reloads[0].name);
  Math.random = roll;
  const item = g.groundItems[0];
  if (!item) return null;
  g.player.place(g.mesh, { x: item.x + 0.5, y: item.y, z: item.z }, 0);
  g.frame(0.016);
  return { count: g.groundItems.length, prompt: g.status.prompt, drawn: !!item.object, near: !!g.nearbyItem };
});
check("a location has an item lying in it", !!ground, ground);
if (ground) {
  check("it offers to be picked up", ground.prompt === "E  Pick up", ground);
  check("its model is on show", ground.drawn);
  await page.keyboard.press("KeyE");
  await page.waitForTimeout(400);
  const taken = await page.evaluate(() => ({ left: (window as any).potc.groundItems.length, message: (window as any).potc.status.message }));
  check("E picks it up", taken.left === ground.count - 1 && /^You've got/.test(taken.message ?? ""), taken);
}

// A painted shirt, if tools/export-shirts.ts has made them: the image goes on, and white takes it off again.
const worn = await page.evaluate(async () => {
  const g = (window as any).potc;
  const base = () => g.character.body[0].material[0].uniforms.base.value;
  const before = base();
  await g.setShirt("red");
  const painted = base();
  await g.setShirt(null);
  return { changed: painted !== before, image: painted.image?.width, back: base() === before };
});
check("a shirt goes on and comes off", worn.changed && worn.back, worn);

if (errors.length) console.log("errors:", errors.slice(0, 5).join("\n"));
await browser.close();
console.log(bad || errors.length ? "FAILED" : "all ok");
process.exit(bad || errors.length ? 1 : 0);

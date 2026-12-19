import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The sea's command menu, worked with the keys as a player does: Enter, the arrows and Esc. Sails, the charge, the
 * map, SailTo after a ship and the Turn180 perk. Needs a running dev server.
 */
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
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text().slice(0, 300));
});
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
// On land first: LICommandsActivate in Oxbay, fast travel and a potion.
await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  await g.enter("Oxbay_town", "reload", "reload1");
});
await page.waitForTimeout(800);
const landMenu = () => page.evaluate(() => (window as any).potc.commands.icons.map((i: any) => i.note));
await page.keyboard.press("Enter");
await page.waitForTimeout(100);
let row = await landMenu();
check("Enter on land brings up FastTravel", row.includes("FastTravel") && row.at(-1) === "Cancel", row);
await page.keyboard.press("Enter");
await page.waitForTimeout(100);
row = await landMenu();
check("which lists the town's places", row.length > 2, row);
const place = await page.evaluate(() => (window as any).potc.commands.icons[0].next?.location);
await page.keyboard.press("Enter");
await page.waitForFunction(() => !(window as any).potc.loading, undefined, { timeout: 60000 });
await page.waitForTimeout(1500);
const arrived = await page.evaluate(() => (window as any).potc.location?.id);
check("and takes the player there", !!place && arrived?.toLowerCase() === String(place).toLowerCase(), { place, arrived });
const before = await page.evaluate(() => {
  const g = (window as any).potc;
  g.session.player.set("items.potion1", "1");
  g.fighter.hp = 10;
  return g.fighter.hp;
});
await page.keyboard.press("Enter");
await page.waitForTimeout(100);
row = await landMenu();
const at = row.indexOf("UseItem");
for (let i = 0; i < at; i++) await page.keyboard.press("ArrowRight");
await page.keyboard.press("Enter");
await page.waitForTimeout(100);
await page.keyboard.press("Enter");
await page.waitForTimeout(3000);
const healed = await page.evaluate(() => ({ hp: (window as any).potc.fighter.hp, left: (window as any).potc.session.player.get("items.potion1") }));
check("a potion from UseItem heals over a few seconds", at >= 0 && healed.hp > before + 10 && healed.left !== "1", { at, before, healed });

await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  // Open sea, with one ship far off to sail for.
  const type = g.shops.randomShip();
  await g.enterSea(null, "", { x: 0, z: 0, yaw: 0, originX: 0, originZ: 0 }, [{ type, x: 900, z: 900, sails: "parus_england.tga" }]);
});
await page.waitForFunction(() => (window as any).potc.helm && !(window as any).potc.loading, undefined, { timeout: 60000 });
await page.waitForTimeout(500);
const menu = () => page.evaluate(() => {
  const g = (window as any).potc;
  return { open: g.commands.open, stage: g.commands.stage, index: g.commands.index, notes: g.commands.icons.map((i: any) => i.note), hud: !!g.overlayView(0).hud.commands };
});
const press = async (key: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(60);
  }
};
/** Moves along the row to the icon with this note. */
const pick = async (note: string) => {
  const m = await menu();
  const at = m.notes.indexOf(note);
  await press("ArrowRight", Math.max(0, at - m.index));
  return at;
};

await page.evaluate(() => { (window as any).potc.helm.sail = 1; });
await press("q");
await page.waitForFunction(() => document.querySelector("#ui.active") && !document.pointerLockElement);
check("Q opens the sea menu and releases the cursor", (await menu()).stage === "ship");
const clickIcon = async (slot: number) => page.mouse.click((48 + slot * 68) * 2, 432 * 1.5);
await clickIcon(0);
const mouseRow = await menu();
const sails = mouseRow.notes.indexOf("Sails");
check("clicking the ship opens its command row", mouseRow.stage === "commands" && sails >= 0, mouseRow);
if (sails >= 0) {
  const slot = Math.min(4, sails);
  if (sails > 4) await press("ArrowRight", sails);
  await page.mouse.move((48 + slot * 68) * 2, 432 * 1.5);
  check("hover highlights the Sails icon", (await menu()).index === sails);
  await clickIcon(slot);
  check("clicking Sails opens its settings", (await menu()).stage === "speed");
  await clickIcon(0);
  await page.waitForFunction(() => document.pointerLockElement === document.querySelector("#view"));
  check("clicking a setting furls the sails and restores pointer lock",
    !(await menu()).open && await page.evaluate(() => (window as any).potc.helm.sail === 0));
}
await press("q");
await press("Escape");
await page.waitForFunction(() => !!document.pointerLockElement);
check("Esc closes the mouse menu and restores pointer lock", !(await menu()).open);

await press("Enter");
let m = await menu();
check("Enter brings up the player's ship", m.open && m.stage === "ship" && m.hud, m);
await press("Enter");
m = await menu();
check("and then her commands, Cancel last", m.stage === "commands" && m.notes.at(-1) === "Cancel" && m.notes.includes("Sails"), m.notes);
await page.screenshot({ path: `${out}/commands.png` });

await pick("Sails");
await press("Enter");
m = await menu();
check("Sails gives the three settings", m.stage === "speed" && m.notes.length === 4, m);
await press("Enter");
const sail = await page.evaluate(() => (window as any).potc.helm.sail);
check("the first furls them, and the menu goes", sail === 0 && !(await menu()).open, sail);

await press("Enter");
await press("Enter");
await pick("Reload");
await press("Enter");
await press("ArrowRight"); // grapes
await press("Enter");
const charge = await page.evaluate(() => (window as any).potc.flagship.charge.name);
check("Reload, then the second charge, loads grapes", /grape/i.test(charge), charge);

await press("Enter");
await press("Escape");
m = await menu();
check("Esc puts it away", !m.open, m);

const target = await page.evaluate(() => (window as any).potc.enemies.length);
if (target) {
  await press("Enter");
  await press("Enter");
  await pick("SailTo");
  await press("Enter");
  await page.waitForTimeout(300);
  const pointer = await page.evaluate(() => { const p = (window as any).potc.shipPointer; return p ? { visible: p.visible, name: p.userData.name, y: p.position.y } : null; });
  check("the ship being chosen has the pointer over her", !!pointer?.visible && pointer.y > 10, pointer);
  await page.screenshot({ path: `${out}/pointer.png` });
  await press("Enter");
  const steering = await page.evaluate(() => {
    const g = (window as any).potc;
    // She was hove to a moment ago: from a standstill she comes round slowly.
    for (let i = 0; i < 600; i++) g.frame(0.05);
    const t = g.enemies[0].war.helm;
    const bearing = Math.atan2(t.x - g.helm.x, t.z - g.helm.z);
    const off = Math.abs(Math.atan2(Math.sin(bearing - g.helm.yaw), Math.cos(bearing - g.helm.yaw)));
    return { off, sail: g.helm.sail };
  });
  check("SailTo heads for the ship under full sail", steering.off < 0.2 && steering.sail === 1, steering);
} else console.log("skip   no way to add a ship here");

// Turn180 with the perk.
const turned = await page.evaluate(() => {
  const g = (window as any).potc;
  g.session.player.set("perks.list.Turn180", "1");
  return g.helm.yaw;
});
await press("Enter");
await press("Enter");
await pick("UseAbility");
await press("Enter");
m = await menu();
const has = m.notes.length > 1;
await press("Enter");
const after = await page.evaluate(() => {
  const g = (window as any).potc;
  for (let i = 0; i < 80; i++) g.frame(0.05);
  return { yaw: g.helm.yaw, delay: g.session.player.get("perks.list.Turn180.delay") };
});
const swing = Math.abs(Math.atan2(Math.sin(after.yaw - turned), Math.cos(after.yaw - turned)));
check("with the perk, Turn180 brings her about and starts its delay", has && swing > 2.5 && Number(after.delay) > 0, { has, swing, delay: after.delay });
const perks = await page.evaluate(() => (window as any).potc.overlayView(0).hud.perks ?? []);
check("and shows among the active perks", perks.length === 1 && /sea_abilitys/i.test(perks[0].texture), perks);
await page.screenshot({ path: `${out}/perks.png` });

// Tab: the deck camera, standing on the deck and walking it with the left button.
await press("Tab");
await page.waitForTimeout(300);
await page.mouse.down();
await page.waitForTimeout(800);
await page.mouse.up();
const deck = await page.evaluate(() => {
  const g = (window as any).potc;
  const c = g.camera.position;
  return { view: g.deckView, near: Math.hypot(c.x - g.helm.x, c.z + g.helm.z), high: c.y };
});
check("Tab puts the eye on deck, and the left button walks it", !!deck.view && deck.near < 20 && deck.high > 1 && deck.high < 15 && Math.hypot(deck.view.x, deck.view.z) > 1, deck);
await press("Tab");
check("and Tab again goes back to the ship camera", !(await page.evaluate(() => (window as any).potc.deckView)));

await press("Enter");
await press("Enter");
await pick("Map");
await press("Enter");
await page.waitForFunction(() => (window as any).potc.mapShip && !(window as any).potc.loading, undefined, { timeout: 60000 }).catch(() => null);
check("Map takes her to the world map", await page.evaluate(() => !!(window as any).potc.mapShip));
console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

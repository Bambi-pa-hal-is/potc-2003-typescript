import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The sea abilities, bought as perks and used through the command menu with real keys: Increased Sail Damage, Storm
 * Helmsman, Fire-ship and Instant Boarding. Needs a running dev server.
 * --only brander, --only boarding or --only storm runs one part, so that they can go side by side.
 */
const out = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--only") ?? "shots";
mkdirSync(out, { recursive: true });
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const part = (name: string) => !only || only === name;
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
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

const setup = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player, characters } = g.session;
  g.shops.ui.close();
  player.path("quest", false).children.delete("story_leavingoxbay");
  // A companion with a ship of her own, put in the player's service by the scripts.
  const mate = characters.find((c: any, i: number) => i > 0 && c && c.get("id") === "Danielle") ?? characters[5];
  mate.set("Ship.Type", player.get("Ship.Type"));
  vm.call("SetBaseShipData", [mate]);
  mate.set("Ship.Name", "Mate").set("chr_ai.hp", 40);
  vm.call("SetCompanionIndex", [player, 1, Number(mate.get("index"))]);
  (window as any).sea = async (storm = false) => {
    const type = g.shops.randomShip();
    await g.enterSea(null, "", { x: 0, z: 0, yaw: 0, originX: 0, originZ: 0 }, [{ type, x: 0, z: 400 }], storm);
    const foe = g.enemies.find((e: any) => !e.friend);
    if (foe) g.turnHostile(foe);
    return { friends: g.enemies.filter((e: any) => e.friend).length, foes: g.enemies.filter((e: any) => !e.friend).length };
  };
  return (window as any).sea();
});
check("at sea with a companion and an enemy", setup.friends === 1 && setup.foes === 1, setup);

const menu = () => page.evaluate(() => {
  const c = (window as any).potc.commands;
  return { stage: c.stage, index: c.index, notes: c.icons.map((i: any) => i.note) };
});
const press = async (key: string) => {
  await page.keyboard.press(key);
  await page.waitForTimeout(60);
};
const pick = async (note: string) => {
  const m = await menu();
  const at = m.notes.indexOf(note);
  for (let i = m.index; i < at; i++) await press("ArrowRight");
  await press("Enter");
  return at >= 0;
};
const give = (perk: string) => page.evaluate((perk) => {
  const g = (window as any).potc;
  g.session.player.set(`perks.list.${perk}`, "1");
  g.applySeaPerks(g.flagship, g.session.player);
  return g.flagship.perks;
}, perk);

if (part("brander")) {
// A companion can always be given orders, but without the perk she has no ability to use.
await press("Enter");
await pick("Mate");
await pick("UseAbility");
check("without the perks the companion has no abilities", (await menu()).stage?.startsWith("companionAbility:") && (await menu()).notes.length === 1, await menu());
await press("Escape");

const sails = await give("SailsDamageUp");
check("Increased Sail Damage reaches the guns", Math.abs(sails.rig - 1.15) < 1e-6, sails);

// The fire-ship.
await give("Brander");
await page.evaluate(() => {
  const g = (window as any).potc;
  const foe = g.enemies.find((e: any) => !e.friend).war;
  const mate = g.enemies.find((e: any) => e.friend).war;
  Object.assign(mate.helm, { x: 0, z: 0, yaw: 0, speed: 0 });
  Object.assign(foe.helm, { x: 0, z: 200, yaw: Math.PI / 2, speed: 0, sail: 0 });
  Object.assign(g.helm, { x: -900, z: 0 });
  foe.helm.step = () => {};
  g.helm.step = () => {};
  foe.fire = () => [];
  foe.hp = foe.type.hp = 4000; // enough to see the damage and not only the sinking
});
await press("Enter");
const row = await menu();
check("the companion is beside the player's ship", row.notes.includes("Mate"), row.notes);
await pick("Mate");
const hers = await menu();
await pick("UseAbility");
const ability = await menu();
await page.screenshot({ path: `${out}/brander-menu.png` });
await press("Enter");
const whom = await menu();
check("her ability leads to the enemies", /^companion:/.test(hers.stage ?? "") && ability.notes.length === 2 && whom.notes.length === 2, { hers, ability, whom });
await press("Enter");
const sent = await page.evaluate(() => {
  const g = (window as any).potc;
  const mate = g.enemies.find((e: any) => e.friend);
  const foe = g.enemies.find((e: any) => !e.friend).war;
  const index = Number(mate.captain.get("index"));
  const has = !!mate.brander;
  let lit = -1, burning = 0, t = 0, near = 0;
  for (; t < 240 && !mate.war.sinking; t += 0.05) {
    g.frame(0.05);
    if (lit < 0 && mate.brander && mate.brander.fuse !== null) { lit = t; near = Math.hypot(foe.helm.x - mate.war.helm.x, foe.helm.z - mate.war.helm.z); }
    burning = Math.max(burning, mate.war.fires.length);
  }
  const hp = foe.hp;
  for (let i = 0; i < 60; i++) g.frame(0.05);
  const fellows = [1, 2, 3].map((i) => g.session.player.get(`Fellows.Companions.id${i}`));
  const again = g.session.vm.call("GetCharacterPerkUsing", [g.session.player, "Brander"]);
  return { has, lit, near, places: mate.war.firePlaces.length, burning, fuse: t - lit, hp, index, fellows, again };
});
check("she sails at the enemy and lights her fuse", sent.has && sent.lit > 0 && sent.near < 271, sent);
check("blows up ten seconds later, and hurts her", Math.abs(sent.fuse - 10) < 0.3 && sent.hp < 3900, { fuse: sent.fuse, hp: sent.hp });
check("she is lost to the player", !sent.fellows.includes(String(sent.index)), sent.fellows);
check("once in a meeting", Number(sent.again) === 0, sent.again);

}

// Boarding at a distance.
if (part("boarding")) {
await give("InstantBoarding");
for (const luck of [false, true]) {
  await page.evaluate(async (luck) => {
    const g = (window as any).potc;
    await (window as any).sea();
    const foe = g.enemies.find((e: any) => !e.friend).war;
    foe.helm.step = () => {};
    foe.fire = () => [];
    g.session.vm.native("CheckSuccesfullBoard", () => (luck ? 1 : 0));
  }, luck);
  await page.waitForTimeout(200);
  await press("Enter");
  await press("Enter");
  await pick("UseAbility");
  const offered = await pick("InstantBoarding");
  const targets = await menu();
  await press("Enter");
  if (!luck) {
    const after = await page.evaluate(() => {
      const g = (window as any).potc;
      return { sailing: !!g.sailTarget, log: g.log.lines.map((l: any) => l.text), again: Number(g.session.vm.call("GetCharacterPerkUsing", [g.session.player, "InstantBoarding"])) };
    });
    check("Instant Boarding asks for a ship", offered && targets.stage === "boardTargets" && targets.notes.length === 2, targets);
    check("when it fails, it says so, sails for her and is spent", after.sailing && after.again === 0 && after.log.some((l: string) => /failed to board/i.test(l)), after);
  } else {
    await page.waitForFunction(() => (window as any).potc.boarding && !(window as any).potc.loading, undefined, { timeout: 60000 }).catch(() => null);
    const deck = await page.evaluate(() => { const g = (window as any).potc; return { boarding: !!g.boarding, at: g.location?.id }; });
    check("ready again at the next meeting, and boards her 400 m off", offered && deck.boarding && /boarding|deck/i.test(deck.at), deck);
    await page.screenshot({ path: `${out}/instant-boarding.png` });
  }
}

}

// The storm: the same ten seconds, without the perk and with it.
if (part("storm")) {
const storm = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.boarding = g.prize = null;
  const { player } = g.session;
  const run = async (perk: boolean) => {
    if (perk) player.set("perks.list.StormProfessional", "1");
    await g.enterSea(null, "", { x: 0, z: 0, yaw: 0, originX: 0, originZ: 0 }, [], true);
    const f = g.flagship;
    f.hp = f.type.hp;
    f.sp = f.fit.maxSp;
    g.helm.step = () => {};
    g.windBase = null; g.wind.angle = Math.PI / 2;
    g.helm.yaw = 0;
    g.helm.sail = 1;
    g.stormClock = 0;
    for (let i = 0; i < 10; i++) { g.helm.yaw = 0; g.updateStorm(1); }
    return { hull: 1 - f.hp / f.type.hp, sail: 1 - f.sp / f.fit.maxSp };
  };
  return { without: await run(false), with: await run(true) };
});
const share = { hull: storm.with.hull / storm.without.hull, sail: storm.with.sail / storm.without.sail };
check("Storm Helmsman takes four tenths off hull and sail damage", storm.without.sail > 0.05 && Math.abs(share.hull - 0.6) < 0.02 && Math.abs(share.sail - 0.6) < 0.02, { storm, share });
}

console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

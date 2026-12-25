import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Poison and potions, the way to the objective on J, and the picture of a saved game. Needs a running dev server. */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => /script error|picture could not/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate("globalThis.__name = (f) => f");

const poison = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  g.shops.ui.close();
  await new Promise((r) => setTimeout(r, 200));
  player.path("quest", false).children.delete("story_leavingoxbay");
  const id = "Remy Gatien";
  const index = g.session.indexOf(id);
  vm.call("AddPassenger", [player, g.session.characterAt(index), 0]);
  vm.call("SetOfficersIndex", [player, 1, index]);
  await g.enter("Oxbay_town", "reload", "reload1");
  const run = (seconds: number) => {
    for (let t = 0; t < seconds - 0.01; t += 0.05) g.frame(0.05);
  };
  const f = g.fighter;
  run(1.2); // the fighter is fitted to the sheet once a second
  f.hp = 30;
  player.set("chr_ai.poison", 5);
  const hud = g.overlayView(0).hud?.poison;
  const each: number[] = [];
  for (let i = 0; i < 8; i++) { run(0.5); each.push(+f.hp.toFixed(2)); }
  const drained = 30 - f.hp;
  run(3);
  const after = { each, drained, left: player.has("chr_ai.poison"), hp: f.hp, hud, hudAfter: g.overlayView(0).hud?.poison };
  // An antidote ends it at once.
  player.set("chr_ai.poison", 100);
  vm.call("GiveItem2Character", [player, "potion3"]);
  vm.call("DoCharacterUsedItem", [player, "potion3"]);
  const cured = !player.has("chr_ai.poison");
  // The monkey's blow, one time in ten.
  const roll = g.habitRoll;
  g.habitRoll = (max: number) => (max === 1000 ? 100 : 7);
  g.monkeyStrike(player);
  const spared = !player.has("chr_ai.poison");
  g.habitRoll = (max: number) => (max === 1000 ? 99 : 7);
  g.monkeyStrike(player);
  const struck = Number(player.get("chr_ai.poison"));
  g.habitRoll = roll;
  player.path("chr_ai", false).children.delete("poison");
  // A hurt officer drinks what they carry, and a poisoned one takes the antidote.
  const officer = g.people.find((p: any) => g.isOfficer(p));
  const o = officer.sheet;
  for (const item of ["potion1", "potion3"]) vm.call("GiveItem2Character", [o, item]);
  const had = [vm.call("GetCharacterItem", [o, "potion1"]), vm.call("GetCharacterItem", [o, "potion3"])];
  officer.fighter.hp = officer.fighter.maxHp * 0.3;
  const from = officer.fighter.hp;
  o.set("chr_ai.poison", 100);
  run(3);
  const drunk = { had, has: [vm.call("GetCharacterItem", [o, "potion1"]), vm.call("GetCharacterItem", [o, "potion3"])], poisoned: o.has("chr_ai.poison"), gained: officer.fighter.hp - from };
  // Poison kills.
  f.hp = 1;
  player.set("chr_ai.poison", 30);
  run(1);
  const dead = g.respawn > 0 || g.over;
  return { after, cured, spared, struck, drunk, dead };
});
check("poison takes two a second, less what comes back by itself, until it wears off", Math.abs(poison.after.drained - 7.6) < 0.3 && !poison.after.left, poison.after);
check("the portrait says so while it lasts", !!poison.after.hud && !poison.after.hudAfter, poison.after);
check("an antidote cures it", poison.cured);
check("one monkey's blow in ten poisons, for 30 to 50 seconds", poison.spared && poison.struck === 37, { spared: poison.spared, struck: poison.struck });
check("a hurt officer drinks a potion and an antidote", !poison.drunk.poisoned && poison.drunk.gained > 5 && poison.drunk.has[0] < poison.drunk.had[0] && poison.drunk.has[1] < poison.drunk.had[1], poison.drunk);
check("poison can kill", poison.dead);

await page.reload();
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate("globalThis.__name = (f) => f");
const guide = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  g.shops.ui.command("NEWGAME", "activate"); // whatever the menu calls it, the screen goes
  g.shops.ui.close();
  await new Promise((r) => setTimeout(r, 300));
  player.path("quest", false).children.delete("story_leavingoxbay");
  await g.enter("Oxbay_town", "reload", "reload1");
  // A quest whose newest entry names a building somewhere, from the game's own text.
  const texts = g.shops.ui.questTexts;
  const found: any[] = [];
  for (const [id, q] of texts) for (const [record] of q.texts) found.push([id, record]);
  let shown: any = null;
  for (const [id, record] of found) {
    vm.call("SetQuestHeader", [id]);
    vm.call("AddQuestRecord", [id, record]);
    g.updateGuide(0.6);
    if (g.guideLine) {
      shown = { id, record, to: g.guide.to, line: g.guideLine, hud: g.overlayView(0).hud?.guide };
      break;
    }
  }
  const withGuide = found.length;
  g.guide.left = 0.1;
  g.updateGuide(0.2);
  const gone = g.guideLine === "" && !g.guide;
  vm.call("CloseQuestHeader", [shown?.id ?? ""]);
  g.showObjective();
  const main = { to: g.guide?.to, story: g.objective().to, closed: g.hint() === null };
  return { withGuide, shown, gone, main };
});
check("a new entry in the logbook shows the next door on the way", /^To .+: (here|\d+ m )/.test(guide.shown?.line ?? "") && guide.shown.hud === guide.shown.line, guide);
check("the line goes after a while", guide.gone);
check("with its quest closed, J falls back on the main story", guide.main.closed && guide.main.to === guide.main.story, guide.main);
await page.evaluate(() => (window as any).potc.showObjective());
await page.waitForTimeout(900);
await page.screenshot({ path: `${out}/guide.png` });

const saved = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.takePicture();
  await g.saveGame("Picture", "Oxbay@0@-1@-1@-1@10:24  15.4.1630");
  await g.shops.store.write({ name: "Older", describe: "Oxbay@0@-1@-1@-1@10:24  15.4.1630", time: "now", size: 1 }, "{}");
  const list = await g.shops.store.list();
  const picture = list.find((e: any) => e.name === "Picture").picture ?? "";
  // Something other than one flat colour.
  const image = new Image();
  image.src = picture;
  await image.decode();
  const c = document.createElement("canvas");
  [c.width, c.height] = [image.width, image.height];
  const x = c.getContext("2d")!;
  x.drawImage(image, 0, 0);
  const seen = new Set<number>();
  const { data } = x.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < data.length; i += 4) seen.add((data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4));
  await g.shops.openSaves(false);
  return { kb: Math.round(picture.length / 1024), size: [image.width, image.height], colours: seen.size };
});
check("a save keeps a picture of the screen", saved.colours > 30 && saved.kb < 80, saved);
await page.waitForTimeout(1200);
const drawn = await page.evaluate(() => (window as any).potc.shops.ui.photos.size);
check("the list has it, and the older save shows the disk", drawn === 1, drawn);
await page.screenshot({ path: `${out}/save-picture.png` });
check("no errors", errors.length === 0, errors);
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

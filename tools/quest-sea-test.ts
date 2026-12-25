import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** A quest group in the real game: the port's sea, with friend and foe taken from the scripts. */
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
  if (m.type() === "warning" && /ScriptError|not a function|undefined/.test(m.text())) errors.push(m.text());
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

const ships = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    return g.enemies.map((e: any) => ({ id: e.captain.get("id"), hostile: e.hostile, sinking: e.war.sinking, group: e.group, x: Math.round(e.war.helm.x), z: Math.round(e.war.helm.z), sail: e.war.helm.sail, hp: Math.round(e.war.hp) }));
  });

// Leaving Oxbay for the first time skips the sea: the invasion, then straight to the world map.
await page.evaluate(() => {
  const g = (window as any).potc;
  g.onVideo = (name: string, done: () => void) => {
    (window as any).movie = name;
    setTimeout(done, 200);
  };
  g.session.vm.entry("CompleteQuestName", ["Story_leavingOxbay_prepare"]);
  const q = g.session.player;
  q.set("quest.Story_LeavingOxbay.win_condition.l1", "location");
  q.set("quest.Story_LeavingOxbay.win_condition.l1.location", "Oxbay");
  q.set("quest.Story_LeavingOxbay.win_condition", "Story_leavingOxbay");
  void g.enterSea("Oxbay", "reload_1");
});
await page.waitForFunction(() => (window as any).potc.mapShip && !(window as any).potc.loading, undefined, { timeout: 60000 }).catch(() => {});
const invasion = await page.evaluate(() => {
  const g = (window as any).potc;
  return { movie: (window as any).movie, map: !!g.mapShip, helm: !!g.helm, x: g.mapShip?.x, z: g.mapShip?.z, loading: g.loading, relation: g.session.vm.call("GetNationRelation2MainCharacter", [1]) };
});
check("the first departure plays the invasion", invasion.movie === "Invasion", invasion.movie);
check("and goes to the map, not the sea", invasion.map && !invasion.helm, invasion);
await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_port", "reload", "reload2_back");
});

// Remy Gatien is French and the French are at war with the player: make the group friendly first.
const friendly = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, mainIndex } = g.session;
  vm.entry("Group_CreateGroup", ["Story_French_Squadron"]);
  for (const id of ["Remy Gatien", "Yves Giner", "Begon Monchaty"]) {
    vm.entry("Group_AddCharacter", ["Story_French_Squadron", id]);
    vm.entry("SetCharacterRelationBoth", [mainIndex, g.session.indexOf(id), vm.defines.get("relation_friend")]);
  }
  vm.entry("Group_SetGroupCommander", ["Story_French_Squadron", "Remy Gatien"]);
  vm.entry("Group_SetAddress", ["Story_French_Squadron", "Oxbay", "Quest_Ships", "Quest_Ship_7"]);
  await g.enterSea("Oxbay", "reload_1");
  return g.enemies.length;
});
await page.waitForFunction(() => !(window as any).potc.loading, undefined, { timeout: 120000 });
await page.waitForTimeout(2500);
const first = await ships();
check("all three ships of the group are on the water", friendly === 3, first);
check("a friendly group does not fight", first.every((s: any) => !s.hostile), first.map((s: any) => s.hostile));
check("the player may leave past a friendly group", await page.evaluate(() => (window as any).potc.mayLeaveSea()));
await page.evaluate(() => {
  const g = (window as any).potc;
  const near = g.enemies[0].war.helm;
  g.seaYaw = Math.atan2(near.x - g.helm.x, near.z - g.helm.z);
  g.flagship.invulnerable = true; // Oxbay's fort is French here, and shells her
  g.helm.x = near.x + 300;
  g.helm.z = near.z + 100;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(out, "quest-01-squadron.png") });

// A ball reaches one of them: Ship_FireAction, for her and her group.
await page.evaluate(() => {
  const g = (window as any).potc;
  g.provoked(g.enemies[1].war, g.flagship);
});
await page.waitForTimeout(1500);
const angry = await ships();
check("a shot turns the whole group hostile", angry.every((s: any) => s.hostile), angry.map((s: any) => s.hostile));
check("she sets sail", angry.every((s: any) => s.sail > 0), angry.map((s: any) => s.sail));
check("no leaving with them within 400 m", !(await page.evaluate(() => (window as any).potc.mayLeaveSea())));
await page.evaluate(() => {
  const g = (window as any).potc;
  const near = g.enemies[0].war.helm;
  g.helm.x = near.x + 2000;
});
check("an enemy far off does not pin the ship", await page.evaluate(() => (window as any).potc.mayLeaveSea()));

// Sink them, one by one, and read what the scripts see.
const groupDead = () => page.evaluate(() => (window as any).potc.session.vm.call("Group_isDead", ["Story_French_Squadron"]));
await page.evaluate(() => {
  const g = (window as any).potc;
  g.enemies[0].war.sinking = true;
  g.enemies[1].war.sinking = true;
});
await page.waitForTimeout(800);
check("two of three down: the group lives on", !(await groupDead()), await groupDead());
await page.evaluate(() => {
  (window as any).potc.enemies[2].war.sinking = true;
});
await page.waitForTimeout(800);
check("the third gone: Group_isDead", !!(await groupDead()), await groupDead());
check("Group_Death's attribute is set", await page.evaluate(() => (window as any).potc.session.player.get("GroupDeath.Story_French_Squadron") === "1"));

// Back to port and out again: the sunk stay sunk.
const again = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_port", "reload", "reload2_back");
  await g.enterSea("Oxbay", "reload_1");
  return g.enemies.length;
});
check("a dead group does not come back", again === 0, again);
console.log("errors", errors.slice(0, 8));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Fights that quests start, through the game's own LAi_group calls, on the people of a real town. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_town", "reload", "reload1");
  g.fighter.hp = g.fighter.maxHp = 100000;
});
await page.waitForTimeout(500);
const picked = await page.evaluate(() => {
  const g = (window as any).potc;
  const { vm } = g.session;
  const named = g.people.filter((p: any) => p.sheet && !p.dead);
  const [a, b, c] = named;
  (window as any).pair = { a, b, c };
  vm.entry("LAi_group_MoveCharacter", [a.sheet, "TEST_FOES"]);
  vm.entry("LAi_group_MoveCharacter", [b.sheet, "TEST_FOES"]);
  vm.entry("LAi_group_MoveCharacter", [c.sheet, "player"]);
  vm.entry("LAi_group_SetCheck", ["TEST_FOES", "Test_group_beaten"]);
  vm.entry("LAi_group_FightGroups", ["TEST_FOES", "player", true]);
  return [a.def.id, b.def.id, c.def.id];
});
// Until they have noticed the player: a hidden browser draws only a few frames a second.
await page.waitForFunction(() => (window as any).pair.a.hostile && (window as any).pair.b.hostile, undefined, { timeout: 10000 }).catch(() => {});
const state = () =>
  page.evaluate(() => {
    const { a, b, c } = (window as any).pair;
    const g = (window as any).potc;
    const show = (p: any) => ({ enemy: g.groups.isEnemy(p, g.me), hostile: p.hostile, dead: p.dead, foe: p.foe?.def.id ?? "" });
    return { a: show(a), b: show(b), c: show(c), alarm: (window as any).potc.groups.alarmActive };
  });
const fighting = await state();
check("the enemy group turns on the player", fighting.a.hostile && fighting.b.hostile, picked);
// hostile is "in a fight", whoever with: an ally who has found an enemy is too, but never without one, which is the player
check("the player's group is on their side", !fighting.c.enemy && (!fighting.c.hostile || picked.slice(0, 2).includes(fighting.c.foe)), fighting.c);
check("the alarm is on while they are out for the player", fighting.alarm);

await page.evaluate(() => {
  const g = (window as any).potc;
  const { a } = (window as any).pair;
  g.session.vm.functions.has("__test") || 0;
  a.fighter.hp = 0;
  g.killPerson(a);
});
await page.waitForTimeout(300);
const quests = () => page.evaluate(() => (window as any).potc.session.vm.globals.get("lai_questdelays").children.size + (window as any).pair.a.dead);
await page.evaluate(() => {
  const g = (window as any).potc;
  const { b } = (window as any).pair;
  (window as any).beaten = [];
  const { vm } = g.session;
  const original = vm.natives.get("completequestname");
  vm.native("CompleteQuestName", (m: any, args: any[]) => {
    (window as any).beaten.push(String(args[0]));
    return original ? original(m, args) : m.call("__script_completequestname", args);
  });
  b.fighter.hp = 0;
  g.killPerson(b);
});
await page.waitForTimeout(1000);
const beaten = await page.evaluate(() => (window as any).beaten);
check("the last of them runs the group's quest", beaten.some((q: string) => /test_group_beaten/i.test(q)), beaten);
const after = await state();
check("the fight is over for the ally", !after.c.hostile, after.c);

// An attack order: the quest waits for its target.
const ordered = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm } = g.session;
  const { c } = (window as any).pair;
  const victim = g.people.find((p: any) => p.sheet && !p.dead && p !== c);
  (window as any).beaten.length = 0;
  vm.entry("LAi_SetActorType", [c.sheet]); // orders are for actors (LAi_type_actor_Error)
  vm.entry("LAi_ActorAttack", [c.sheet, victim.sheet, "Test_attack_done", -1]);
  victim.fighter.hp = 0;
  g.killPerson(victim);
  await new Promise((r) => setTimeout(r, 600));
  return (window as any).beaten;
});
check("an attack order reports its quest", ordered.some((q: string) => /test_attack_done/i.test(q)), ordered);

// Turning to a locator.
const turned = await page.evaluate(() => {
  const g = (window as any).potc;
  const { c } = (window as any).pair;
  const spot = g.locators.filter((l: any) => l.groupName.toLowerCase() === "goto").sort((l: any, m: any) => Math.hypot(m.matrix[12] - c.pos.x, m.matrix[14] - c.pos.z) - Math.hypot(l.matrix[12] - c.pos.x, l.matrix[14] - c.pos.z))[0];
  c.yaw = 2.5;
  if (c.walker) c.walker.yaw = 2.5;
  g.session.vm.entry("LAi_ActorTurnToLocator", [c.sheet, "goto", spot.name]);
  const want = Math.atan2(spot.matrix[12] - c.pos.x, spot.matrix[14] - c.pos.z);
  return { yaw: c.yaw, want };
});
check("LAi_ActorTurnToLocator turns them", Math.abs(turned.yaw - turned.want) < 0.01 && turned.want !== 2.5, turned);
console.log("errors", errors.slice(0, 6));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

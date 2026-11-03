import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Plays the game through its real controls: talk to someone, answer, then fight. */
const show = process.argv.includes("--show"); // a real window to watch
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text().slice(0, 300));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 120000 });

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === undefined ? "" : JSON.stringify(detail)}`);
};

// The game opens on the main menu.
await page.waitForFunction(() => (window as any).potc.shops.ui.open, undefined, { timeout: 30000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());
await page.waitForTimeout(200);
// Closing the menu takes the mouse by itself. A click after that would be an attack, which draws the sword.
if ((await page.evaluate(() => document.pointerLockElement)) === null) await page.mouse.click(640, 360);
await page.waitForTimeout(400);
check("mouse locks", (await page.evaluate(() => document.pointerLockElement?.id)) === "view");

// Stand next to someone in town.
const stand = (matcher: string) =>
  page.evaluate(async (m) => {
    const g = (window as any).potc;
    if (g.location.id !== "Oxbay_town") await g.enter("Oxbay_town", "reload", "reload1");
    const person = g.people.find((p: any) => !p.dead && new RegExp(m).test(p.def.type) && (m !== "Citizen" || p.def.attrs.has("dialog.filename")));
    if (!person) return null;
    person.walker && (person.walker.walking = false, person.walker.wait = 1e6);
    const { x, y, z } = person.pos;
    g.player.place(g.mesh, { x: x + 1.2, y, z }, -Math.PI / 2);
    return { name: person.def.name, type: person.def.type, hp: person.fighter.hp };
  }, matcher);

const citizen = await stand("Citizen");
await page.waitForTimeout(500);
console.log("  citizen", JSON.stringify(citizen));
await page.screenshot({ path: path.join(out, "10-town.png") });
check("town has a sky", await page.evaluate(() => (window as any).potc.location.outdoors === true));
const promptText = await page.evaluate(() => (window as any).potc.status.prompt as string | null);
check("a person shows a prompt", !!promptText && promptText.includes(citizen?.name ?? "?"), promptText);

await page.keyboard.press("KeyE");
await page.waitForFunction(() => (window as any).potc.status.dialog, undefined, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(300);
const dialogText = () => page.evaluate(() => (window as any).potc.status.dialog?.text as string | undefined);
const text = await dialogText();
const answers = await page.evaluate(() => (window as any).potc.status.dialog?.links.map((l: any) => l.text) as string[]);
check("E opens their real dialog", !!text && text.length > 5, text);
check("it offers answers", answers.length > 0, answers);
check("the mouse is released to pick", (await page.evaluate(() => document.pointerLockElement)) === null);
await page.screenshot({ path: path.join(out, "11-dialog.png") });

const before = text;
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
const after = await dialogText();
check("clicking an answer moves on", after !== before, after);

// Leave however the script lets us.
for (let i = 0; i < 12 && (await dialogText()) !== undefined; i++) {
  await page.evaluate(() => {
    const g = (window as any).potc;
    const links = g.status.dialog?.links ?? [];
    const leave = links.findIndex((l: any) => l.go === "exit");
    if (links.length) g.chooseAnswer(leave >= 0 ? leave : links.length - 1);
    else g.status.dialog = null;
  });
  await page.waitForTimeout(120);
}
check("the conversation ends", (await dialogText()) === undefined);
await page.waitForTimeout(600);
if ((await page.evaluate(() => document.pointerLockElement)) === null) {
  await page.mouse.click(640, 360);
  await page.waitForTimeout(400);
}
check("the mouse comes back", (await page.evaluate(() => document.pointerLockElement?.id)) === "view");

// Fight a soldier with real input.
const soldier = await stand("Guardian|Patrol");
await page.waitForTimeout(300);
console.log("  soldier", JSON.stringify(soldier));
await page.keyboard.press("KeyR");
await page.waitForTimeout(1700);
const drawn = await page.evaluate(() => (window as any).potc.player.fighting);
check("R draws the sword", drawn);
const slot = await page.evaluate(() => (window as any).potc.character.attachments.get("blade").label?.name);
check("the blade is in the hand", /saber_hand/i.test(slot ?? ""), slot);
await page.evaluate(() => {
  // Look at the character from in front, where a drawn sword shows.
  const g = (window as any).potc;
  g.player.viewYaw += Math.PI * 0.75;
});
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(out, "12b-sword-front.png") });
await page.screenshot({ path: path.join(out, "12-drawn.png") });

const fightState = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    const target = g.people.filter((p: any) => /Guardian|Patrol/.test(p.def.type)).sort((a: any, b: any) => Math.hypot(a.pos.x - g.player.pos.x, a.pos.z - g.player.pos.z) - Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z))[0];
    return { hp: target.fighter.hp, dead: target.dead, hostile: target.hostile, clip: target.character.animator.actionName, me: +g.fighter.hp.toFixed(1) };
  });

let state = await fightState();
const startHp = state.hp;
for (let i = 0; i < 30 && !state.dead && state.me > 0; i++) {
  await page.evaluate(() => {
    const g = (window as any).potc;
    const t = g.people.filter((p: any) => !p.dead && /Guardian|Patrol/.test(p.def.type)).sort((a: any, b: any) => Math.hypot(a.pos.x - g.player.pos.x, a.pos.z - g.player.pos.z) - Math.hypot(b.pos.x - g.player.pos.x, b.pos.z - g.player.pos.z))[0];
    if (t) g.player.viewYaw = g.player.bodyYaw = Math.atan2(t.pos.x - g.player.pos.x, t.pos.z - g.player.pos.z);
  });
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(900);
  state = await fightState();
  if (i === 2) await page.screenshot({ path: path.join(out, "13-fight.png") });
}
console.log("  after fight", JSON.stringify(state));
check("left mouse hurts them", state.hp < startHp || state.dead, { from: startHp, to: state.hp });
// Damage is random and the soldier can win, and dying ends the alarm. Either way the fight happened.
check("the fight is on", state.hostile || state.me <= 0, state.clip);
await page.screenshot({ path: path.join(out, "14-after.png") });

// The pistol, by the real keys: aim the crosshair at someone's chest and pull the trigger.
const shoot = async () => {
  const before = await page.evaluate(() => {
    const g = (window as any).potc;
    g.fighter.hp = g.fighter.maxHp;
    const s = g.people.find((p: any) => !p.dead && /Guardian|Patrol/.test(p.def.type));
    if (!s) return null;
    s.fighter.maxHp = s.fighter.hp = 1000;
    if (s.walker) {
      s.walker.walking = false;
      s.walker.wait = 1e6;
    }
    const { x, y, z } = s.pos;
    g.player.place(g.mesh, { x: x - 2.5, y, z }, Math.PI / 2);
    g.player.viewYaw = g.player.bodyYaw = Math.PI / 2;
    g.gunReady = 1;
    (window as any).shotAt = s;
    return { hp: s.fighter.hp };
  });
  await page.keyboard.press("Digit2");
  await page.waitForTimeout(300);
  // Drawing can take a while after a respawn, and nothing interrupts it.
  await page.waitForFunction(() => !(window as any).potc.oneShot && (window as any).potc.player.fighting, undefined, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(300);
  return before;
};
await page.waitForFunction(() => (window as any).potc.respawn <= 0 && !(window as any).potc.loading, undefined, { timeout: 20000 });
await page.waitForTimeout(300); // new arrivals take their hit points from their sheets on the first frame
const target = await shoot();
const shotState = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    return { hp: (window as any).shotAt?.fighter.hp, gun: g.gunReady, clip: g.character.animator.actionName, message: g.status.message };
  });
await page.keyboard.press("KeyF");
// The bullet leaves on the clip's Fire frame, which software rendering can reach late.
await page.waitForFunction(() => (window as any).potc.gunReady < 1, undefined, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(100);
const shot = await shotState();
check("the pistol hurts what is under the crosshair", !!target && shot.hp < target.hp && shot.hp > target.hp / 2, { from: target?.hp, to: shot.hp });
check("firing empties it", shot.gun < 0.5, shot.gun);
await page.waitForFunction(() => !(window as any).potc.oneShot, undefined, { timeout: 10000 }).catch(() => {});
const loading = (await shotState()).gun;
await page.keyboard.press("KeyF");
await page.waitForTimeout(150);
const empty = await shotState();
check("an empty pistol does not fire, and says why", empty.clip !== "ShotFast" && empty.gun >= loading && Math.abs(empty.hp - shot.hp) < 1 && /Reloading/.test(empty.message ?? ""), empty);
await page.evaluate(() => {
  (window as any).potc.gunReady = 0.95;
});
await page.waitForFunction(() => (window as any).potc.gunReady >= 1, undefined, { timeout: 5000 }).catch(() => {});
await page.keyboard.press("KeyF");
await page.waitForTimeout(1400);
check("it fires again once it has reloaded", (await shotState()).hp < shot.hp || (await shotState()).gun < 0.5);
await page.keyboard.press("Digit1");

// Stand still in the open until someone actually lands a blow.
const hurt = await page.evaluate(async () => {
  const g = (window as any).potc;
  // The fight above may have ended in a respawn, and an alarm now brings every guard in sight.
  const t00 = performance.now();
  while ((g.respawn > 0 || g.loading) && performance.now() - t00 < 15000) await new Promise((r) => setTimeout(r, 100));
  g.fighter.hp = g.fighter.maxHp;
  const s = g.people.find((p: any) => !p.dead && p.armed && p !== undefined);
  if (!s) return null;
  const { x, y, z } = s.pos;
  g.player.place(g.mesh, { x: x + 1.2, y, z }, -Math.PI / 2);
  s.hostile = true;
  g.alarm.raise();
  const start = g.fighter.hp;
  const t0 = performance.now();
  while (performance.now() - t0 < 20000 && g.fighter.hp >= start) await new Promise((r) => setTimeout(r, 100));
  return { start, now: g.fighter.hp, clip: s.character.animator.actionName };
});
check("they hurt you", !!hurt && hurt.now < hurt.start, hurt);

// Dying ends the game: the movie, here skipped, then the main menu with no Resume.
const ended = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.onVideo = (name: string, done: () => void) => {
    (window as any).deathMovie = name;
    done();
  };
  const t0 = performance.now();
  while (performance.now() - t0 < 45000 && !g.over) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 400));
  return { over: g.over, movie: (window as any).deathMovie, menu: g.shops.ui.open, resume: g.shops.ui.node("B_RESUMEGAME")?.selectable };
});
check("dying ends the game", ended.over, ended);
check("with the land death's movie", ended.movie === "blaze_land_dead", ended.movie);
check("and the main menu, with no game to resume", ended.menu && !ended.resume, ended);
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
check("Esc does not get past it", await page.evaluate(() => (window as any).potc.shops.ui.open));
await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.saveRequest = null;
  await g.newGame();
  g.shops.ui.close();
  await g.enter("Oxbay_town", "reload", "reload1");
  g.session.player.set("Skill.Fencing", 1);
});

// The game's own scripts are what the world reads now.
const story = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { session } = g;
  const { vm } = session;
  const quests = () => [...session.player.path("quest", false).children.keys()];
  session.player.set("money", 12345);
  const t0 = performance.now();
  await g.newGame();
  const ms = Math.round(performance.now() - t0);
  await new Promise((r) => setTimeout(r, 500));
  const money = session.player.get("money");
  await g.enter("Oxbay_port", "reload", "reload2_back");
  const begun = !quests().includes("begining");
  const dockside = vm.call("FindLocation", ["Oxbay_port"]);
  const door = g.location.reloads[0].name;

  // Stand on a door, shut it, and see it stop being offered.
  const spot = g.locators.find((l: any) => l.groupName.toLowerCase() === "reload" && l.name === door);
  g.player.place(g.mesh, { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }, 0);
  await new Promise((r) => setTimeout(r, 300));
  const before = g.status.prompt;
  vm.entry("chrEnableReloadLocator", [g.location.id, door, 0]);
  await new Promise((r) => setTimeout(r, 300));
  const shut = g.status.prompt;
  vm.entry("chrEnableReloadLocator", [g.location.id, door, 1]);

  // Send someone from the town to the port.
  const moses = session.characterAt(session.indexOf("Moses Blinman"));
  const absent = !g.people.some((p: any) => p.sheet === moses);
  vm.entry("ChangeCharacterAddressGroup", [moses, "Oxbay_port", "goto", "goto1"]);
  await g.enter("Oxbay_port", "reload", door);
  const arrived = g.people.some((p: any) => p.sheet === moses);
  return { ms, money, begun, dockside, door, before, shut, absent, arrived };
});
console.log("  story", JSON.stringify(story));
check("a new game starts the scripts again", story.money === "1000", story.money);
check("entering the port fires the story's first quest", story.begun);
check("a door the scripts shut is not offered", story.before.startsWith("E") && story.shut !== story.before, [story.before, story.shut]);
check("a character the scripts move is there, and gone from where they were", story.absent && story.arrived);

// The opening: Hatcher on the deck, from the top, through the real dialog.
await page.evaluate(() => (window as any).potc.newGame());
await page.waitForFunction(() => {
  const g = (window as any).potc;
  return !g.loading && g.status.dialog;
}, undefined, { timeout: 20000 }).catch(() => {});
const deck = await page.evaluate(() => {
  const g = (window as any).potc;
  return { location: g.location.id, dialog: g.status.dialog, speaker: g.speaker?.def.id, people: g.people.map((p: any) => p.def.id) };
});
console.log("  deck", JSON.stringify(deck).slice(0, 300));
check("a new game opens on the deck", deck.location === "Tutorial_Deck", deck.location);
check("Hatcher comes over and starts talking", deck.speaker === "Malcolm Hatcher", deck.speaker);
await page.screenshot({ path: path.join(out, "tutorial-01-hatcher.png") });

console.log(errors.length ? `errors (${errors.length}):\n${[...new Set(errors)].slice(0, 8).join("\n")}` : "no page errors");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * The other captains at sea, on the real game: a squadron off Oxbay left alone, struck, fighting, running and going
 * round the island, a companion's station and orders, and shot running out. Needs a running dev server.
 */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: process.argv.includes("--show") ? { width: 1280, height: 720 } : { width: 640, height: 360 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (/AIAttack|Group_|Ship_Set|GetRelation|SetCharacterRelation/.test(m.text())) errors.push(m.text().slice(0, 300));
});
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

const start = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, mainIndex, player } = g.session;
  g.shops.ui.close();
  player.path("quest", false).children.delete("story_leavingoxbay");
  vm.entry("Group_CreateGroup", ["Squadron"]);
  for (const id of ["Remy Gatien", "Yves Giner", "Begon Monchaty"]) {
    vm.entry("Group_AddCharacter", ["Squadron", id]);
    vm.entry("SetCharacterRelationBoth", [mainIndex, g.session.indexOf(id), vm.defines.get("relation_friend")]);
  }
  vm.entry("Group_SetGroupCommander", ["Squadron", "Remy Gatien"]);
  vm.entry("Group_SetAddress", ["Squadron", "Oxbay", "Quest_Ships", "Quest_Ship_7"]);
  const mate = g.session.characters.find((c: any) => c?.get?.("id") === "Ewan Glover");
  if (toNum(mate.get("Ship.Type")) >= 0) vm.call("SetCompanionIndex", [player, 1, Number(mate.get("index"))]);
  function toNum(v: string) { return v === "" ? -1 : Number(v); }
  await g.enterSea("Oxbay", "reload_1");
  g.forts = []; // the fort has its own test
  // Time runs only as the test says, and nobody comes aboard or goes down.
  const frame = g.updateBattle.bind(g);
  const w = window as any;
  g.frame = () => {};
  g.startBoarding = async () => {};
  g.spillCargo = () => {};
  w.fired = [];
  const launch = Object.getPrototypeOf(g).launch;
  g.launch = function (balls: any[]) {
    w.fired.push(balls[0].owner);
    launch.call(this, balls);
  };
  w.sea = (seconds: number, each?: () => void, dt = 0.05) => {
    for (let t = 0; t < seconds; t += dt) {
      g.helm.step(dt, 0, g.wind);
      frame(dt, false);
      each?.();
    }
  };
  g.windBase = null; // no wavering
  g.wind = { angle: 1, speed: 18 }; // a fresh breeze, whatever the day's weather
  w.foes = () => g.enemies.filter((e: any) => !e.friend);
  w.gap = (a: any, b: any) => Math.hypot(a.x - b.x, a.z - b.z);
  w.tasks = () => w.foes().map((e: any) => g.shops.shipTask(e.captain).task);
  g.helm.sail = 0;
  g.helm.speed = 0;
  const before = w.foes().map((e: any) => ({ x: e.war.helm.x, z: e.war.helm.z }));
  w.sea(20);
  return {
    foes: w.foes().length, friends: g.enemies.length - w.foes().length, tasks: w.tasks(), points: g.seaChart?.points.length,
    moved: w.foes().map((e: any, i: number) => Math.round(w.gap(e.war.helm, before[i]))), fired: w.fired.length,
  };
});
check("the squadron is at sea, and the island has its chart", start.foes === 3 && start.points > 20, start);
check("left alone, without orders, they lie still and hold their fire", start.moved.every((m: number) => m < 5) && start.fired === 0, start);

const fight = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = window as any;
  const [lead] = w.foes();
  g.flagship.hp = 100; // far weaker than they are, but not to be sunk
  g.flagship.invulnerable = true;
  g.helm.x = lead.war.helm.x + 300;
  g.helm.z = lead.war.helm.z;
  const calm = w.tasks();
  g.provoked(w.foes()[1].war, g.flagship);
  const tasks = w.tasks();
  let nearest = Infinity;
  let ashore = 0;
  w.sea(240, () => {
    for (const e of w.foes()) {
      if (e.war.sinking) continue;
      nearest = Math.min(nearest, w.gap(e.war.helm, g.helm));
      if (e.war.helm.aground) ashore++;
    }
  });
  return { calm, tasks, nearest: Math.round(nearest), volleys: w.fired.filter((o: any) => o !== g.flagship).length, ashore, alive: w.foes().filter((e: any) => !e.war.sinking).length };
});
check("struck by a weaker ship, all of them attack", fight.tasks.every((t: string) => t === "attack"), fight);
check("they close, and fire", fight.nearest < 300 && fight.volleys > 3, fight);

const flight = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = window as any;
  for (const e of w.foes()) if (!e.war.sinking) e.war.hp = 200;
  g.flagship.hp = 5000;
  const [lead] = w.foes().filter((e: any) => !e.war.sinking);
  g.helm.x = lead.war.helm.x + 100;
  g.helm.z = lead.war.helm.z;
  w.sea(6);
  const tasks = w.tasks();
  const gap = Math.round(w.gap(lead.war.helm, g.helm));
  w.sea(120);
  return { tasks, gap, after: Math.round(w.gap(lead.war.helm, g.helm)) };
});
check("beaten down beside a strong ship, they break off and run", flight.tasks.includes("runaway") && flight.after > flight.gap + 150, flight);

const round = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = window as any;
  const e = w.foes()[0];
  const { minX, maxX, minZ, maxZ } = g.seaChart.box;
  g.helm.x = 9000;
  g.helm.z = 9000;
  // From one side of Oxbay to the other, with the island square in the way.
  const z = (minZ + maxZ) / 2;
  const h = e.war.helm;
  Object.assign(h, { x: minX - 150, z, yaw: Math.PI / 2, speed: 0, rotate: 0 });
  e.war.hp = 1000;
  const goal = { x: maxX + 150, z };
  g.session.vm.entry("Ship_SetTaskMove", [1, Number(e.captain.get("index")), goal.x, goal.z]);
  const blocked = g.seaChart.trace(h, goal) < 1;
  let near = Infinity;
  let aground = 0;
  let time = 0;
  const t0 = performance.now();
  while (near > 80 && time < 3000 && performance.now() - t0 < 60000) {
    w.sea(5, () => { if (h.aground) aground++; }, 0.1);
    time += 5;
    near = Math.min(near, w.gap(h, goal));
  }
  return { blocked, near: Math.round(near), time, aground, ms: Math.round(performance.now() - t0), at: [Math.round(h.x), Math.round(h.z)], from: Math.round(minX - 150), goal };
});
check("sent to the far side of the island, she finds the way round it", round.blocked && round.near <= 80 && round.aground < round.time * 10 * 0.03, round);

const mate = await page.evaluate(async () => {
  const g = (window as any).potc;
  const w = window as any;
  const at = g.enemies.findIndex((e: any) => e.friend);
  if (at < 0) return null;
  const mate = g.enemies[at];
  mate.war.invulnerable = true; // she is only a sloop
  const foe = w.foes().find((e: any) => !e.war.sinking);
  const task = () => g.taskFor(mate, g.flagship).kind;
  g.helm.x = 3000; g.helm.z = -3000;
  mate.war.helm.x = 3000; mate.war.helm.z = -3500; mate.war.helm.speed = 0;
  foe.war.helm.x = 3000; foe.war.helm.z = mate.war.helm.z + 350; foe.war.hp = 1000;
  foe.war.invulnerable = true; // or she sinks, and leaves the list
  g.session.vm.entry("Ship_SetTaskDrift", [1, Number(foe.captain.get("index"))]);
  const station = task();
  w.sea(90);
  const kept = Math.round(w.gap(mate.war.helm, g.helm));
  const row = g.seaMenuState();
  await g.carryOut({ kind: "companion", id: "Attack", ship: at, target: g.enemies.indexOf(foe) });
  const attack = task();
  w.fired = [];
  foe.war.helm.x = mate.war.helm.x + 250; // off her beam, near enough
  foe.war.helm.z = mate.war.helm.z;
  w.sea(150);
  const shots = w.fired.filter((o: any) => o === mate.war).length;
  await g.carryOut({ kind: "companion", id: "HeaveToDrift", ship: at });
  const drift = task();
  w.sea(5);
  const sail = mate.war.helm.sail;
  await g.carryOut({ kind: "companion", id: "Defend", ship: at, target: -1 });
  return { station, kept, companions: row.companions.length, defend: row.defendTargets.length, notes: [row.notes.sea_Attack, row.notes.sea_HeaveToDrift], attack, shots, drift, sail, back: task() };
});
check("a companion keeps two hundred metres off", !!mate && mate.station === "follow" && mate.kept > 120 && mate.kept < 330, mate);
check("told to attack she does, told to lie to she furls, told to defend she comes back", !!mate && mate.attack === "attack" && mate.shots > 0 && mate.drift === "none" && mate.sail === 0 && mate.back === "follow", mate);
check("her orders are on the menu", !!mate && mate.companions === 1 && mate.defend >= 1 && mate.notes[0] === "Attack", mate);

const turned = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = window as any;
  const mate = g.enemies.find((e: any) => e.friend);
  const { player, vm } = g.session;
  const standing = () => Number(player.get("reputation"));
  const companions = () => Number(vm.call("GetCompanionQuantity", [player]));
  const before = { reputation: standing(), companions: companions() };
  g.provoked(mate.war, g.flagship);
  const struck = { reputation: standing(), companions: companions(), friend: mate.friend };
  mate.captain.set("CompanionEnemyEnable", "1"); // Character_SetCompanionEnemyEnable, as Virgile Boon's quest does
  g.provoked(mate.war, g.flagship);
  const after = { reputation: standing(), companions: companions(), friend: mate.friend, hostile: mate.hostile, group: mate.group, task: g.shops.shipTask(mate.captain).task };
  mate.war.invulnerable = false;
  mate.war.sinking = true; // out of the way of what follows
  w.sea(0.2);
  return { before, struck, after };
});
check("struck by the player, a companion stays, at the cost of reputation", turned.struck.reputation === turned.before.reputation - 1 && turned.struck.friend && turned.struck.companions === turned.before.companions, turned);
check("one that may turn does, and attacks", !turned.after.friend && turned.after.hostile && turned.after.companions === turned.before.companions - 1 && turned.after.task === "attack", turned);

const dry = await page.evaluate(() => {
  const g = (window as any).potc;
  const w = window as any;
  const foe = w.foes().find((e: any) => !e.war.sinking);
  for (const c of g.shops.charges) g.shops.spendShot(foe.captain, c, g.shops.shotAboard(foe.captain, c));
  w.fired = [];
  g.helm.x = foe.war.helm.x + 150;
  g.helm.z = foe.war.helm.z;
  g.session.vm.entry("Ship_SetTaskAttack", [1, Number(foe.captain.get("index")), g.session.mainIndex]);
  w.sea(12);
  return { task: g.shops.shipTask(foe.captain).task, fired: w.fired.filter((o: any) => o === foe.war).length };
});
check("with no shot left she neither fires nor stays", dry.task === "runaway" && dry.fired === 0, dry);

console.log("errors", errors.slice(0, 8));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

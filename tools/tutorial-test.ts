import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Plays the game's opening from New Game, through its own scripts, with both ways off the ship. */
const show = process.argv.includes("--show"); // a real window to watch
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  if (r.status() === 404) errors.push(`404 ${decodeURIComponent(r.url().split("/game/").pop() ?? r.url())}`);
});
page.on("console", (m) => {
  if ((m.type() === "error" || m.type() === "warning") && !m.text().startsWith("Failed to load resource")) errors.push(m.text());
});

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
  if (!ok) failures++;
};

await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 120000 });
await page.waitForFunction(() => (window as any).potc?.shops?.ui.open, undefined, { timeout: 30000 });
await page.evaluate(() => (window as any).potc.shops.ui.close()); // the main menu
await page.evaluate(() => ((window as any).potc.onVideo = null)); // movies would hold the map; they are checked elsewhere
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));

const talking = (p: Page, timeout = 20000) =>
  p
    .waitForFunction(() => {
      const g = (window as any).potc;
      return !g.loading && g.status.dialog;
    }, undefined, { timeout })
    .then(() => true)
    .catch(() => false);

/** Follows the answers that go to these nodes, in order, or the only one on offer. */
const say = (...nodes: string[]) =>
  page.evaluate(async (nodes) => {
    const g = (window as any).potc;
    const heard: string[] = [];
    for (const node of nodes) {
      const line = g.status.dialog;
      if (!line) return heard;
      heard.push(line.text.slice(0, 40));
      const index = line.links.findIndex((l: any) => l.go.toLowerCase() === node.toLowerCase());
      g.chooseAnswer(index < 0 ? 0 : index);
      await new Promise((r) => setTimeout(r, 50));
    }
    return heard;
  }, nodes);

const newGame = async () => {
  await page.evaluate(() => (window as any).potc.newGame());
  check("Hatcher opens the conversation", await talking(page));
};

await newGame();
const empty = await page.evaluate(() => {
  const { session } = (window as any).potc;
  const items = session.player.path("Items", false);
  return { items: items ? [...items.children.keys()] : [], blade: session.player.get("equip.blade") };
});
check("a new game starts with empty hands", !empty.items.includes("blade1") && !empty.blade, empty);
await say("start1", "start2", "start3", "start4", "exit", "exit");
await page.waitForTimeout(300);
const told = await page.evaluate(() => {
  const g = (window as any).potc;
  return { dialog: !!g.status.dialog, sword: g.fightLocked, quests: g.session.player.get("quest.tutorial.Spyglass") };
});
check("the first talk ends and leaves the player free", !told.dialog, told);

// The chest Hatcher points to.
const chest = await page.evaluate(async () => {
  const g = (window as any).potc;
  const box = g.locators.find((l: any) => l.groupName.toLowerCase() === "box");
  g.player.place(g.mesh, { x: box.matrix[12], y: box.matrix[13], z: box.matrix[14] }, 0);
  await new Promise((r) => setTimeout(r, 300));
  await g.interact();
  await new Promise((r) => setTimeout(r, 800));
  const open = g.shops.ui.open;
  g.shops.ui.boxUse();
  await new Promise((r) => setTimeout(r, 300));
  if (g.shops.ui.open) g.shops.ui.boxUse();
  await new Promise((r) => setTimeout(r, 300));
  const { player } = g.session;
  return { open, money: player.get("money"), items: [...(player.path("Items", false)?.children.keys() ?? [])], nearby: g.nearbyBox, prompt: g.status.prompt, box: g.locators.filter((l: any) => l.groupName.toLowerCase() === "box").map((l: any) => l.name), there: g.shops.place(g.location.id).path("box1", false) ? [...g.shops.place(g.location.id).path("box1", false).children.keys()] : null };
});
check("the deck's chest holds what the quest put there", chest.open && chest.items.includes("pistol1") && chest.items.includes("spyglass1"), chest);

// The sword is not in the chest. Tutorial_Deck has it lying on the floor: items.randitem1.
const sword = await page.evaluate(async () => {
  const g = (window as any).potc;
  const lying = g.groundItems.map((i: any) => ({ x: i.x, y: i.y, z: i.z, drawn: !!i.object }));
  const item = g.groundItems[0];
  if (!item) return { lying, items: [] as string[] };
  g.player.place(g.mesh, { x: item.x, y: item.y, z: item.z }, 0);
  await new Promise((r) => setTimeout(r, 300));
  const prompt = g.status.prompt;
  await g.interact();
  await new Promise((r) => setTimeout(r, 300));
  return { lying, prompt, items: [...g.session.player.path("Items", false).children.keys()] };
});
check("the sword lies on the deck, and can be picked up", sword.items.includes("blade1"), sword);

await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  vm.call("EquipCharacterbyItem", [player, "blade1"]);
  vm.call("EquipCharacterbyItem", [player, "pistol1"]);
  await new Promise((r) => setTimeout(r, 500));
  const hatcher = g.people.find((p: any) => p.def.id === "Malcolm Hatcher");
  g.player.place(g.mesh, { x: hatcher.pos.x + 1, y: hatcher.pos.y, z: hatcher.pos.z }, 0);
  await new Promise((r) => setTimeout(r, 300));
  await g.interact();
});
check("he talks again, seeing the weapons", await talking(page, 5000));
await say("Swordplay", "Swordplay_1", "Exit");

// Both walk to their places, and he speaks when they are there.
check("he leads the player to the place for a fight, and speaks", await talking(page, 30000));
const walked = await page.evaluate(() => {
  const g = (window as any).potc;
  return { locked: g.fightLocked, text: g.status.dialog?.text };
});
console.log("  arrived", JSON.stringify(walked));
await say("NowHitMe_1", "Exit");
await page.waitForFunction(() => !(window as any).potc.status.dialog, undefined, { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(300);
const hit = await page.evaluate(async () => {
  const g = (window as any).potc;
  const hatcher = g.people.find((p: any) => p.def.id === "Malcolm Hatcher");
  const locked = g.fightLocked;
  const start = hatcher.fighter.hp;
  hatcher.fighter.hp = 250; // what the sword would do
  return { locked, start };
});
check("the scripts gave him 400 hp and the sword back", !hit.locked && hit.start === 400, hit);
check("hurting him enough stops the fight and he speaks", await talking(page, 8000));
await say("Continue_ToSeriousFight", "Exit");
await page.waitForFunction(() => !(window as any).potc.status.dialog, undefined, { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(500);
const serious = await page.evaluate(() => {
  const g = (window as any).potc;
  const hatcher = g.people.find((p: any) => p.def.id === "Malcolm Hatcher");
  const state = { hostile: hatcher.hostile, hp: hatcher.fighter.hp, mine: g.fighter.hp, fighting: g.player.fighting };
  hatcher.fighter.hp = 190;
  return state;
});
check("the serious fight starts, at 400 each, and he attacks", serious.hostile && serious.hp > 390 && serious.mine > 390 && serious.fighting, serious);
check("beating him ends it and he speaks", await talking(page, 8000));
await page.screenshot({ path: path.join(out, "tutorial-02-after-fight.png") });
await say("OutOfThisShip", "FuckTheSkillsLetsGo", "exit", "exit", "exit");
const left = await page.waitForFunction(() => {
  const g = (window as any).potc;
  return !g.loading && g.location.id.toLowerCase() === "oxbay_port";
}, undefined, { timeout: 15000 }).then(() => true).catch(() => false);
const port = await page.evaluate(() => {
  const g = (window as any).potc;
  const { player } = g.session;
  return { location: g.location.id, dialog: g.status.dialog, quests: [...player.path("quest", false).children.keys()].filter((q: string) => /tut_/i.test(q)) };
});
check("the tutorial ends in Oxbay's port, with the next quests", left && port.quests.some((q: string) => /buyspyglass/i.test(q)), port);

// Clicking an item moves the focus to Equip, which does nothing with "back" of its own.
const inventory = await page.evaluate(async () => {
  const g = (window as any).potc;
  // Hatcher comes to talk once the tutorial is over. That is for play, not for this.
  g.orders.delete(g.session.characterAt(g.session.indexOf("Malcolm Hatcher")));
  if (g.status.dialog) g.closeDialog();
  await g.shops.openMenuScreen("i_items");
  await new Promise((r) => setTimeout(r, 300));
  const { ui } = g.shops;
  // The gun is equipped by now, so its button should offer to release it.
  const size = Number(ui.root.get("itemslist.ListSize"));
  const row = Array.from({ length: size }, (_, i) => ui.root.get(`itemslist.pic${i + 1}.img2`)).indexOf("usedflag");
  g.shopAction(() => ui.gridClick("ITEMSLIST", Math.max(row, 0)));
  await new Promise((r) => setTimeout(r, 300));
  return { row, label: ui.node("EQUIP_BUTTON").label, flags: Array.from({ length: size }, (_, i) => ui.root.get(`itemslist.pic${i + 1}.img2`)), images: Array.from({ length: size }, (_, i) => ui.root.get(`itemslist.pic${i + 1}.img1`)) };
});
console.log(`  inventory ${JSON.stringify(inventory)}`);
await page.screenshot({ path: path.join(out, "tutorial-07-items.png") });
// One press, with the real keys, from the Equip button.
const pressBack = async (key: string) => {
  await page.evaluate(() => (window as any).potc.shops.ui.select("EQUIP_BUTTON"));
  await page.keyboard.press(key);
  await page.waitForTimeout(600);
  return page.evaluate(() => {
    const { ui } = (window as any).potc.shops;
    return ui.open && !!ui.node("I_ITEMS");
  });
};
const backOut = await pressBack("KeyE");
await page.evaluate(async () => {
  const { shops } = (window as any).potc;
  shops.ui.close();
  shops.nextMenu = null;
  await shops.openMenuScreen("i_items");
  await new Promise((r) => setTimeout(r, 300));
  shops.ui.frame();
});
const backOutEsc = await pressBack("Escape");
await page.evaluate(() => {
  const { shops } = (window as any).potc;
  if (shops.ui.open) shops.ui.close();
  shops.nextMenu = null;
});
check("Esc leaves the inventory from the Equip button too", backOutEsc);
check("back leaves the inventory from the Equip button", backOut, inventory.row);
check("the button offers to release what is equipped", /release/i.test(inventory.label), inventory.label);
await page.waitForTimeout(300);

// The feather only lasts ten seconds.
const feather = await page.evaluate(() => (window as any).potc.overlayView(0).hud.icons);
check("a new logbook entry shows the feather", feather.includes(1), feather);

// F2 as the player uses it: the menu, then every button, the first with the real mouse.
const opened = () =>
  page
    .waitForFunction(() => {
      const g = (window as any).potc;
      return g.shops.ui.open && !g.shopOpening;
    }, undefined, { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
await page.evaluate(() => {
  const g = (window as any).potc;
  if (g.shops.ui.open) g.shops.ui.close();
  g.openSelectMenu();
});
check("F2 opens its menu", await opened());
const buttons: Record<string, string> = {
  I_CHARACTER: "SKILLCHANGER",
  I_SHIP: "",
  I_SHIPHOLD: "",
  I_PASSENGER: "",
  I_QUESTBOOK: "QUEST_TITLE",
  I_TRADEBOOK: "",
  I_NATIONS: "",
  I_ITEMS: "",
};
const openedBy: Record<string, string> = {};
for (const button of Object.keys(buttons)) {
  await page.waitForFunction((b) => {
    const g = (window as any).potc;
    return g.shops.ui.open && !!g.shops.ui.node(b);
  }, button, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(200); // the screen's canvas takes clicks from the next frame
  if (button === "I_CHARACTER") {
    const rect = await page.evaluate((b) => (window as any).potc.shops.ui.node(b).value("position"), button);
    const [l, t, r, u] = rect.split(",").map(Number);
    const scale = 720 / 540; // the 720x540 screen fills the 720 pixel window's height
    await page.mouse.click(160 + ((l + r) / 2 + 40) * scale, ((t + u) / 2 + 30) * scale);
  } else await page.evaluate((b) => (window as any).potc.shopCommand(b, "click"), button);
  await page.waitForTimeout(500);
  await opened();
  openedBy[button] = await page.evaluate((b) => {
    const { ui } = (window as any).potc.shops;
    return ui.open && !ui.node(b) ? ui.current || "no selectable node" : "";
  }, button);
  await page.evaluate(() => {
    const g = (window as any).potc;
    g.shopCommand(g.shops.ui.current, "deactivate");
  });
  await page.waitForTimeout(500);
  await opened();
}
console.log(`  F2 ${JSON.stringify(openedBy)}`);
for (const [button, screen] of Object.entries(openedBy)) check(`${button} opens its screen`, !!screen, screen);
await page.evaluate(() => {
  const g = (window as any).potc;
  g.shops.nextMenu = null;
  if (g.shops.ui.open) g.shops.ui.close();
});
await page.waitForTimeout(300);

// The player's log and character screens, as F2 reaches them.
const book = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { ui } = g.shops;
  const icons = g.overlayView(0).hud.icons;
  await g.shops.openMenuScreen("i_questbook");
  await new Promise((r) => setTimeout(r, 300));
  const { player } = g.session;
  return {
    icons,
    titles: ui.questTitles.map((q: any) => q.title),
    done: ui.questTitles.filter((q: any) => q.complete).map((q: any) => q.title),
    hull: player.get("Ship.HP"),
    chocolate: g.session.vm.call("GetCargoGoods", [player, g.session.vm.defines.get("good_chocolate")]),
  };
});
await page.screenshot({ path: path.join(out, "tutorial-04-questbook.png") });
const page2 = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { ui } = g.shops;
  ui.clickQuest("QUEST_TITLE", 0);
  await new Promise((r) => setTimeout(r, 300));
  return ui.questPage.slice(0, 80);
});
await page.screenshot({ path: path.join(out, "tutorial-05-questtext.png") });
check("the quest log lists the tutorial's quests, with text", book.titles.includes("Buy a new spyglass") && page2.length > 10, { book, page2 });
check("nothing in the log starts out done", book.done.length === 0, book.done);
check("the ship starts damaged and with its cargo, as those quests need", Number(book.hull) === 300 && Number(book.chocolate) === 100, [book.hull, book.chocolate]);
const skills = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { ui } = g.shops;
  ui.close();
  const free = g.session.player.get("skill.freeskill");
  await g.shops.openMenuScreen("i_character");
  await new Promise((r) => setTimeout(r, 200));
  ui.clickChanger("SKILLCHANGER", 2);
  await new Promise((r) => setTimeout(r, 300));
  return { free, rect: ui.node("B_SKILLUP").rect, use: ui.node("B_SKILLUP").use };
});
await page.screenshot({ path: path.join(out, "tutorial-06-skills.png") });
await page.evaluate(() => (window as any).potc.shops.ui.close());
check("the character screen offers the + on a skill", skills.use && !!skills.rect, skills);

// The other way off: skip it at the first chance.
await newGame();
await say("start1", "Skip_tutorial", "exit", "exit", "exit", "exit");
const skipped = await page.waitForFunction(() => {
  const g = (window as any).potc;
  return !g.loading && g.location.id.toLowerCase() === "oxbay_port";
}, undefined, { timeout: 15000 }).then(() => true).catch(() => false);
await page.waitForTimeout(800);
const after = await page.evaluate(() => {
  const g = (window as any).potc;
  const { player } = g.session;
  return { location: g.location.id, money: player.get("money"), blade: player.get("equip.blade"), gun: player.get("equip.gun"), hp: g.fighter.hp };
});
check("skipping lands in the port with the kit", skipped && after.blade === "blade1" && after.gun.toLowerCase() === "pistol1", after);
const draws = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.toggleFight();
  await new Promise((r) => setTimeout(r, 1500));
  const fighting = g.player.fighting;
  if (fighting) g.toggleFight();
  return fighting;
});
check("and the sword draws", draws);

const errand = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  vm.call("GiveItem2Character", [player, "Spyglass2"]);
  await g.shops.openMenuScreen("i_character");
  await new Promise((r) => setTimeout(r, 200));
  g.shops.ui.close();
  await new Promise((r) => setTimeout(r, 300));
  return { done: player.get("QuestInfo.Tutorial_SpyGlass.Complete"), first: [...player.path("QuestInfo", false).children.keys()][0] };
});
check("closing a screen checks the quests: the spyglass errand is done", Number(errand.done) === 1, errand);

// Sailing away ends the tutorial errands: Story_leavingOxbay deletes them.
const sailed = await page.evaluate(async () => {
  const g = (window as any).potc;
  const link = g.location.reloads.find((r: any) => g.shops.island(r.go));
  const door = g.locators.find((l: any) => l.groupName.toLowerCase() === "reload" && l.name === link.name);
  g.player.place(g.mesh, { x: door.matrix[12], y: door.matrix[13], z: door.matrix[14] }, 0);
  await new Promise((r) => setTimeout(r, 300));
  await g.interact();
  const t0 = performance.now();
  while (performance.now() - t0 < 40000 && (!g.mapShip || g.loading)) await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 500));
  return { map: !!g.mapShip, helm: !!g.helm, crew: g.session.player.get("Ship.Crew.Quantity"), captured: g.session.player.get("Quest.Story_OxbayCaptured") };
});
check("a new game's first departure goes to the map, after the invasion", sailed.map && !sailed.helm, sailed);
check("leaving Oxbay starts the main story", sailed.captured === "1", sailed.captured);
const occupied = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_port", "reload", "reload2_back");
  await new Promise((r) => setTimeout(r, 500));
  const french = g.people.find((p: any) => p.def.id === "Fra_occupant_05");
  return { french: !!french, english: g.people.some((p: any) => /^Ox_Soldier/.test(p.def.id)) };
});
check("Oxbay's port has French soldiers now, and no English", occupied.french && !occupied.english, occupied);

// What quests changed has to survive a save, on top of a game that went differently.
const saved = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  const door = g.location.reloads[0].name;
  vm.entry("chrEnableReloadLocator", [g.location.id, door, 0]);
  vm.entry("SetNationRelationBoth", [0, 1, 2]);
  const moses = g.session.characterAt(g.session.indexOf("Moses Blinman"));
  vm.entry("ChangeCharacterAddressGroup", [moses, "Oxbay_port", "goto", "goto1"]);
  const relation = vm.call("GetNationRelation", [0, 1]);
  const quests = [...player.path("quest", false).children.keys()];
  await g.saveGame("tutorial-test", "test");
  const size = (await g.shops.store.read("tutorial-test")).length;
  await g.newGame();
  await new Promise((r) => setTimeout(r, 500));
  const fresh = g.session.characterAt(g.session.indexOf("Moses Blinman")).get("location");
  await g.loadGame("tutorial-test");
  await new Promise((r) => setTimeout(r, 800));
  const now = g.session.player;
  return {
    size,
    fresh,
    location: g.location.id,
    shut: !vm.call("chrCheckReload", [vm.globals.get("locations")[vm.call("FindLocation", [g.location.id])], door]),
    moses: g.session.characterAt(g.session.indexOf("Moses Blinman")).get("location"),
    here: g.people.some((p: any) => p.def.id === "Moses Blinman"),
    relation: [relation, vm.call("GetNationRelation", [0, 1])],
    quests: quests.length === now.path("quest", false).children.size,
    dialog: !!g.status.dialog,
  };
});
console.log(`  saved ${JSON.stringify(saved)}`);
check("a save keeps doors, people, nations and quests", saved.shut && saved.moses === "Oxbay_port" && saved.here && saved.relation[0] === saved.relation[1] && saved.quests, saved);

// What quests wait on in the world: a marker reached, someone dead, a group wiped out, a ship sunk.
const waits = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { session } = g;
  const { vm, player } = session;
  const pending = (q: string) => !!player.path(`quest.${q}`, false);
  const wait = (q: string, kind: string, extra: Record<string, string>) => {
    player.set(`quest.${q}.win_condition.l1`, kind);
    for (const [k, v] of Object.entries(extra)) player.set(`quest.${q}.win_condition.l1.${k}`, v);
    player.set(`quest.${q}.win_condition`, q);
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await g.enter("Oxbay_town", "reload", "reload1");
  await sleep(500);

  const spot = g.locators.find((l: any) => l.groupName.toLowerCase() === "goto");
  wait("Test_locator", "locator", { location: "Oxbay_town", locator_group: "goto", locator: spot.name });
  vm.entry("QuestsCheck");
  const notYet = pending("Test_locator");
  g.player.place(g.mesh, { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }, 0);
  await sleep(400);
  const reached = !pending("Test_locator");

  const [one, two, three] = g.people.filter((p: any) => p.sheet && p.sheet !== player && !p.dead);
  wait("Test_death", "NPC_Death", { character: one.sheet.get("id") });
  vm.entry("QuestsCheck");
  const alive = pending("Test_death");
  vm.entry("LAi_KillCharacter", [one.sheet]);
  await sleep(400);
  const dead = { quest: !pending("Test_death"), body: one.dead };

  // LAi_group_SetCheck: the reaction runs when the last of the group falls, and not before.
  let done = 0;
  vm.native("CompleteQuestName", (_: any, [name]: any[]) => void (name === "Test_group" && done++));
  vm.entry("LAi_group_MoveCharacter", [two.sheet, "testgroup"]);
  vm.entry("LAi_group_MoveCharacter", [three.sheet, "testgroup"]);
  vm.entry("LAi_group_SetCheck", ["testgroup", "Test_group"]);
  vm.entry("LAi_KillCharacter", [two.sheet]);
  await sleep(300);
  const first = done;
  vm.entry("LAi_KillCharacter", [three.sheet]);
  await sleep(300);
  vm.natives.delete("completequestname");

  const nation = vm.globals.get("nations")[Number(three.sheet.get("nation"))].get("Name");
  g.shipSunk(three.sheet);
  await sleep(100);
  const sunk = vm.call("GetNationShipKilled", [player, nation]);
  return { notYet, reached, alive, dead, group: [first, done], sunk };
});
console.log(`  waits ${JSON.stringify(waits)}`);
check("a quest waiting on a marker fires there", waits.notYet && waits.reached, waits);
check("a quest waiting on a death fires, and the body falls", waits.alive && waits.dead.quest && waits.dead.body, waits.dead);
check("a group's quest fires on the last of them", waits.group[0] === 0 && waits.group[1] === 1, waits.group);
check("a sunk ship counts", Number(waits.sunk) === 1, waits.sunk);

// The tavern scene that used to trap the player: they sit, and it is they who speak first.
const tavern = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, player } = g.session;
  vm.entry("CompleteQuestName", ["silehard_Story_Oxbay_Captured_15"]);
  await g.enter("Oxbay_tavern", "reload", "reload1");
  await new Promise((r) => setTimeout(r, 500));
  const massoni = g.people.find((p: any) => p.def.id === "Valentin Massoni");
  const seated = massoni ? { walker: !!massoni.walker, clip: massoni.character.animator.actionName } : null;
  // Where his earlier talk leaves him, and what Node_5 sets up.
  massoni.sheet.set("Dialog.CurrentNode", "SitAndDrink").set("Dialog.TempNode", "SitAndDrink");
  vm.entry("CompleteQuestName", ["Story_SitAndDrinkWithMassoni"]);
  const t0 = performance.now();
  while (performance.now() - t0 < 6000 && !g.status.dialog) await new Promise((r) => setTimeout(r, 100));
  const sit = g.locators.find((l: any) => l.groupName.toLowerCase() === "sit" && l.name.toLowerCase() === "sit4");
  return {
    seated,
    speaker: g.speaker?.def.id,
    text: g.status.dialog?.text?.slice(0, 50),
    clip: g.character.animator.actionName,
    onChair: Math.hypot(g.player.pos.x - sit.matrix[12], g.player.pos.z - sit.matrix[14]) < 0.1,
    held: player.get("location.locator"),
  };
});
console.log(`  tavern ${JSON.stringify(tavern)}`);
check("Massoni sits at the table", !!tavern.seated && !tavern.seated.walker, tavern.seated);
check("the player sits with him and the talk starts", tavern.speaker === "Valentin Massoni" && tavern.onChair, tavern);
await page.screenshot({ path: path.join(out, "tutorial-03-tavern.png") });
const leaves = await page.evaluate(async () => {
  const g = (window as any).potc;
  for (let i = 0; i < 12 && g.status.dialog; i++) {
    g.chooseAnswer(0);
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 1500));
  while (g.loading) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 4000));
  const order = g.orders.get(g.session.player);
  const massoni = g.people.find((p: any) => p.def.id === "Valentin Massoni");
  const massoniOrder = massoni && g.orders.get(massoni.sheet);
  return { location: g.location.id, dialog: g.status.dialog?.text?.slice(0, 40), order, speaker: g.speaker?.def.id,
    massoniStanding: !!massoni?.walker && !massoniOrder?.sit };
});
console.log(`  after the talk ${JSON.stringify(leaves)}`);
check("the scene carries on out to the town, with no one left waiting", leaves.location.toLowerCase() === "oxbay_town", leaves);
check("Massoni leaves his chair behind when the scene moves to town", leaves.massoniStanding, leaves);

const jungle = await page.evaluate(async () => {
  const g = (window as any).potc;
  const massoni = g.session.characterAt(g.session.indexOf("Valentin Massoni"));
  const faust = g.session.characterAt(g.session.indexOf("Faust Gasquet"));
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = performance.now() + 20000;
  while (performance.now() < deadline && massoni.get("location").toLowerCase() !== "oxbay_town_exit") {
    if (g.status.dialog) g.chooseAnswer(0);
    await wait(100);
  }
  const leftTown = massoni.get("location").toLowerCase() === "oxbay_town_exit";
  if (!leftTown) return { leftTown, completed: false };
  await g.enter("Oxbay_town_exit", "reload", "reload3");
  const jungleDeadline = performance.now() + 60000;
  const handoffReady = () => faust.get("location").toLowerCase() === "falaise_de_fleur_port_01";
  while (performance.now() < jungleDeadline && !handoffReady()) {
    if (g.status.dialog) g.chooseAnswer(0);
    // Run the actor and quest clocks at a fixed step so software rendering cannot stall the walk.
    for (let i = 0; i < 20 && !g.status.dialog && !g.loading; i++) {
      g.updatePeople(0.05);
      g.updateEvents(0.05);
    }
    await wait(100);
  }
  return { leftTown, completed: handoffReady(),
    node: massoni.get("Dialog.CurrentNode"), order: g.orders.get(massoni)?.kind };
});
check("Massoni leads the player out of Oxbay and reaches his final conversation", jungle.leftTown && jungle.completed, jungle);

const fleur = await page.evaluate(async () => {
  const g = (window as any).potc;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await g.enter("Falaise_de_fleur_port_01", "reload", "sea_back");
  for (let i = 0; i < 80; i++) {
    if (g.status.dialog && g.speaker?.def.id === "Faust Gasquet") g.chooseAnswer(0);
    g.updatePeople(0.05);
    g.updateEvents(0.05);
    if (g.session.player.get("quest.main_line") === "GetAGramotaFromBerangere" &&
        !g.status.dialog && !g.orders.get(g.session.player)) break;
    await wait(50);
  }
  await g.enter("Falaise_de_fleur_tavern", "reload", "reload1");
  const keeper = g.people.find((person: any) => person.def.id === "Antoine Lebretton");
  if (!keeper) return { room: false, upstairs: false, speaker: "" };
  await g.talk(keeper);
  const answer = (node: string) => g.status.dialog?.links.findIndex((link: any) => link.go === node) ?? -1;
  for (const node of ["node_1", "node_2", "vine", "rumours"]) {
    const index = answer(node);
    if (index >= 0 && answer("room") < 0) g.chooseAnswer(index);
  }
  const room = answer("room");
  if (room < 0) return { room: false, upstairs: false, speaker: g.speaker?.def.id, links: g.status.dialog?.links };
  g.chooseAnswer(room);
  for (let i = 0; i < 8 && g.status.dialog; i++) {
    g.chooseAnswer(0);
    await wait(100);
  }
  const upstairs = g.session.vm.call("FindLocation", ["Falaise_de_fleur_tavern"]);
  const door = g.session.vm.globals.get("locations")[upstairs].get("reload.l2.go");
  if (door !== "Falaise_de_fleur_tavern_upstairs") return { room: true, upstairs: false, speaker: "" };
  await g.enter(door, "reload", "reload1");
  for (let i = 0; i < 80 && !g.status.dialog; i++) {
    g.updateQuests(0.05);
    g.updatePeople(0.05);
    g.updateEvents(0.05);
    await wait(50);
  }
  return { room: true, upstairs: true, speaker: g.speaker?.def.id, text: g.status.dialog?.text };
});
check("Fleur's keeper opens the upstairs room and Berangere starts his conversation",
  fleur.room && fleur.upstairs && fleur.speaker === "Amiel Berangere" && !!fleur.text, fleur);

console.log(errors.length ? `errors (${errors.length}):\n${[...new Set(errors)].slice(0, 12).join("\n")}` : "no page errors");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

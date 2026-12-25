import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DialogSession } from "../src/engine/dialog";
import type { Order } from "../src/engine/actors";
import { CharacterGroups, installGroups } from "../src/engine/groups";
import { dumpObj, dumpTables, packOrder, QUEST_TABLES, restoreTables, unpackOrder } from "../src/engine/savegame";
import { liveModels, parseLocations } from "../src/engine/locations";
import { bootStory, completeQuest, doorOpen, location, questNames } from "../src/engine/story";
import { Obj, toNumber } from "../src/script/vm";
import { Shops } from "../src/ui/shop";
import { parseQuestTexts } from "../src/ui/xinterface";

const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function find(root: string, file: string): string | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

const groups = new CharacterGroups<object>();

describe("booting the real game", () => {
  let session: DialogSession;
  let shops: Shops;

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
    await bootStory(session, shops.ui, (vm) => installGroups(vm, groups, () => null));
  }, 60000);

  it("builds the game's tables", () => {
    const table = session.vm.globals.get("characters") as unknown as Obj[];
    expect(table.filter((c) => c instanceof Obj && c.get("id")).length).toBeGreaterThan(400);
    expect(location(session, "Oxbay_town")?.get("id")).toBe("Oxbay_town");
    expect(location(session, "no such place")).toBeNull();
  });

  it("makes the scripts' Blaze the player, holding the story's opening quests", () => {
    expect(session.player.get("id")).toBe("Blaze");
    expect(session.vm.call("GetMainCharacter")).toBe(session.player);
    expect(questNames(session)).toContain("tut_start");
  });

  it("finds characters by id in the real table", () => {
    const index = toNumber(session.vm.call("GetCharacterIndex", ["Malcolm Hatcher"]));
    expect(index).toBeGreaterThan(0);
    expect((session.vm.call("GetCharacter", [index]) as Obj).get("id")).toBe("Malcolm Hatcher");
  });

  it("keeps the dialog and interface objects the port holds", async () => {
    const line = await session.start(session.characterAt(session.indexOf("Moses Blinman")));
    expect(line?.text).not.toBe("");
    expect(line?.links.length).toBeGreaterThan(0);
    expect(session.vm.globals.get("gameinterface")).toBe(shops.ui.root);
  });

  it("shuts and opens a door as the scripts do", () => {
    const { vm } = session;
    const door = location(session, "Oxbay_town")!.get("reload.l1.name");
    expect(doorOpen(session, "Oxbay_town", door)).toBe(true);
    vm.entry("chrEnableReloadLocator", ["Oxbay_town", door, 0]);
    expect(doorOpen(session, "Oxbay_town", door)).toBe(false);
    vm.entry("chrEnableReloadLocator", ["Oxbay_town", door, 1]);
    expect(doorOpen(session, "Oxbay_town", door)).toBe(true);
    expect(doorOpen(session, "no such place", door)).toBe(true);
  });

  it("moves a character with ChangeCharacterAddress", () => {
    const moses = session.characterAt(session.indexOf("Moses Blinman"));
    const home = [moses.get("location"), moses.get("location.group"), moses.get("location.locator")];
    session.vm.entry("ChangeCharacterAddressGroup", [moses, "Oxbay_port", "goto", "goto1"]);
    expect(moses.get("location")).toBe("Oxbay_port");
    expect(moses.get("location.locator")).toBe("goto1");
    session.vm.entry("ChangeCharacterAddressGroup", [moses, ...home]);
  });

  it("runs a delayed quest when its time comes", () => {
    const events = session.events!;
    let ran = 0;
    const real = session.vm.natives.get("completequestname");
    session.vm.native("CompleteQuestName", (_, [name]) => void (name === "Test_delay" && ran++));
    session.vm.entry("LAi_QuestDelay", ["Test_delay", 2]);
    events.run("LAi_QuestDelayProcess", [1]);
    expect(ran).toBe(0);
    events.run("LAi_QuestDelayProcess", [1.5]);
    expect(ran).toBe(1);
    session.vm.natives.delete("completequestname");
    if (real) session.vm.native("CompleteQuestName", real);
  });

  it("runs the quests a conversation left for its end", async () => {
    const events = session.events!;
    let ran = 0;
    session.vm.native("CompleteQuestName", (_, [name]) => void (name === "Test_exit" && ran++));
    await session.start(session.characterAt(session.indexOf("Moses Blinman")));
    session.vm.entry("AddDialogExitQuest", ["Test_exit"]);
    session.exit();
    expect(ran).toBe(0);
    events.update(0.1);
    expect(ran).toBe(1);
    session.vm.natives.delete("completequestname");
  });

  it("completes the actor's quest inside DialogExit, before the rest of the dialog's node", async () => {
    // Camilo Machado: machado_back_to_hovernor_type runs in DialogExit, then blaze_exit_from_machado sets main_line.
    const seen: string[] = [];
    await session.start(session.characterAt(session.indexOf("Camilo Machado")));
    session.player.set("quest.main_line", "blaze_talk_with_machado");
    session.onEnd = () => {
      seen.push(session.player.get("quest.main_line"));
      session.player.set("quest.main_line", "night_for_rheims_house_complete");
    };
    expect(session.choose("blaze_exit_from_machado")).toBeNull();
    session.exit(); // a second DialogExit does nothing
    session.onEnd = () => {};
    expect(seen).toEqual(["blaze_talk_with_machado"]);
    expect(session.player.get("quest.main_line")).toBe("blaze_talk_with_machado_complete");
  });

  it("hands the player another character and back (SetMainCharacterIndex)", () => {
    // dagger_3: Danielle hears Rheims's last words herself; exit_after_speak_with_rheims gives the player Blaze again.
    const { vm } = session;
    const blaze = session.player;
    const home = session.mainIndex;
    const danielle = session.indexOf("Danielle");
    vm.call("SetMainCharacterIndex", [danielle]);
    expect(session.player.get("id")).toBe("Danielle");
    expect(vm.call("GetMainCharacter")).toBe(session.player);
    expect(vm.call("GetMainCharacterIndex")).toBe(danielle);
    expect(blaze.get("MainCharacter")).toBe("0");
    vm.call("SetMainCharacterIndex", [home]);
    expect(session.player).toBe(blaze);
    expect(blaze.get("MainCharacter")).toBe("1");
  });

  it("keeps world handlers when a screen closes, and lets a screen hear its own", () => {
    const events = session.events!;
    const { vm } = session;
    let heard = 0;
    vm.native("Test_handler", () => void heard++);
    events.inside(() => void vm.call("SetEventHandler", ["Test_event", "Test_handler", 0]));
    shops.ui.close();
    events.fire("Test_event");
    expect(heard).toBe(1);
    vm.call("Event", ["Test_event"]);
    expect(heard).toBe(2);
    events.off("Test_event", "Test_handler");
  });

  it("sends the player where a quest says, and runs what waits for arrival", () => {
    const { vm } = session;
    const events = session.events!;
    let trip: string[] = [];
    let ran = 0;
    session.onReload = (...where) => (trip = where);
    vm.native("CompleteQuestName", (_, [name]) => void (name === "Test_arrive" && ran++));
    vm.entry("DoQuestReloadToLocation", ["Oxbay_town", "reload", "reload1", "Test_arrive"]);
    expect(trip).toEqual(["Oxbay_town", "reload", "reload1"]);
    expect(ran).toBe(0);
    events.fire("EventLoadLocation");
    expect(ran).toBe(1);
    session.vm.natives.delete("completequestname");
  });

  it("keeps what a quest did to the islands and the ship groups in a save", () => {
    const { vm } = session;
    completeQuest(session, "Story_VoyageToKhaelRoaBegan");
    const islands = vm.globals.get("islands") as Obj[];
    const khael = islands.find((i) => i.get("id") === "KhaelRoa")!;
    const pirates = () => (vm.globals.get("aigroups") as Obj[]).find((g) => g.get("id") === "Story_Pirate_Squadron");
    expect(khael.get("model")).toBe("KhaelRoa1");
    expect(pirates()).toBeDefined();
    const before = dumpObj(pirates()!);
    const saved = JSON.parse(JSON.stringify(dumpTables(vm.globals)));
    for (const name of QUEST_TABLES) expect(saved[name], name).toBeDefined();
    khael.set("model", "KhaelRoa");
    pirates()!.children.clear();
    restoreTables(vm.globals, saved);
    expect(khael.get("model")).toBe("KhaelRoa1");
    expect(dumpObj(pirates()!)).toEqual(before);
  });

  it("shows a place's models as the scripts have them now", () => {
    const dir = path.join(GAME, "PROGRAM/Locations/init");
    const table = parseLocations(readdirSync(dir).map((name) => ({ name, source: readFileSync(path.join(dir, name), "latin1") })));
    completeQuest(session, "begining"); // puts the stone door into the labyrinth
    const changed: string[] = [];
    let same = 0;
    for (const def of table.values()) {
      const live = location(session, def.id);
      if (!live) continue;
      const [day, night] = [liveModels(live, false), liveModels(live, true)];
      const alike = JSON.stringify([day.models, night.models]) === JSON.stringify([def.models, def.nightModels]) && day.models.every((m) => JSON.stringify(day.setups.get(m)) === JSON.stringify(def.setups.get(m)));
      if (alike) same++;
      else changed.push(def.id);
    }
    expect(changed).toEqual(["Labirint_3"]);
    expect(same).toBeGreaterThan(150);
    const labyrinth = location(session, "Labirint_3")!;
    expect(liveModels(labyrinth, false).setups.get("door")).toMatchObject({ locator: { group: "door", name: "door1" }, tech: "dLightModel" });
    completeQuest(session, "OnUse_Idol_2"); // and the idol takes it away
    expect(liveModels(labyrinth, false).models).not.toContain("door");
    expect(labyrinth.get("reload.l28.disable")).toBe("0");
  });

  it("knows how far each group sees, hears and calls", () => {
    const { vm } = session;
    vm.entry("LAi_group_Init"); // as every load does
    const { look, hear, say } = groups.group("monsters");
    expect([look, hear, say]).toEqual([10, 6, 15]);
    expect(groups.group("player")).toMatchObject({ look: 12, hear: 8, say: 20 });
    expect(groups.group("nobody set this")).toMatchObject({ look: 15, hear: 2.5, say: 5 });
    expect(groups.relationOf("monsters", "player")).toBe("enemy");
    vm.entry("LAi_group_FightGroups", ["A", "player", 0]);
    expect(groups.relationOf("a", "player")).toBe("enemy");
    expect(groups.group("a").hear).toBeGreaterThan(1e6);
  });

  it("keeps the errands quests have given in a save", () => {
    const cast = session.characters;
    const [danielle, blaze] = [cast[session.indexOf("Danielle")], cast[session.indexOf("Blaze")]];
    const orders: Order[] = [
      { kind: "dialog", to: blaze, quest: "Test", left: 20 },
      { kind: "animation", clip: "Ground_sitting", quest: "", left: Infinity },
      { kind: "goto", group: "reload", locator: "reload1", quest: "Q", left: 5, run: true, then: ["a", "b", "c"] },
      { kind: "stand", with: null },
      { kind: "attack", quest: "", to: danielle },
    ];
    for (const order of orders) expect(unpackOrder(JSON.parse(JSON.stringify(packOrder(order, cast))), cast)).toEqual(order);
  });

  it("lets a quest send the player out to an island's sea", () => {
    let trip: string[] = [];
    session.onReload = (...where) => (trip = where);
    expect(session.vm.call("DoReloadCharactertoLocation", ["Oxbay", "reload", "reload_4"])).toBe(1);
    expect(trip).toEqual(["Oxbay", "reload", "reload_4"]);
    trip = [];
    expect(session.vm.call("DoReloadCharacterToLocation", ["Nowhere", "reload", "reload1"])).toBe(0);
    expect(trip).toEqual([]);
  });

  it("turns the text files' backslash n into a line break", async () => {
    const line = await session.start(session.characterAt(session.indexOf("Moses Blinman")));
    session.dialogText = "How are we going to protect our homes? \\nI am afraid.";
    expect(line).not.toBeNull();
    expect(session.dialogLine().text).toBe("How are we going to protect our homes? \nI am afraid.");
    session.exit();
  });

  it("reads the logbook's text file", () => {
    const quest = parseQuestTexts("#QUEST One\r\nThe title\r\n#TEXT 1\r\nFirst\r\n#TEXT 2\r\nSecond\r\n#QUEST Two\r\nOther").get("one")!;
    expect(quest.title).toBe("The title");
    expect(quest.texts.get("2")).toBe("Second");
  });

  it("lists quests, opens one, and shows the feather", async () => {
    const { vm, player } = session;
    vm.entry("AddQuestRecord", ["Tutorial_SpyGlass", "1"]);
    expect(player.get("QuestInfo.Tutorial_SpyGlass.Text")).toBe("1");
    expect(shops.ui.questTexts.get("tutorial_spyglass")?.title).toBe("Buy a new spyglass");
    await shops.openMenuScreen("i_questbook");
    expect(shops.ui.questTitles.map((q) => q.title)).toContain("Buy a new spyglass");
    const row = shops.ui.questTitles.findIndex((q) => q.title === "Buy a new spyglass");
    shops.ui.clickQuest("QUEST_TITLE", row);
    expect(shops.ui.questPage).toContain("spyglass");
    shops.ui.close();
  });

  it("puts the idol on its button, runs its quest and leaves it there", () => {
    const { vm, player } = session;
    const index = shops.itemForButton("Labirint_3", "button01");
    const items = vm.globals.get("items") as Obj[];
    expect(items[index].get("id")).toBe("idol");
    expect(shops.itemForButton("Oxbay_town", "button01")).toBe(-1);
    vm.call("GiveItem2Character", [player, "idol"]);
    shops.useQuestItem(index);
    expect(toNumber(vm.call("GetCharacterItem", [player, "idol"]))).toBe(0);
    expect(shops.itemForButton("Labirint_3", "button01")).toBe(-1);
    expect(shops.questItemsAt("Labirint_3")).toEqual([expect.objectContaining({ index, locator: "button01", placed: true })]);
    items[index].set("shown", 0).set("startLocator", "");
  });

  it("writes an entry in the logbook once", () => {
    const { vm, player } = session;
    vm.entry("AddQuestRecord", ["chest", "1"]);
    vm.entry("AddQuestRecord", ["chest", "2"]);
    vm.entry("AddQuestRecord", ["chest", "1"]);
    expect(player.get("QuestInfo.chest.Text")).toBe("2,1");
    vm.entry("DeleteQuestHeader", ["chest"]);
  });

  it("offers a private box only once a quest has opened it", () => {
    shops.loadBoxes("Oxbay_town", ["box1", "private1"]);
    expect(shops.boxOffered("Oxbay_town", "box1")).toBe(true);
    expect(shops.boxOffered("Oxbay_town", "private1")).toBe(false);
    location(session, "Oxbay_town")!.set("private1.opened", 1);
    expect(shops.boxOffered("Oxbay_town", "private1")).toBe(true);
    expect(shops.boxOffered("Oxbay_town", "box2")).toBe(false);
  });

  it("restocks a boarded ship's chest every visit, with Box_OnLoadLocation's rule", () => {
    const deck = (session.vm.globals.get("locations") as Obj[]).find((l) => l?.get?.("boarding") === "true")!;
    shops.loadBoxes(deck.get("id"), ["box1"]);
    const box = deck.path("box1", false)!;
    box.set("items.marker", 1);
    shops.loadBoxes(deck.get("id"), ["box1"]);
    expect(box.path("items.marker", false)).toBeNull();
  });

  describe("quest ships at sea", () => {
    const squad = "Test_Squadron";
    const captains = ["Remy Gatien", "Yves Giner"];

    beforeAll(() => {
      const { vm } = session;
      vm.entry("Group_CreateGroup", [squad]);
      for (const id of captains) vm.entry("Group_AddCharacter", [squad, id]);
      vm.entry("Group_SetGroupCommander", [squad, captains[0]]);
      vm.entry("Group_SetAddress", [squad, "Oxbay", "Quest_Ships", "Quest_Ship_7"]);
    });

    it("logs in a group by island, at its locator, with real ships", () => {
      const group = shops.questGroups("Oxbay").find((g) => g.id === squad)!;
      expect(group.ships.map((c) => c.get("id"))).toEqual(captains);
      expect(group.locator).toEqual({ group: "Quest_Ships", name: "Quest_Ship_7" });
      for (const c of group.ships) {
        expect(shops.classOf(c)).not.toBeNull();
        expect(Number(c.get("Ship.HP"))).toBeGreaterThan(0);
      }
      expect(shops.questGroups("Redmond").some((g) => g.id === squad)).toBe(false);
    });

    it("finds a group named for the login wherever it is", () => {
      expect(shops.questGroups(null).some((g) => g.id === squad)).toBe(false);
      expect(shops.questGroups(null, [squad]).some((g) => g.id === squad)).toBe(true);
    });

    it("starts a group in pursuit beside the group it is after, not at a locator that is not there", () => {
      const { vm } = session;
      const chaser = "Test_Pursuit";
      vm.entry("Group_CreateGroup", [chaser]);
      vm.entry("Group_AddCharacter", [chaser, "Virgile Boon"]);
      vm.entry("Group_SetPursuitGroup", [chaser, vm.defines.get("player_group")!]);
      vm.entry("Group_SetAddress", [chaser, "Redmond", "", ""]);
      const group = shops.questGroups("Redmond").find((g) => g.id === chaser)!;
      expect(group.near).toBe(vm.defines.get("player_group"));
      expect(group.locator).toBeNull();
      vm.entry("Group_SetAddress", [chaser, "none", "", ""]);
    });

    it("tells a captured ship from a sunk one, as quests that want her taken ask", () => {
      const { vm, mainIndex } = session;
      const captured = (id: string) => {
        const condition = new Obj();
        condition.value = "Character_Capture";
        condition.set("character", id);
        return toNumber(vm.entry("ProcessCondition", [condition]));
      };
      expect(captured("Pirate Captain 04")).toBe(0);
      vm.call("ShipDead", [session.indexOf("Pirate Captain 04"), vm.defines.get("kill_by_abordage")!, mainIndex]);
      expect(captured("Pirate Captain 04")).toBe(1);
      shops.sank(session.characterAt(session.indexOf("Pirate Captain 05")));
      expect(captured("Pirate Captain 05")).toBe(0);
    });

    it("takes friend and foe from the relations, and a quest's order to attack", () => {
      const { vm, mainIndex } = session;
      const captain = session.characterAt(session.indexOf(captains[0]));
      const relation = vm.defines.get("relation_enemy");
      const index = toNumber(captain.get("index"));
      vm.entry("SetCharacterRelationBoth", [mainIndex, index, vm.defines.get("relation_friend")]);
      expect(shops.isEnemy(captain, squad)).toBe(false);
      vm.entry("Group_SetTaskAttack", [squad, vm.defines.get("player_group")]);
      expect(shops.isEnemy(captain, squad)).toBe(true);
      vm.entry("Group_SetTaskNone", [squad]);
      expect(shops.isEnemy(captain, squad)).toBe(false);
      shops.fireAtFriend(captain, false);
      expect(vm.call("GetRelation", [mainIndex, index])).toBe(relation);
    });

    it("leaves the sunk out, and calls a group dead with its last captain", () => {
      const { vm } = session;
      const [first, second] = captains.map((id) => session.characterAt(session.indexOf(id)));
      shops.captainLost(first);
      expect(toNumber(vm.call("Group_isDead", [squad]))).toBe(0);
      expect(shops.questGroups("Oxbay").find((g) => g.id === squad)!.ships).toEqual([second]);
      shops.captainLost(second);
      expect(toNumber(vm.call("Group_isDead", [squad]))).toBe(1);
      expect(shops.questGroups("Oxbay").some((g) => g.id === squad)).toBe(false);
    });
  });

  describe("meetings on the map", () => {
    const FRANCE = () => session.vm.defines.get("france") as number;

    it("takes merchants from the scripts' tables, up to four ships of one nation", () => {
      let slot = -1;
      for (let i = 0; i < 50 && slot < 0; i++) slot = shops.mapEncounter("merchant", null);
      expect(slot).toBeGreaterThanOrEqual(0);
      const nation = shops.encounterNation(slot);
      const login = shops.loginEncounter(slot) as { group: string; ships: Obj[] };
      expect(login.ships.length).toBeGreaterThan(0);
      expect(login.ships.length).toBeLessThanOrEqual(4);
      for (const c of login.ships) {
        expect(toNumber(c.get("nation"))).toBe(nation);
        expect(shops.classOf(c)).not.toBeNull();
        expect(Number(c.get("Ship.HP"))).toBeGreaterThan(0);
        expect(["Trade", "War"]).toContain(c.get("Ship.Mode")); // a convoy may have an escort
        expect(toNumber(session.vm.call("LAi_IsDead", [c]))).toBe(0);
      }
      shops.releaseEncounter(slot);
    });

    it("finds no hunter while nobody is the player's enemy", () => {
      const { vm } = session;
      const friends = (vm.globals.get("nationsrelations2maincharacter") as number[]).map(() => vm.defines.get("relation_friend") as number);
      vm.globals.set("nationsrelations2maincharacter", friends);
      expect(shops.mapEncounter("follow", null)).toBe(-1);
    });

    it("sends the hunters of a nation at war with the player, ordered to attack", () => {
      const { vm } = session;
      vm.entry("SetNationRelation2MainCharacter", [FRANCE(), vm.defines.get("relation_enemy")]);
      // The roll can come up empty, and the map simply tries again later.
      let slot = -1;
      for (let i = 0; i < 50 && slot < 0; i++) slot = shops.mapEncounter("follow", null);
      expect(slot).toBeGreaterThanOrEqual(0);
      expect(shops.encounterNation(slot)).toBe(FRANCE());
      const login = shops.loginEncounter(slot) as { group: string; ships: Obj[] };
      expect(login.ships.length).toBeGreaterThan(0);
      expect(shops.isEnemy(login.ships[0], login.group)).toBe(true);
      shops.releaseEncounter(slot);
      vm.entry("SetNationRelation2MainCharacter", [FRANCE(), vm.defines.get("relation_friend")]);
    });
  });

  describe("the crew's pay", () => {
    it("comes due on the seventh, as the map turns the day", () => {
      const { vm } = session;
      (vm.globals.get("worldmap") as Obj).set("date.day", 6);
      shops.nextMenu = null;
      session.events!.fire("NextDay");
      expect(shops.nextMenu).toBeNull();
      (vm.globals.get("worldmap") as Obj).set("date.day", 7);
      session.events!.fire("NextDay");
      session.events!.update(0.1);
      expect(shops.nextMenu).toBe("i_salary");
    });

    it("costs what salary.c says, and paying keeps the crew's morale", async () => {
      const { player } = session;
      player.set("money", 100000).set("Ship.Crew.Quantity", 30).set("Ship.Crew.Morale", 45);
      await shops.openMenuScreen("i_salary");
      expect(shops.ui.open).toBe(true);
      shops.ui.command("B_OK", "activate");
      shops.ui.frame(0.1);
      expect(Number(player.get("money"))).toBeLessThan(100000);
      expect(Number(player.get("Ship.Crew.Morale"))).toBeGreaterThanOrEqual(45);
      if (shops.ui.open) shops.ui.close();
    });

    it("refused, costs the morale instead", async () => {
      const { player } = session;
      player.set("money", 100000).set("Ship.Crew.Morale", 45);
      await shops.openMenuScreen("i_salary");
      shops.ui.cancel();
      expect(Number(player.get("money"))).toBe(100000);
      expect(Number(player.get("Ship.Crew.Morale"))).toBeLessThan(45);
    });
  });

  it("picks the weather by the hour, through CreateWeatherEnvironment", () => {
    const { vm } = session;
    const at = (hour: number) => {
      session.setDate(15, 4, 1630, hour);
      session.events!.run("CreateWeatherEnvironment");
      return { lighting: vm.globals.get("slightingpath"), night: toNumber(vm.globals.get("bweatherisnight") as never) };
    };
    expect(at(3)).toEqual({ lighting: "night1", night: 1 });
    expect(at(13).lighting).toMatch(/^day/);
    expect(at(6).lighting).toMatch(/^(morning|night)/); // Moon Night runs to 7, and Morning from 5
    expect(at(19).lighting).toMatch(/^evening/);
  });

  it("obeys SetNextWeather, as quests and locked locations use it", () => {
    const { vm } = session;
    session.setDate(15, 4, 1630, 9);
    vm.entry("SetNextWeather", ["Moon Night"]);
    session.events!.run("CreateWeatherEnvironment");
    expect(vm.globals.get("slightingpath")).toBe("night1");
  });

  it("moves the clock through the scripts, and into the next day", () => {
    const { vm } = session;
    session.setDate(15, 4, 1630, 23.5);
    vm.entry("AddTimeToCurrent", [1, 0]);
    const e = vm.globals.get("environment") as Obj;
    expect(toNumber(e.get("date.day"))).toBe(16);
    expect(Number(e.get("time"))).toBeCloseTo(0.5);
    const map = vm.globals.get("worldmap") as Obj;
    expect(toNumber(map.get("date.day"))).toBe(16);
  });

  it("levels up a skill with the moved pointer button", async () => {
    const { player } = session;
    const before = Number(player.get("skill.Fencing"));
    const free = Number(player.get("skill.freeskill"));
    await shops.openMenuScreen("i_character");
    shops.ui.clickChanger("SKILLCHANGER", 2);
    shops.ui.frame();
    const pointer = shops.ui.node("B_SKILLUP")!;
    expect(pointer.use).toBe(true);
    expect(pointer.rect?.[1]).toBe(12 + 34 * 2);
    shops.ui.command("B_SKILLUP", "click");
    shops.ui.command("SKILLCHANGER", "deactivate");
    expect(Number(player.get("skill.Fencing"))).toBe(before + 1);
    expect(Number(player.get("skill.freeskill"))).toBe(free - 1);
  });

  it("still hands F2's buttons and saves to the screens, past the world's queue", async () => {
    await shops.openMenuScreen("i_selectmenu");
    shops.ui.command("I_QUESTBOOK", "click");
    expect(shops.nextMenu).toBe("i_questbook");
    shops.ui.close();
    shops.nextMenu = null;
    session.vm.call("PostEvent", ["evntSave", 0, "ss", "slot", "a save"]);
    expect(shops.saveRequest?.kind).toBe("save");
    shops.saveRequest = null;
  });

  it("fires a quest whose location the main character is in, once", () => {
    const { vm } = session;
    const opened = location(session, "Labirint_3");
    expect(opened?.get("models.always.koster")).toBe("");
    session.player.set("location", "Oxbay_port");
    vm.entry("QuestsCheck_forLocEnter");
    expect(opened?.get("models.always.koster")).toBe("door");
    expect(questNames(session)).not.toContain("begining");
  });

  it("really runs the story's first reaction: doors shut, a model placed, nations set", () => {
    completeQuest(session, "begining");
    expect(location(session, "Oxbay_town")?.get("reload.l2.disable")).not.toBe("");
    expect(location(session, "Labirint_3")?.get("models.always.koster")).toBe("door");
    expect(session.vm.call("GetNationRelation", [0, 3])).toBe(session.vm.defines.get("relation_enemy"));
  });

  it("really runs the tutorial's opening, which sets the next quest", () => {
    completeQuest(session, "Tut_start");
    expect(session.player.get("quest.Tut_KillTutor.win_condition")).not.toBe("");
  });

  it("opens the Fleur tavern stairs through the keeper's Berangere dialog", async () => {
    completeQuest(session, "Story_Appear_on_Falaise");
    const keeper = session.characterAt(session.indexOf("Antoine Lebretton"));
    expect(await session.start(keeper)).not.toBeNull();
    let line = session.choose("room");
    expect(line?.links[0].go).toBe("Berangere_got_a_room");
    for (let i = 0; i < 6 && line; i++) line = session.choose(line.links[0].go);
    expect(line).toBeNull();
    expect(location(session, "Falaise_de_fleur_tavern")?.get("reload.l2.go")).toBe("Falaise_de_fleur_tavern_upstairs");
    expect(session.player.get("quest.Story_BerangereStartTalkingToBlaze.win_condition")).toBe("Story_BerangereStartTalkingToBlaze");
  });

  it("takes each ship's walk map from Ship_Walk_Create", () => {
    const { player, vm } = session;
    const before = player.get("Ship.Type");
    const types = vm.globals.get("shipstypes") as unknown as Obj[];
    const without = new Set<string>();
    for (let type = 0; type < toNumber(vm.defines.get("ship_types_quantity")); type++) {
      player.set("Ship.Type", type);
      const map = shops.shipWalk(player);
      if (!map) without.add(types[type].get("name"));
      else {
        expect(map.points.length).toBeGreaterThan(4);
        expect(map.paths.length).toBeGreaterThan(4);
        expect(map.points.every((p) => Number.isFinite(p.x + p.y + p.z + p.type))).toBe(true);
      }
    }
    player.set("Ship.Type", before);
    expect([...without]).toEqual(["Fearless"]); // shipWalk.c has no case for her
  });

  it("lets AIAttack.c share out the tasks of a sea fight, and break it off", () => {
    const { vm } = session;
    const ids = ["Remy Gatien", "Yves Giner", "Begon Monchaty"];
    const captains = ids.map((id) => session.characterAt(session.indexOf(id)));
    const hull = session.player.get("Ship.HP");
    vm.globals.set("bseaactive", 1);
    vm.entry("Group_CreateGroup", ["ai_squadron"]);
    for (const c of captains) {
      vm.entry("Group_AddCharacter", ["ai_squadron", c.get("id")]);
      c.set("Ship.HP", 1000);
      vm.call("LAi_SetCurHPMax", [c]); // an earlier test has sunk two of them
    }
    const login = () => shops.loginSeaGroups([{ id: "ai_squadron", ships: captains, yaw: 0 }], []);
    login();
    expect(captains.map((c) => shops.shipTask(c).task)).toEqual(["none", "none", "none"]);

    // Struck by a stronger player they run, by a weaker one they fight.
    session.player.set("Ship.HP", 5000);
    shops.attackGroup("ai_squadron");
    expect(captains.map((c) => shops.shipTask(c).task)).toEqual(["runaway", "runaway", "runaway"]);
    session.player.set("Ship.HP", 500);
    shops.attackGroup("ai_squadron");
    expect(captains.map((c) => shops.shipTask(c))).toMatchObject(captains.map(() => ({ task: "attack", target: session.mainIndex })));
    expect(shops.atWar(captains[1], "ai_squadron", session.player, null)).toBe(true);

    // 3000 of hull against 3500 near them is still a fight for a war group; against 4000 it is not.
    shops.attackHp = () => 3500;
    shops.checkGroupTask("ai_squadron");
    expect(shops.shipTask(captains[0]).task).toBe("attack");
    shops.attackHp = (group, distance) => (group === "ai_squadron" && distance === 300 ? 4000 : 0);
    shops.checkGroupTask("ai_squadron");
    expect(shops.shipTask(captains[0]).task).toBe("runaway");

    // Locked, as quests and battles met on the map are, they never break off.
    vm.entry("Group_SetTaskAttack", ["ai_squadron", "OurGroup"]);
    vm.entry("Group_LockTask", ["ai_squadron"]);
    login();
    shops.checkGroupTask("ai_squadron");
    expect(shops.shipTask(captains[2]).task).toBe("attack");

    shops.attackHp = () => 0;
    vm.entry("Group_DeleteGroup", ["ai_squadron"]);
    vm.entry("Group_DeleteGroup", ["OurGroup"]);
    vm.globals.set("bseaactive", 0);
    session.player.set("Ship.HP", hull);
  });
});

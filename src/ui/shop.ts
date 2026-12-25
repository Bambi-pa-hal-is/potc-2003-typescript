import type { FloatingKind } from "../engine/seagoods";
import type { GridCounts } from "./grid";
import type { Fighter, Weapon } from "../engine/combat";
import type { DialogSession } from "../engine/dialog";
import type { ShipStats } from "../engine/sailing";
import { CHARGE_RULES, type Charge, type Gun, type ShipClass } from "../engine/seabattle";
import type { MapIsland, MapLocation } from "../engine/worldmap";
import { walkMap, type WalkMap } from "../engine/shipcrew";
import type { SaveEntry, SaveStore } from "../engine/savegame";
import { parseScript } from "../script/parser";
import { Obj, toNumber, toText, type Value } from "../script/vm";
import { IniFile, parseLanguageFile, parseQuestTexts, XInterface } from "./xinterface";

export interface IslandReload {
  label: string;
  name: string;
  go: string;
  emerge: string;
  radius: number;
  /** The fort that guards this reload, as its model and cannon locators. */
  fort?: { model: string; locators: string };
}

export interface IslandInfo {
  id: string;
  folder: string;
  model: string;
  /** refl_model: what the sea mirrors in its place. */
  reflected: string;
  locators: string;
  reloads: IslandReload[];
}

/** Reads a file under the game folder. The browser and the tests each supply their own. */
export type GameReader = (path: string) => Promise<string | null>;

const SCRIPTS = [
  "INTERFACE/messages.h",
  "INTERFACE/interface.h",
  "INTERFACE/utilite.c",
  "INTERFACE/perks/perks.c",
  "INTERFACE/interface.c",
  "Store/goods.h",
  "Store/store.h",
  "Store/initGoods.c",
  "Store/initStore.c",
  "Store/StoreUtilite.c",
  "Store/store_init.c",
  "Islands/islands.c",
  "Islands/Islands_init.c",
  "Cannons/Cannons.c",
  "Cannons/Cannons_init.c",
  "Ships/ships.h",
  "Ships/Ships_init.c",
  "Items/items.h",
  "Items/initItems.c",
  "Items/itemLogic.c",
  "QUESTS/quests_reaction.c",
  "utils.c",
  "Ships/Ships.c",
  "Ships/ships_name.c",
  "Characters/Characters_names.c",
  "Characters/characters_face.c",
  "Nations/nations.c",
  "Nations/nations_init.c",
  "Sea_ai/AIFantom.c",
  "Sea_ai/AIShip.c",
  "Sea_ai/AISea.c",
  "Loc_ai/LAi_equip.c",
  "BATTLE_INTERFACE/fast_reload_table.c",
  "BATTLE_INTERFACE/reload_tables.c",
  "calendar.c",
];
/** ILaunchAfterFrame's table: the F2 menu and what it leads to. arg says what InitInterface takes after the ini. */
const MENU_SCREENS: Record<string, { script: string; ini: string; init: string; arg?: "player" | "ship" }> = {
  i_selectmenu: { script: "select_menu", ini: "select_menu", init: "InitInterface" },
  i_character: { script: "character", ini: "character", init: "InitInterface_R", arg: "player" },
  i_ship: { script: "ship", ini: "ship", init: "InitInterface_I", arg: "ship" },
  i_shiphold: { script: "shiphold", ini: "shiphold", init: "InitInterface" },
  i_passenger: { script: "passengers", ini: "passengers", init: "InitInterface_R", arg: "player" },
  i_questbook: { script: "questbook", ini: "questbook", init: "InitInterface" },
  i_tradebook: { script: "tradebook", ini: "tradebook", init: "InitInterface" },
  i_nations: { script: "NationRelation", ini: "NationRelation", init: "InitInterface" },
  i_items: { script: "items", ini: "items", init: "InitInterface" },
  abilityview: { script: "perks", ini: "perks", init: "InitInterface_R", arg: "player" },
  i_salary: { script: "salary", ini: "salary", init: "InitInterface" },
};

/** The tables of globals.c these scripts fill in. The rest of it would replace the character list. */
const GLOBALS = /^(s\w\w(Man|Women)Names|s\w\wFamilies|Nations)$/i;
const SCREENS = ["fortcapture.ini", "store.ini", "itemstrade.ini", "itemsbox.ini", "mainmenu.ini", "transfer_main.ini", "transfer_goods.ini", "transfer_crew.ini", "shipyard.ini", "hirecrew.ini", "cannons.ini", "save_load.ini", ...Object.values(MENU_SCREENS).map((s) => `${s.ini}.ini`)];
const LANGUAGE_FILES = ["GoodsDescribe.txt", "ItemsDescribe.txt", "interface_strings.txt", "commands_name.txt", "AbilityDescribe.txt", "SeaSection.txt"];
const MAX_ISLANDS = 8;

/** Something lying in a location to pick up. */
export interface GroundItem {
  locator: string;
  slot: number;
  model: string;
  folder: string;
}

/** The perks LAi_fightparams.c asks about. */
const FIGHT_PERKS = ["BasicDefense", "AdvancedDefense", "SwordplayProfessional", "CriticalHit", "Rush", "Gunman", "GunProfessional"];

/** A group of AIGroups[] on its way to sea. */
export interface QuestGroup {
  id: string;
  ships: Obj[];
  locator: { group: string; name: string } | null;
  /** Group_SetPursuitGroup: the group it starts beside, wherever else it was put. */
  near: string;
  x: number;
  z: number;
  yaw: number;
}

/** An entry of Items[] with a place in the world. */
export interface QuestItem {
  index: number;
  locator: string;
  model: string;
  folder: string;
  /** Put down at its use locator, rather than lying where it started. */
  placed: boolean;
}

/** characters_init.c gives every character this crew, Blaze included, and SetBaseShipData this morale. */
const STARTING_CREW = 30;
const STARTING_MORALE = 45;
const INI = "RESOURCE/INI/INTERFACES";
const TEXTS = "RESOURCE/INI/TEXTS/ENGLISH";

/**
 * Trading through the game's own scripts. A shop runs store.c or itemstrade.c unchanged: stock,
 * prices, weights and every button's rule are theirs, on the same character sheets dialogs use.
 */
export class Shops {
  ui!: XInterface;
  onMusic: (name: string) => void = () => {};

  constructor(
    private readonly session: DialogSession,
    private readonly read: GameReader,
  ) {}

  async init(): Promise<void> {
    const { session, read } = this;
    const [defaultsText, ...screens] = await Promise.all([
      read(`${INI}/defaultnode.ini`),
      ...SCREENS.map((s) => read(`${INI}/${s}`)),
    ]);
    if (!defaultsText) throw new Error("defaultnode.ini not found");
    const inis = new Map<string, IniFile>();
    SCREENS.forEach((name, i) => {
      if (screens[i]) inis.set(name.toLowerCase(), new IniFile(screens[i]!));
    });
    const questTexts = await read("RESOURCE/QUESTSTEXT/quests_texts.txt");
    const languages = new Map<string, Map<string, string>>();
    await Promise.all(
      LANGUAGE_FILES.map(async (file) => {
        const text = await read(`${TEXTS}/${file}`);
        if (text) languages.set(file.toLowerCase(), parseLanguageFile(text));
      }),
    );

    const { vm } = session;
    this.ui = new XInterface(vm, {
      defaults: new IniFile(defaultsText),
      screen: (name) => inis.get(name.replace(/\\/g, "/").split("/").pop()!.toLowerCase()),
      language: (file) => languages.get(file.toLowerCase()),
    });
    this.ui.gridCounts = (kind, entry) => this.gridCounts(kind, entry);
    this.ui.gridItemName = (mine, index) => this.boxItemName(mine, index);
    for (const script of SCRIPTS) await session.loadScript(script);
    // interface.h declares this object, so the screen's own root goes in after it.
    if (questTexts) this.ui.questTexts = parseQuestTexts(questTexts);
    vm.globals.set("gameinterface", this.ui.root);

    // Segments are already in memory here, which is all the scripts ask of these.
    vm.native("Degree2Radian", (_, [d]) => (toNumber(d) * Math.PI) / 180);
    vm.native("Tonnes2CWT", (_, [t]) => toNumber(t) * 20);
    vm.native("argb", (_, [a, r, g, b]) => ((toNumber(a) << 24) | (toNumber(r) << 16) | (toNumber(g) << 8) | toNumber(b)) >>> 0);
    vm.native("SetMusic", (_, [name]) => this.onMusic(String(name)));
    vm.native("ResetSound", () => {});
    vm.native("LoadSegment", () => 1);
    vm.native("UnloadSegment", () => 0);
    vm.native("IsEntity", (_, [o]) => (o instanceof Obj ? 1 : 0));
    // Battle interface and sea AI calls in the capture screens. Sea state lives in the game, not in these.
    vm.native("RefreshBattleInterface", () => {});
    vm.native("ShipDead", (_, [dead, how, killer]) => this.shipDead(toNumber(dead), toNumber(killer), toNumber(how)));
    vm.native("LAi_GetCharacterMaxHP", (_, [c]) => (c instanceof Obj ? Number(c.get("chr_ai.hp_max")) || 40 : 40));
    vm.native("LAi_SetHP", (_, [c, hp, max]) => {
      if (c instanceof Obj) c.set("chr_ai.hp", toNumber(hp)).set("chr_ai.hp_max", toNumber(max));
    });
    vm.native("LAi_SetCurHP", (_, [c, hp]) => {
      if (c instanceof Obj) c.set("chr_ai.hp", toNumber(hp));
    });
    vm.native("PlayStereoSound", () => 0);
    vm.native("DumpAttributes", () => {});
    vm.native("and", (_, [a, b]) => toNumber(a) & toNumber(b));
    vm.native("shl", (_, [a, b]) => toNumber(a) << toNumber(b));
    vm.native("fts", (_, [v, digits]) => toNumber(v).toFixed(toNumber(digits)));
    vm.native("LAi_GetCharacterHP", (_, [c]) => (c instanceof Obj ? Number(c.get("chr_ai.hp")) || 40 : 40));
    vm.native("pow", (_, [a, b]) => toNumber(a) ** toNumber(b));
    vm.native("GetArraySize", (_, [a]) => (Array.isArray(a) ? a.length : 0));
    vm.native("SetArraySize", (_, [a, n]) => {
      if (!Array.isArray(a)) return;
      while (a.length < toNumber(n)) a.push("");
      a.length = toNumber(n);
    });
    // From globals.c, which is not loaded whole because it would replace the character list.
    // BI_GetData's table of which battle icon each ship type shows. BattleInterface.c itself is not loaded.
    const icons = (await read("PROGRAM/BATTLE_INTERFACE/BattleInterface.c")) ?? "";
    for (const m of icons.matchAll(/case "(\w+)":\s*BI_intNRetValue\[0\] = (\d+);\s*BI_intNRetValue\[1\] = (\d+);/g)) {
      this.shipIcons.set(m[1].toLowerCase(), { pic: Number(m[2]), tex: Number(m[3]) });
    }
    const globals = await read("PROGRAM/globals.c");
    if (globals) {
      const script = parseScript(globals, "globals.c");
      vm.add({ ...script, functions: [], globals: script.globals.filter((g) => GLOBALS.test(g.name)) });
    }
    vm.defines.set("max_islands", MAX_ISLANDS);
    vm.globals.set("islands", Array.from({ length: MAX_ISLANDS }, () => new Obj()));
    vm.globals.set("peopleonship", new Obj());
    // Locations[] lives in the port's own table. Scripts only ask about the one the player is in.
    vm.globals.set("locations", [this.here]);
    vm.native("FindLoadedLocation", () => 0);
    vm.native("FindLocation", (_, [id]) => (toText(id ?? "").toLowerCase() === this.here.get("id").toLowerCase() ? 0 : -1));
    vm.globals.set("objtownstatetable", new Obj()); // LandInterface.c, which is not loaded
    const date = (part: string) => {
      const e = vm.globals.get("environment");
      return e instanceof Obj ? toNumber(e.get(`date.${part}`)) : 0;
    };
    vm.native("GetTime", () => {
      const e = vm.globals.get("environment");
      return e instanceof Obj ? toNumber(e.get("time")) : 0;
    });
    vm.native("GetDataYear", () => date("year"));
    vm.native("GetDataMonth", () => date("month"));
    vm.native("GetDataDay", () => date("day"));
    vm.globals.set("bseaactive", 0);
    vm.entry("InitGoods");
    vm.entry("InitCannons");
    vm.entry("InitIslands");
    vm.entry("InitShips");
    vm.entry("InitItems");
    vm.entry("InitStores");
    vm.entry("InitNations");
    vm.entry("InitRandomShipsNames");
    vm.entry("InitCharactersNames");
    vm.entry("InitTownTable");

    this.outfitPlayer();
    // A box is all the scripts ask to know of; of any other they want the locator itself, from the place that is loaded.
    vm.native("FindLocator", (v, [where, name]) => {
      if (this.boxLocators.includes(toText(name).toLowerCase())) return 1;
      const groups = this.place(toText(where))?.path("locators", false)?.children.values() ?? [];
      for (const group of groups) {
        const found = toText(name) && group.path(toText(name), false);
        if (!found) continue;
        v.writeRef(2, found);
        return 1;
      }
      return 0;
    });
    vm.native("LaunchSalayScreen", () => void (this.nextMenu = "i_salary")); // the script's spelling
    vm.native("LaunchStore", (_, [n]) => this.pending.push(() => this.openStore(toNumber(n))));
    vm.native("LaunchItemsTrade", (_, [c]) => this.pending.push(() => this.openItems(c as Obj)));
    this.installSaves();
    vm.native("LaunchShipyard", (_, [c]) => this.pending.push(() => this.openShipyard(c as Obj)));
    vm.native("LaunchHireCrew", () => this.pending.push(() => this.openScreen("hirecrew")));
    vm.native("LaunchCannons", () => this.pending.push(() => this.openScreen("cannons")));
  }

  /** The start of the game for whoever the main character is now. */
  outfitPlayer(armed = true): void {
    const { session } = this;
    const { vm, player } = session;
    if (!armed) return; // New Game: Blaze as CharactersInit left him. His damaged ship is the tutorial's quest.
    player.set("Ship.Name", "Victory");
    player.set("Ship.Type", toNumber(vm.defines.get("ship_lugger_england") ?? 0));
    player.set("Ship.Cargo.Load", 0);
    player.set("Ship.Crew.Morale", STARTING_MORALE);
    player.set("Experience", 0);
    player.set("nation", toNumber(vm.defines.get("england") ?? 0));
    player.set("Ship.Crew.Quantity", STARTING_CREW);
    vm.entry("SetBaseShipData", [player]); // characters_init.c: full hull and rig, and a hold stocked with shot
    // What the character model carries, so the trader's screen can see it.
    player.set("Items.blade1", 1);
    player.set("Items.pistol1", 1);
    player.set("equip.blade", "blade1");
    player.set("equip.gun", "pistol1");
  }

  private readonly shipIcons = new Map<string, { pic: number; tex: number }>();

  /** A ship's battle icon: CommandTextures t2 to t4, as texture and uv rectangle. */
  shipIcon(captain: Obj): { texture: string; rect: [number, number, number, number] } | null {
    const t = (this.session.vm.globals.get("shipstypes") as Obj[])[toNumber(captain.get("Ship.Type"))];
    const icon = t && this.shipIcons.get(t.get("Name").toLowerCase());
    if (!icon) return null;
    const sheet = { 2: ["ships_16", 4, 4], 3: ["ships_1", 1, 1], 4: ["ships_2", 1, 2] }[icon.tex] as [string, number, number] | undefined;
    if (!sheet) return null;
    const [name, across, down] = sheet;
    // Each sheet holds its pictures twice across: blue frames on the left, orange for selected on the right.
    const u = (icon.pic % across) / across / 2;
    const v = Math.floor(icon.pic / across) / down;
    return { texture: `battle_interface\\${name}.tga`, rect: [u, v, u + 1 / across / 2, v + 1 / down] };
  }

  /** A dialog asks for a shop mid-script. It opens once that script has finished. */
  private readonly pending: (() => Promise<void>)[] = [];

  async launchPending(): Promise<boolean> {
    const next = this.pending.shift();
    if (!next) return false;
    await next();
    return true;
  }

  /** Where saved games live. Set by the game, and by the tests. */
  store: SaveStore | null = null;
  private saves: SaveEntry[] = [];
  /** What the save screen asked for as it closed. */
  saveRequest: { kind: "save" | "load"; name: string; describe: string } | null = null;
  /** ProcessCancelExit asked for the main menu back. */
  backToMenu = false;

  /** The messages save_load.c sends to the engine, and the events it posts to seadogs.c. */
  private installSaves(): void {
    const { vm } = this.session;
    const code = (name: string) => vm.defines.get(name);
    const plain = (v: Value | undefined) => toText(v ?? "");
    const fileName = (v: Value | undefined) => plain(v).split(/[\\/]/).pop() ?? "";
    this.ui.onMessage = (id, args) => {
      // Whether the logbook has this entry: a quest's Text is the ids of its entries, newest first.
      if (id === vm.defines.get("msg_interface_check_qrecord") && args[3] instanceof Obj) {
        return args[3].get("Text").toLowerCase().split(",").includes(toText(args[4]).toLowerCase()) ? 1 : 0;
      }
      if (id === code("msg_interface_save_file_find")) {
        const entry = this.saves[toNumber(args[3])];
        if (!entry) return 0;
        vm.writeRef(4, entry.name);
        vm.writeRef(5, entry.size);
        return 1;
      }
      if (id === code("msg_interface_new_save_file_name")) return this.saves.some((s) => s.name === plain(args[3])) ? 1 : 0;
      if (id === code("msg_interface_filename2datastr")) {
        vm.writeRef(4, plain(args[3]));
        return 1;
      }
      if (id === code("msg_interface_gettime")) {
        vm.writeRef(4, this.saves.find((s) => s.name === fileName(args[3]))?.time ?? "");
        return 1;
      }
      if (id === code("msg_interface_delete_save_file")) {
        this.saves = this.saves.filter((s) => s.name !== plain(args[3]));
        void this.store?.remove(plain(args[3]));
        return 1;
      }
      if (id === code("ai_message_add_ship")) {
        const [, , , , count, verts, graph, types] = args;
        const list = (v: Value) => (Array.isArray(v) ? v.map(toNumber) : []);
        this.walk = walkMap(toNumber(count), list(verts), list(graph), list(types));
        return 1;
      }
      if (id === code("ai_message_group_get_attack_hp")) {
        vm.writeRef(5, this.attackHp(plain(args[3]), toNumber(args[4])));
        return 1;
      }
      if (id === code("msg_interface_lock_node") || id === code("msg_interface_scroll_change")) return 0;
      return undefined;
    };
    this.ui.onPost = (event, data) => {
      const name = event.toLowerCase();
      if (name === "launchiafterframe") {
        this.nextMenu = plain(data[0]).toLowerCase();
        return true;
      }
      if (name === "evntsave") this.saveRequest = { kind: "save", name: fileName(data[0]), describe: plain(data[1]) };
      else if (name === "evntload") this.saveRequest = { kind: "load", name: fileName(data[0]), describe: "" };
      else return false;
      return true;
    };
    vm.native("ReturnToMainMenu", () => void (this.backToMenu = true));
    vm.native("DelFromScroll", (_, [, index]) => {
      const list = this.ui.root.path("saveslist", true)!;
      const size = toNumber(list.get("ListSize"));
      for (let i = toNumber(index) + 1; i < size; i++) {
        const from = list.path(`pic${i + 1}`, true)!;
        list.path(`pic${i}`, true)!.copyFrom(from);
      }
      list.children.delete(`pic${size}`);
      list.set("ListSize", size - 1);
    });
  }

  /** The node ILaunchAfterFrame was told to open. */
  nextMenu: string | null = null;

  /** ILaunchAfterFrame. Screens name the next one as they close. */
  async openMenuScreen(node: string): Promise<void> {
    const screen = MENU_SCREENS[node.toLowerCase()];
    this.nextMenu = null;
    if (!screen) return;
    const { vm, player } = this.session;
    await this.session.loadScript(`INTERFACE/${screen.script}.c`, true);
    const args = screen.arg === "player" ? [player] : screen.arg === "ship" ? [1] : [];
    vm.entry(screen.init, [`${screen.ini}.ini`, ...args]);
  }

  /** LaunchSaveGame and LaunchLoadGame, on the original save_load.c. */
  async openSaves(isSave: boolean): Promise<void> {
    const { vm } = this.session;
    this.saves = (await this.store?.list()) ?? [];
    this.saveRequest = null;
    this.backToMenu = false;
    await this.session.loadScript("INTERFACE/save_load.c", true);
    vm.entry("InitInterface_B", ["save_load.ini", isSave ? 1 : 0]);
    // The screenshot read fills these in. An entry without one shows the disk.
    this.ui.photos.clear();
    const list = this.ui.root.path("saveslist", true)!;
    for (const pic of list.children.values()) {
      const entry = this.saves.find((s) => s.name === pic.get("descr"));
      if (!entry) continue;
      pic.set("savestr", entry.describe);
      pic.set("img1", "");
      if (entry.picture) this.ui.photos.set(entry.name, entry.picture);
    }
  }

  /** Whether the menu's Load has anything to offer. */
  async hasSaves(): Promise<boolean> {
    this.saves = (await this.store?.list()) ?? [];
    return this.saves.length > 0;
  }

  /** The script tables a save carries. */
  get savedTables(): { stores: Obj[]; towns: Obj } {
    const { vm } = this.session;
    return { stores: (vm.globals.get("stores") as Obj[]) ?? [], towns: vm.globals.get("objtownstatetable") as Obj };
  }

  /** The script's view of the location the player is in. */
  private readonly here = new Obj();

  setLocation(id: string, town: string | undefined, label?: string | null): void {
    this.here.set("id", id);
    this.here.set("id.label", label ?? id);
    this.here.set("townsack", town ?? "");
    if (!town) this.here.children.delete("townsack");
  }

  /** LaunchHireCrew and LaunchCannons: screens that take nothing but their ini. */
  async openScreen(name: "hirecrew" | "cannons"): Promise<void> {
    await this.session.loadScript(`INTERFACE/${name}.c`, true);
    if (name === "hirecrew") this.session.vm.entry("RecalculateHireCrew", [0]); // a town's pool turns over every ten days
    this.session.vm.entry("InitInterface", [`${name}.ini`]);
  }

  /** One Obj per location, as Locations[] holds its boxes. They keep their contents between visits. */
  private readonly boxes = new Map<string, Obj>();
  private boxLocators: string[] = [];

  /** Box_OnLoadLocation: fills the location's boxes, or refills them once SPAWN_TIME has passed. */
  loadBoxes(location: string, locators: string[]): void {
    if (!locators.length) return;
    const { vm } = this.session;
    const place = this.place(location);
    this.boxLocators = locators.map((l) => l.toLowerCase());
    vm.entry("Box_OnLoadLocation", [place]);
  }

  private place(location: string): Obj {
    // Once the scripts run, their Locations[] holds what quests put in the boxes.
    const locations = this.session.vm.globals.get("locations") as unknown as Obj[];
    const real = this.session.events ? locations[toNumber(this.session.vm.call("FindLocation", [location]))] : null;
    const key = location.toLowerCase();
    if (real) {
      this.boxes.set(key, real);
      return real;
    }
    const place = this.boxes.get(key) ?? new Obj().set("id", location);
    this.boxes.set(key, place);
    return place;
  }

  private now(): number {
    const { vm } = this.session;
    const when = ["GetTime", "GetDataDay", "GetDataMonth", "GetDataYear"].map((f) => toNumber(vm.call(f)));
    return toNumber(vm.call("Items_MakeTime", when));
  }

  /**
   * RandItems_OnLoadLocation: what lies at each randitem locator. Its rules, on the attributes it keeps, so a taken
   * item stays gone for SPAWN_TIME and all of it goes in a save. Only the drawing is left to the game. fixed is
   * Locations[].items, which names what some locators always hold.
   */
  loadRandItems(location: string, locators: string[], fixed: (locator: string) => string | undefined = () => undefined, random: () => number = Math.random): GroundItem[] {
    const { vm } = this.session;
    const place = this.place(location);
    const items = vm.globals.get("items") as Obj[];
    const table = vm.globals.get("randitems") as Obj[];
    const count = toNumber(vm.defines.get("randitems_quantity") as Value);
    const respawn = toNumber(vm.globals.get("spawn_time") as Value);
    const known = new Set(locators.map((l) => l.toLowerCase()));
    const out: GroundItem[] = [];
    const now = this.now();
    for (let i = 1; known.has(`randitem${i}`); i++) {
      const locator = `randitem${i}`;
      const timeKey = `LastSpawnTime${i}`;
      const typeKey = `RandItemType${i}`;
      const spawned = place.get(timeKey) !== "";
      const type = place.get(typeKey) === "" ? -1 : toNumber(place.get(typeKey));
      if (!spawned || (type === -1 && toNumber(place.get(timeKey)) + respawn < now)) {
        const always = fixed(locator);
        const id = always ?? table[Math.floor(random() * count)]?.get("id");
        const index = items.findIndex((item) => item.get("id") === id);
        if (index < 0) continue;
        place.set(timeKey, always ? toNumber(vm.call("Items_MakeTime", [0, 15, 1, 2003])) : now);
        if (!items[index].get("model")) continue;
        place.set(typeKey, index);
      }
      const current = place.get(typeKey) === "" ? -1 : toNumber(place.get(typeKey));
      if (current >= 0) out.push({ locator, slot: i, model: items[current].get("model"), folder: items[current].get("folder") || "items" });
    }
    return out;
  }

  /** Item_OnPickItem for a random item. Returns what the log says. */
  pickRandItem(location: string, slot: number): string | null {
    const { vm, player } = this.session;
    const place = this.place(location);
    const type = toNumber(place.get(`RandItemType${slot}`));
    const item = (vm.globals.get("items") as Obj[])[type];
    if (!item || type < 0) return null;
    vm.call("GiveItem2Character", [player, item.get("id")]);
    place.set(`RandItemType${slot}`, -1);
    return this.gotItem(item);
  }

  /** Items_ShowItem: quest items lying in this location, or put down at their use locator. */
  questItemsAt(location: string): QuestItem[] {
    const items = this.session.vm.globals.get("items") as Obj[];
    const here = location.toLowerCase();
    const out: QuestItem[] = [];
    items.forEach((item, index) => {
      if (!(item instanceof Obj) || !item.get("model") || toNumber(item.get("shown")) !== 1) return;
      const start = item.get("startLocator");
      const locator = start || item.get("useLocator");
      const at = start ? item.get("startLocation") : item.get("useLocation");
      if (!locator || at.toLowerCase() !== here) return;
      out.push({ index, locator, model: item.get("model"), folder: item.get("folder") || "items", placed: !start });
    });
    return out;
  }

  /** Item_OnEnterLocator's button half: the item this locator waits for, or -1. */
  itemForButton(location: string, locator: string): number {
    const items = this.session.vm.globals.get("items") as Obj[];
    return items.findIndex(
      (item) =>
        item instanceof Obj &&
        item.has("shown") &&
        toNumber(item.get("shown")) === 0 &&
        item.get("useLocation").toLowerCase() === location.toLowerCase() &&
        item.get("useLocator").toLowerCase() === locator.toLowerCase(),
    );
  }

  /** Item_OnPickItem for a quest item. Returns what the log says. */
  pickQuestItem(index: number): string {
    const { vm, player } = this.session;
    const item = (vm.globals.get("items") as Obj[])[index];
    item.set("shown", 0);
    vm.call("GiveItem2Character", [player, item.get("id")]);
    return this.gotItem(item);
  }

  /** Item_OnUseItem: the item goes from the player to the locator, and its OnUse_ quest runs. */
  useQuestItem(index: number): string {
    const { vm, player } = this.session;
    const item = (vm.globals.get("items") as Obj[])[index];
    item.set("shown", 1).set("startLocator", "");
    vm.call("TakeItemFromCharacter", [player, item.get("id")]);
    this.session.events?.run("CompleteQuestName", [`OnUse_${item.get("id")}`]);
    return `Using ${item.get("id")}`;
  }

  private gotItem(item: Obj): string {
    const { vm } = this.session;
    const file = toNumber(vm.call("LanguageOpenFile", ["ItemsDescribe.txt"]));
    return `You've got ${toText(vm.call("LanguageConvertString", [file, item.get("name")]))}!`;
  }

  /** A box in a location loaded so far, or null. */
  box(location: string, locator: string): Obj | null {
    return this.boxes.get(location.toLowerCase())?.path(locator, false) ?? null;
  }

  /** Every box touched so far, for a save. */
  get savedBoxes(): Record<string, Obj> {
    return Object.fromEntries(this.boxes);
  }

  /** The boxes of a loaded game, in place of whatever this session had filled. */
  restoreBoxes(saved: Record<string, (place: Obj) => void>): void {
    this.boxes.clear();
    if (this.session.events) return; // they are in Locations[], which is saved whole
    for (const [key, restore] of Object.entries(saved)) {
      const place = new Obj();
      restore(place);
      this.boxes.set(key, place);
    }
  }

  /** What PotcBoxHover shows: the name of an entry in a chest's screen. */
  private boxItemName(mine: boolean, index: number): string {
    const { vm } = this.session;
    const id = toText(vm.call("GetItemIDByOrder", [mine ? 1 : 0, index]));
    if (id === "Money") return "Gold";
    const item = (vm.globals.get("items") as Obj[]).find((i) => i.get("id") === id);
    const name = item?.get("name");
    return name ? toText(vm.call("LanguageConvertString", [vm.globals.get("idlngfile") as Value, name])) : id;
  }

  /** Box_EnterToLocator: a private box offers itself only once a quest has opened it. */
  boxOffered(location: string, locator: string): boolean {
    const box = this.boxes.get(location.toLowerCase())?.path(locator, false);
    if (!box) return false;
    return !locator.toLowerCase().includes("private") || toNumber(box.get("opened")) === 1;
  }

  /** OpenBoxProcedure and LaunchItemsBox. */
  async openBox(location: string, locator: string): Promise<void> {
    const place = this.boxes.get(location.toLowerCase());
    const box = place?.path(locator, false);
    if (!box) return;
    if (!box.children.size) box.set("Money", 0);
    await this.session.loadScript("INTERFACE/itemsbox.c", true);
    this.session.vm.entry("InitInterface_RS", ["itemsbox.ini", box, ""]);
  }

  /** What the patch's script edits add to each list entry, asked of the same functions the scripts call. */
  private gridCounts(kind: GridCounts, entry: Obj): { mine?: number; theirs?: number; number?: string } {
    const { vm, player } = this.session;
    if (kind === "store") {
      const index = toNumber(entry.get("goodsIndex"));
      return { mine: toNumber(vm.call("GetCargoGoods", [player, index])), theirs: toNumber(vm.call("GetStoreGoodsQuantity", [vm.globals.get("refstore")!, index])) };
    }
    if (kind === "trader") return { mine: toNumber(vm.call("GetCharacterItem", [player, entry.get("itemID")])), theirs: toNumber(entry.get("str1").slice(1)) };
    return { number: (vm.globals.get("cannon") as Obj[])[toNumber(entry.get("cannon"))]?.get("caliber") ?? "" };
  }

  /** LaunchShipyard: repairs and ships, through the game's own shipyard.c. */
  async openShipyard(master: Obj): Promise<void> {
    const { vm } = this.session;
    await this.session.loadScript("INTERFACE/shipyard.c", true);
    vm.entry("InitInterface_R", ["shipyard.ini", master]);
  }

  async openStore(store: number): Promise<void> {
    const { vm, player } = this.session;
    await this.session.loadScript("INTERFACE/store.c", true);
    const stores = vm.globals.get("stores") as Value[];
    vm.entry("InitInterface_RR", ["store.ini", player, stores[store]]);
  }

  /** An entry of Islands[], as InitIslands filled it in. */
  island(id: string): IslandInfo | null {
    const islands = this.session.vm.globals.get("islands") as Obj[];
    const island = islands.find((i) => i.get("id").toLowerCase() === id.toLowerCase());
    if (!island) return null;
    return {
      id: island.get("id"),
      folder: island.get("filespath.models").replace(/\\/g, "/"),
      model: island.get("model"),
      reflected: island.get("refl_model"),
      locators: island.get("locators"),
      reloads: [...(island.path("reload", false)?.children.values() ?? [])].map((r) => ({
        label: r.get("label"),
        name: r.get("name"),
        go: r.get("go"),
        emerge: r.get("emerge"),
        radius: Number(r.get("radius")) || 200,
        fort: r.get("fort.model") ? { model: r.get("fort.model"), locators: r.get("fort.locators") } : undefined,
      })),
    };
  }

  /** The islands of the world map, as wdmInitWorldMap lays them out. */
  async mapIslands(): Promise<MapIsland[]> {
    const { vm } = this.session;
    if (!vm.globals.has("worldmap")) {
      await this.session.loadScript("worldmap/worldmap_globals.c");
      await this.session.loadScript("worldmap/worldmap_init.c");
      vm.globals.set("worldmap", new Obj());
      vm.entry("wdmInitWorldMap");
    }
    const map = vm.globals.get("worldmap") as Obj;
    return [...(map.path("islands", false)?.children.values() ?? [])].map((i) => ({
      id: i.get("name"),
      label: i.get("label.text"),
      x: Number(i.get("position.rx")),
      z: Number(i.get("position.rz")),
      radius: Number(i.get("radius")),
      centreX: Number(i.get("position.x")),
      centreZ: Number(i.get("position.z")),
      kRadius: Number(i.get("kradius")),
    }));
  }

  /** Every island's locations, as WdmIslands reads them when the map opens. */
  async mapLocations(): Promise<MapLocation[]> {
    await this.mapIslands();
    return this.eachMapLocation().map(([island, loc]) => ({
      island: island.get("name"),
      name: loc.get("name"),
      text: loc.get("label.text"),
      icon: loc.has("label.icon") ? Number(loc.get("label.icon")) : -1,
      model: loc.get("modelName"),
      x: Number(loc.get("position.x")) || 0,
      y: Number(loc.get("position.y")) || 0,
      z: Number(loc.get("position.z")) || 0,
      ay: Number(loc.get("position.ay")) || 0,
      visible: loc.get("visible") === "true",
    }));
  }

  private eachMapLocation(): [Obj, Obj][] {
    const map = this.session.vm.globals.get("worldmap") as Obj | undefined;
    const islands = [...(map?.path("islands", false)?.children.values() ?? [])];
    return islands.flatMap((island) => [...(island.path("locations", false)?.children.values() ?? [])].map((loc): [Obj, Obj] => [island, loc]));
  }

  /** wdmOpenLocation, on every location load: a place the player has stood in is on the map from now on. */
  async openMapLocation(name: string): Promise<void> {
    if (!name) return;
    await this.mapIslands();
    for (const [, loc] of this.eachMapLocation()) {
      if (loc.get("name") !== name) continue;
      loc.set("visible", "true");
      if (loc.path("label", false)) loc.set("label.visible", "true");
    }
  }

  /** The locations opened, for a save. */
  get mapSeen(): string[] {
    return this.eachMapLocation().filter(([, loc]) => loc.get("visible") === "true").map(([, loc]) => loc.get("name"));
  }

  async restoreMapSeen(names: string[]): Promise<void> {
    await this.mapIslands();
    for (const [, loc] of this.eachMapLocation()) {
      const seen = names.includes(loc.get("name"));
      loc.set("visible", seen ? "true" : "false");
      if (loc.path("label", false)) loc.set("label.visible", seen ? "true" : "false");
    }
  }

  private shipClass(t: Obj): ShipClass {
    const n = (key: string) => Number(t.get(key)) || 0;
    const stats: ShipStats = {
      speedRate: n("SpeedRate"),
      turnRate: n("TurnRate"),
      capacity: n("Capacity"),
      speedDependWeight: n("SpeedDependWeight"),
      turnDependWeight: n("TurnDependWeight"),
      turnDependSpeed: n("TurnDependSpeed"),
      accelY: n("InertiaAccelerationY"),
      brakeY: n("InertiaBrakingY"),
      accelZ: n("InertiaAccelerationZ"),
      brakeZ: n("InertiaBrakingZ"),
    };
    // Hull size by the ship's class: the box a ball must fall in.
    const size = Math.max(1, 8 - n("Class"));
    return {
      model: t.get("Name"),
      stats,
      hp: n("HP"),
      broadside: Math.floor(n("CannonsQuantity") / 3),
      length: 7 + size * 3,
      beam: 2 + size * 0.5,
      weight: n("Weight"),
      rating: n("Class"),
      typeIndex: (this.session.vm.globals.get("shipstypes") as Obj[]).indexOf(t),
    };
  }

  /** The player's ship as a fighting ship. */
  playerClass(): ShipClass | null {
    return this.classOf(this.session.player);
  }

  /** A full rig for this ship type: refShip.SP = refBaseShip.SP in SetBaseShipData. */
  spOf(captain: Obj): number {
    const t = (this.session.vm.globals.get("shipstypes") as Obj[])[toNumber(captain.get("Ship.Type"))];
    return Number(t?.get("SP")) || 0;
  }

  /** Any captain's ship as a fighting ship. */
  classOf(captain: Obj): ShipClass | null {
    const t = (this.session.vm.globals.get("shipstypes") as Obj[])[toNumber(captain.get("Ship.Type"))];
    return t ? this.shipClass(t) : null;
  }

  /** The captain of a ship met at sea, as the encounter loop in sea.c and Ship_Add2Sea set one up. */
  fantom(type: ShipClass, kind: "war" | "trade" | "pirate" = "pirate"): Obj {
    const { vm, player } = this.session;
    const c = new Obj();
    const nation = toNumber(vm.defines.get("pirate") ?? 3);
    c.set("sex", "man").set("Nation", nation).set("Ship.Type", type.typeIndex ?? 0).set("Ship.Crew.Morale", STARTING_MORALE);
    c.set("Experience", 0).set("Skill.FreeSkill", 0);
    c.set("id", `fenc_${this.session.addCharacter(c)}`);
    vm.entry("SetRandomNameToCharacter", [c]);
    vm.entry("SetRandomNameToShip", [c]);
    vm.entry("SetRandomFaceToCharacter", [c]);
    vm.entry("Fantom_SetRandomSkills", [c, kind]);
    vm.entry("Fantom_SetRandomMoney", [c, kind]);
    const rating = type.rating ?? 6;
    c.set("Rank", Math.max(1, Math.trunc(toNumber(player.get("rank")) + Math.floor(Math.random() * 5) - 2 + Math.trunc((7 - rating) / 2))));
    vm.entry("SetBaseShipData", [c]);
    vm.entry("Ship_SetFantomData", [c]);
    vm.entry("Fantom_SetBalls", [c, kind]);
    vm.entry("Fantom_SetGoods", [c, kind]);
    return c;
  }

  /**
   * ShipDead: how she was lost and to whom, which the Character_Capture quest condition reads, and the experience: twice
   * the sunk hull, weighted by the two ships' classes.
   */
  private shipDead(dead: number, killer: number, how: number): void {
    const { vm } = this.session;
    const ship = this.session.characterAt(dead);
    ship.set("Ship.HP", 0);
    ship.set("Killer.Status", how).set("Killer.Index", killer);
    if (killer < 0) return;
    const by = this.session.characterAt(killer);
    const lost = this.classOf(ship);
    const mine = this.classOf(by);
    if (lost && mine) vm.entry("AddCharacterExp", [by, 2 * Math.trunc((lost.hp * (mine.rating ?? 1)) / (lost.rating ?? 1))]);
  }

  /** Ship.Cargo.Goods, as the names and how many of each. */
  cargoOf(captain: Obj): [string, number][] {
    const goods = captain.path("Ship.Cargo.Goods", false);
    return goods ? [...goods.children].map(([key, n]) => [goods.names.get(key) ?? key, toNumber(n.value)]) : [];
  }

  /** What Goods[] says of these goods afloat, or null for what sinks. */
  floatingKind(good: string): FloatingKind | null {
    const { vm } = this.session;
    const kind = (vm.globals.get("goods") as Obj[])[toNumber(vm.call("FindGood", [good]))];
    if (!kind?.has("Swim.Model")) return null;
    return { model: kind.get("Swim.Model"), minutes: toNumber(kind.get("Swim.Time")), units: toNumber(kind.get("Units")) || 1 };
  }

  /**
   * AISeaGoods_ShipEatGood: as much of it as the hold takes. Returns what to tell the player. The rest is lost, and so
   * is all of it when the hold is full: the script sets DeleteGoodAnyway.
   */
  takeFloating(captain: Obj, good: string, packs: number): string {
    const { vm } = this.session;
    const index = toNumber(vm.call("FindGood", [good]));
    const kind = (vm.globals.get("goods") as Obj[])[index];
    const weight = toNumber(kind.get("Weight")) || 1;
    vm.call("RecalculateCargoLoad", [captain]);
    const room = Math.trunc((toNumber(vm.call("GetCargoMaxSpace", [captain])) - toNumber(captain.get("Ship.Cargo.Load"))) / weight);
    const file = toNumber(vm.call("LanguageOpenFile", ["SeaSection.txt"]));
    const say = (key: string) => toText(vm.call("LanguageConvertString", [file, key]));
    const name = say(`seg_${good}`);
    if (room <= 0) return say("Ship_cant_got_good").replace("%1", name);
    const taken = Math.min(packs, room);
    vm.entry("AddCharacterGoods", [captain, index, taken * (toNumber(kind.get("Units")) || 1)]);
    return say("Ship_got_good").replace("%1", String(taken * weight)).replace("%2", name);
  }

  /** The player sank `dead`. */
  sank(dead: Obj): void {
    this.shipDead(toNumber(dead.get("index")), 0, toNumber(this.session.vm.defines.get("kill_by_ball") ?? 1));
  }

  addExperience(amount: number): void {
    const { vm, player } = this.session;
    vm.entry("AddCharacterExp", [player, amount]);
  }

  /** A skill as TmpSkill holds it: Ship_UpdateTmpSkills divides by SKILL_MAX. */
  tmpSkill(captain: Obj, skill: string): number {
    return Number(captain.get(`skill.${skill}`)) / 10 || 0;
  }

  /** Deck id from ShipsTypes[].AbordageLocation, through GetShipLocationID. */
  deckOf(captain: Obj): string {
    return toText(this.session.vm.entry("GetShipLocationID", [captain]) ?? "");
  }

  /** LAi_GetBoardingModel: a sailor of this captain's nation. The player's side has its own list. */
  boardingModel(captain: Obj): string | null {
    const { vm, player } = this.session;
    const nations = vm.globals.get("nations") as Obj[];
    const nation = toNumber(captain.get("nation"));
    const list = nations[nation < 0 ? 3 : nation]?.path(`boardingModel.${captain === player ? "player" : "enemy"}`, false);
    const models = [...(list?.children.values() ?? [])];
    if (!models.length) return null;
    return String(models[Math.floor(Math.random() * models.length)]?.value ?? "") || null;
  }

  /** LAi_NPC_EquipBladeSelection. */
  bladeFor(rank: number): string {
    return toText(this.session.vm.entry("LAi_NPC_EquipBladeSelection", [rank]));
  }

  /** What a character's sheet and equipment mean in a fight. An empty attribute leaves the fighter's own value. */
  fitFighter(sheet: Obj, fighter: Fighter): void {
    const { vm } = this.session;
    const n = (key: string) => Number(sheet.get(key));
    fighter.fencing = toNumber(vm.call("LAi_GetCharacterFightLevel", [sheet])) * 10;
    fighter.rank = n("rank") || 1;
    const item = (id: string) => (vm.globals.get("items") as Obj[]).find((i) => i instanceof Obj && i.get("id").toLowerCase() === id.toLowerCase());
    const blade = item(sheet.get("equip.blade"));
    if (blade) fighter.blade = this.bladeStats(blade.get("id")) ?? fighter.blade;
    if (blade?.has("piercing")) fighter.piercing = Number(blade.get("piercing")) / 100;
    if (blade?.has("block")) fighter.block = Number(blade.get("block")) / 100;
    const gun = item(sheet.get("equip.gun"));
    if (gun) fighter.gun = this.bladeStats(gun.get("id")) ?? fighter.gun;
    if (sheet.has("chr_ai.dmgbldmin")) fighter.blade = { damageMin: n("chr_ai.dmgbldmin"), damageMax: n("chr_ai.dmgbldmax") };
    if (sheet.has("chr_ai.dmggunmin")) fighter.gun = { damageMin: n("chr_ai.dmggunmin"), damageMax: n("chr_ai.dmggunmax") };
    if (sheet.has("chr_ai.piercing")) fighter.piercing = n("chr_ai.piercing");
    if (sheet.has("chr_ai.block")) fighter.block = n("chr_ai.block");
    if (sheet.has("chr_ai.accuracy")) fighter.accuracy = n("chr_ai.accuracy");
    fighter.perks = new Set(FIGHT_PERKS.filter((p) => toNumber(vm.call("IsCharacterPerkOn", [sheet, p])) !== 0));
  }

  /** The damage an item in Items[] does, from initItems.c. */
  bladeStats(id: string): Weapon | null {
    const items = this.session.vm.globals.get("items") as Obj[];
    const item = items.find((i) => i instanceof Obj && i.get("id").toLowerCase() === id.toLowerCase());
    const damageMin = Number(item?.get("dmg_min"));
    const damageMax = Number(item?.get("dmg_max"));
    return damageMin && damageMax ? { damageMin, damageMax } : null;
  }

  /** The node the transfer screens return to, as ICurNode in interface.c. */
  private ransackNode = "";

  /** LaunchRansackMain: ransack_main.c on transfer_main.ini, as BaseInterface.c pairs them. */
  async openRansack(enemy: Obj, node = ""): Promise<void> {
    const { vm, player } = this.session;
    await this.session.loadScript("INTERFACE/ransack_main.c", true);
    vm.entry("InitInterface_RRS", ["transfer_main.ini", player, enemy, node]);
  }

  /** ProcessInterfaceControl's case for the screen that just closed: true once the player has finished. */
  get ransackDone(): boolean {
    const { vm } = this.session;
    const code = vm.globals.get("interfaceresultcommand");
    return !["rc_interface_transfer_start_goods", "rc_interface_transfer_start_crew", "rc_interface_transfer_main_return"].some(
      (name) => vm.defines.get(name) === code,
    );
  }

  /** The next of the capture screens, as interface.c chains them. */
  async nextRansackScreen(enemy: Obj): Promise<void> {
    const { vm, player } = this.session;
    const code = vm.globals.get("interfaceresultcommand");
    if (code === vm.defines.get("rc_interface_transfer_start_goods")) {
      this.ransackNode = this.ui.current;
      await this.session.loadScript("INTERFACE/transfer_goods.c", true);
      vm.entry("InitInterface_RR", ["transfer_goods.ini", player, enemy]);
    } else if (code === vm.defines.get("rc_interface_transfer_start_crew")) {
      this.ransackNode = this.ui.current;
      await this.session.loadScript("INTERFACE/transfer_crew.c", true);
      vm.entry("InitInterface_RR", ["transfer_crew.ini", player, enemy]);
    } else await this.openRansack(enemy, this.ransackNode);
  }

  /**
   * SeaLogin's quest groups: those whose location is this island, and those named for this login. Their captains are
   * the scripts' characters, and the dead stay out, as Sea_LoginGroup leaves them.
   */
  questGroups(island: string | null, named: string[] = []): QuestGroup[] {
    const { vm } = this.session;
    const groups = (vm.globals.get("aigroups") as unknown as Obj[] | undefined) ?? [];
    const wanted = new Set(named.map((n) => n.toLowerCase()));
    const out: QuestGroup[] = [];
    for (const group of groups) {
      const id = group?.get?.("id");
      if (!id) continue;
      const here = !!island && group.get("location").toLowerCase() === island.toLowerCase();
      if (!here && !wanted.has(id.toLowerCase())) continue;
      const ships = [...(group.path("Quest", false)?.children.values() ?? [])]
        .map((ship) => this.session.characterAt(toNumber(ship.get("index"))))
        .filter((c) => !toNumber(vm.call("LAi_IsDead", [c])));
      if (!ships.length) continue;
      for (const c of ships) vm.call("CharacterUpdateShipFromBaseShip", [toNumber(c.get("index"))]);
      const locator = group.get("location.group") && group.get("location") !== "none" ? { group: group.get("location.group"), name: group.get("location.locator") } : null;
      out.push({ id, ships, locator, near: group.get("location.neargroup"), x: Number(group.get("Pos.x")) || 0, z: Number(group.get("Pos.z")) || 0, yaw: Number(group.get("Pos.ay")) || 0 });
    }
    return out;
  }

  /** Whether this captain's ship fights the player: told to by a quest, or by the relation sea.c sets for each group. */
  isEnemy(captain: Obj, group: string | null): boolean {
    const { vm, mainIndex } = this.session;
    if (group) {
      const rGroup = (vm.globals.get("aigroups") as unknown as Obj[]).find((g) => g?.get?.("id").toLowerCase() === group.toLowerCase());
      if (rGroup && toNumber(rGroup.get("Task")) === vm.defines.get("aitask_attack") && rGroup.get("Task.Target") === vm.defines.get("player_group")) return true;
    }
    return vm.call("GetRelation", [mainIndex, toNumber(captain.get("index"))]) === vm.defines.get("relation_enemy");
  }

  /** Ship_FireAction: a shot at anyone not already an enemy makes one of them, and of their nation in sight of land. */
  fireAtFriend(captain: Obj, nearLand: boolean): void {
    const { vm, mainIndex } = this.session;
    const enemy = vm.defines.get("relation_enemy") as number;
    if (nearLand) vm.call("SetNationRelation2MainCharacter", [toNumber(captain.get("nation")), enemy]);
    vm.call("SetCharacterRelationBoth", [mainIndex, toNumber(captain.get("index")), enemy]);
  }

  /**
   * Ship_FireAction for a companion: a point of reputation, and SeaAI_SetCompanionEnemy for one that may turn. The
   * group she fights in from then on, or null while she stays.
   */
  fireAtCompanion(captain: Obj): string | null {
    const { vm, player } = this.session;
    vm.call("ChangeCharacterReputation", [player, -1]);
    if (!toNumber(captain.get("CompanionEnemyEnable"))) return null;
    vm.entry("SeaAI_SetCompanionEnemy", [captain]);
    return `cmpenemy_${captain.get("index")}`;
  }

  /** Character_SetAbordageEnable: some quest captains can't be boarded. */
  canBeBoarded(captain: Obj): boolean {
    return toNumber(this.session.vm.call("Character_IsAbordageEnable", [captain])) !== 0;
  }

  /** ShipDead's part for a captain: LAi_IsDead from here on, which is what Group_isDead counts. */
  captainLost(captain: Obj): void {
    this.session.vm.call("LAi_SetCurHP", [captain, 0]);
  }

  /** GenerateMapEncounter: a slot of MapEncounters[], or -1 if the scripts have nothing fitting here and now. */
  mapEncounter(kind: "merchant" | "follow" | "warring", island: string | null): number {
    return this.mapEncounters(kind, island)[0];
  }

  /** GenerateMapEncounter's slots: one, or two for a battle, whose second is the first's enemy. -1 for none. */
  mapEncounters(kind: "merchant" | "follow" | "warring", island: string | null): [number, number] {
    const { vm } = this.session;
    const type = vm.defines.get(`wdm_etype_${kind}`) as number;
    const first = toNumber(vm.entry("PortMapEncounter", [type, island ?? ""]));
    return [first, first < 0 ? -1 : toNumber(vm.globals.get("iportencounter2") as Value)];
  }

  /** Group_GetAttackHP, which only the ships on the water can answer. */
  attackHp: (group: string, distance: number) => number = () => 0;
  /** What Ship_Walk_Create last sent to PeopleOnShip. */
  private walk: WalkMap | null = null;
  private walksReady = false;

  /**
   * SeaLogin's end: the player's own group with the companions in it, the captains told their groups, and each group
   * set its task, which AIAttack.c, AIRunAway.c and AIShip.c share out among the ships as SeaAI.Task.
   */
  loginSeaGroups(groups: { id: string; ships: Obj[]; yaw: number }[], companions: Obj[]): void {
    const { session } = this;
    const { vm, player, mainIndex } = session;
    const run = (name: string, ...args: Value[]) => session.events?.run(name, args);
    const task = (name: string) => vm.defines.get(`aitask_${name}`);
    const ours = toText(vm.defines.get("player_group") ?? "");
    const enlist = (captain: Obj, group: string) => {
      captain.set("SeaAI.Group.Name", group);
      captain.path("SeaAI", false)?.children.delete("task");
    };
    run("Group_DeleteGroup", ours);
    run("Group_SetGroupCommander", ours, player.get("id"));
    for (const captain of [player, ...companions]) {
      enlist(captain, ours);
      run("Group_AddCharacter", ours, captain.get("id"));
    }
    for (const { id, ships } of groups) {
      if (!this.seaGroup(id)?.get("MainCharacter")) run("Group_SetGroupCommander", id, ships[0].get("id"));
      for (const captain of ships) enlist(captain, id);
    }
    for (const { id, ships, yaw } of groups) {
      const group = this.seaGroup(id);
      if (!group) continue;
      const does = toNumber(group.get("Task"));
      if (does === task("runaway")) run("Group_SetTaskRunaway", id);
      else if (does === task("attack") && this.seaGroup(group.get("Task.Target"))) run("Group_SetTaskAttack", id, group.get("Task.Target"));
      else if (does === task("move")) {
        const to = group.has("Task.Target.Pos.x")
          ? [Number(group.get("Task.Target.Pos.x")) || 0, Number(group.get("Task.Target.Pos.z")) || 0]
          : [10000 * Math.sin(yaw), 10000 * Math.cos(yaw)];
        run("Group_SetTaskMove", id, ...to);
      }
      // The whole group stands to the player as its commander does.
      const relation = vm.call("GetRelation", [mainIndex, this.commanderOf(id, ships[0])]);
      for (const captain of ships) run("SetCharacterRelationBoth", toNumber(captain.get("index")), mainIndex, relation);
    }
  }

  private seaGroup(id: string): Obj | null {
    const groups = this.session.vm.globals.get("aigroups") as unknown as Obj[];
    return (id && groups.find((g) => g?.get?.("id").toLowerCase() === id.toLowerCase())) || null;
  }

  private commanderOf(group: string | null, captain: Obj): number {
    const id = group && this.seaGroup(group)?.get("MainCharacter");
    const index = id ? this.session.indexOf(id) : -1;
    return index >= 0 ? index : toNumber(captain.get("index"));
  }

  /** Whether two ships are at war, as their groups' commanders are. */
  atWar(a: Obj, groupA: string | null, b: Obj, groupB: string | null): boolean {
    const { vm } = this.session;
    return vm.call("GetRelation", [this.commanderOf(groupA, a), this.commanderOf(groupB, b)]) === vm.defines.get("relation_enemy");
  }

  /** GrpChkTsk's Group_CheckTask: AIAttack_CheckTask gives new targets for sunk ones, and breaks off a fight that goes badly. */
  checkGroupTask(group: string): void {
    const attacks = toNumber(this.seaGroup(group)?.get("Task") ?? "") === this.session.vm.defines.get("aitask_attack");
    if (attacks && this.seaGroup(this.seaGroup(group)!.get("Task.Target"))) this.session.events?.run("AIAttack_CheckTask", [group]);
  }

  /** Ship_Walk_Create: where the hands go on this captain's kind of ship. Null for one shipWalk.c has no map of. */
  shipWalk(captain: Obj): WalkMap | null {
    const { events, vm } = this.session;
    if (!this.walksReady) events?.run("Ship_Walk_Init");
    this.walksReady = true;
    this.walk = null;
    events?.runWith("Ship_Walk_Create", [toNumber(captain.get("index")), captain.path("Ship", true) ?? vm.globals.get("peopleonship") ?? ""]);
    return this.walk;
  }

  /** Ship_FireAction's end: the player's group is at them, and they choose between fighting back and running. */
  attackGroup(group: string): void {
    this.session.events?.run("Group_SetTaskAttack", [this.session.vm.defines.get("player_group") as Value, group]);
  }

  /** The task the scripts have put on a captain. target is a character's number, -1 for none. */
  shipTask(captain: Obj): { task: string; target: number; x: number; z: number } {
    const { vm } = this.session;
    const names = ["drift", "attack", "follow", "defend", "abordage", "runaway", "move", "brander"];
    const code = captain.has("SeaAI.Task") ? toNumber(captain.get("SeaAI.Task")) : -1;
    const target = captain.get("SeaAI.Task.Target");
    return {
      task: names.find((n) => vm.defines.get(`aitask_${n}`) === code) ?? "none",
      target: target === "" ? -1 : toNumber(target),
      x: Number(captain.get("SeaAI.Task.Pos.x")) || 0,
      z: Number(captain.get("SeaAI.Task.Pos.z")) || 0,
    };
  }

  /** Ship_SetTaskAttack and its like, on the captain's own account rather than the group's. */
  orderShip(captain: Obj, task: "Attack" | "Defend" | "Runaway" | "Drift", target?: Obj): void {
    const { vm } = this.session;
    const args = [vm.defines.get("secondary_task") ?? 0, toNumber(captain.get("index"))] as Value[];
    if (target) args.push(toNumber(target.get("index")));
    this.session.events?.run(`Ship_SetTask${task}`, args);
  }

  encounterNation(slot: number): number {
    return toNumber((this.session.vm.globals.get("mapencounters") as unknown as Obj[])[slot].get("Nation"));
  }

  releaseEncounter(slot: number): void {
    this.session.vm.entry("ReleaseMapEncounter", [slot]);
  }

  /** SeaLogin's fantom loop: who is aboard a map encounter, and their group. A quest encounter is its group already. */
  loginEncounter(slot: number, fresh = true): { group: string; ships: Obj[] } | { questGroup: string } {
    const { vm } = this.session;
    const encounter = (vm.globals.get("mapencounters") as unknown as Obj[])[slot];
    if (encounter.has("qID")) return { questGroup: encounter.get("qID") };
    // sea.c logs every encounter in one loop, so the second of a battle takes the fantoms after the first's.
    const count = toNumber(vm.entry("PortLoginEncounter", [slot, fresh ? 1 : 0]));
    const first = (vm.defines.get("fantom_characters") as number) + toNumber(vm.globals.get("inumfantoms") as Value) - count;
    const table = vm.globals.get("characters") as unknown as Obj[];
    return { group: encounter.get("GroupName"), ships: Array.from({ length: count }, (_, i) => table[first + i]).filter(Boolean) };
  }

  /** Fort_Login for an island: its commandants, and whether their forts have come back. Models are the game's business. */
  loginForts(island: string): void {
    const { vm } = this.session;
    vm.globals.set("inumforts", 0);
    this.session.events?.run("Fort_Login", [toNumber(vm.call("FindIsland", [island]))]);
  }

  /** The commandant of the fort at this reload. */
  fortCharacter(island: string, locator: string): Obj | null {
    const index = toNumber(this.session.vm.call("Fort_FindCharacter", [island, "reload", locator]));
    return index >= 0 ? this.session.characterAt(index) : null;
  }

  /** Fort_CreateEvent: the fort's hit points go by its guns. */
  fortCreated(captain: Obj, cannons: number): void {
    captain.set("Fort.Cannons.Quantity", cannons).set("Ship.HP", cannons * 100).set("Fort.HP", cannons * 100);
  }

  /** What remains of a fort, after each gun lost. */
  fortHit(captain: Obj, destroyed: number, total: number, crew: number): void {
    captain.set("Ship.HP", (1 - destroyed / total) * Number(captain.get("Fort.HP")));
    captain.set("Ship.Crew.Quantity", Math.max(10, Number(captain.get("Ship.Crew.Quantity")) - crew));
  }

  /**
   * Fort_CannonDamage for a fort not at war with the player: it bears with half a gun's worth from a stranger and a
   * little less from a friend, then its whole nation is at war. True once it is.
   */
  fortProvoked(captain: Obj, damage: number): boolean {
    const { vm, mainIndex } = this.session;
    const friend = vm.call("GetRelation", [mainIndex, toNumber(captain.get("index"))]) === vm.defines.get("relation_friend");
    const total = toNumber(captain.get("Fort.PlayerDamage")) + damage * (friend ? 0.8 : 0.5);
    captain.set("Fort.PlayerDamage", total);
    if (total < 100) return false;
    this.fireAtFriend(captain, true);
    return true;
  }

  /** A fort's gun destroyed: a thousand points, shared among the squadron. */
  fortGunLost(by: Obj): void {
    const { vm } = this.session;
    vm.entry("AddCharacterExp", [by, Math.trunc(1000 / Math.max(1, toNumber(vm.call("GetCompanionQuantity", [by]))))]);
  }

  /** LAi_IsImmortal. */
  isImmortal(captain: Obj): boolean {
    return toNumber(this.session.vm.call("LAi_IsImmortal", [captain])) !== 0;
  }

  /** LaunchFortCapture: the town's booty, on the game's own screen. */
  async openFortCapture(captain: Obj): Promise<void> {
    await this.session.loadScript("INTERFACE/fortcapture.c", true);
    this.session.vm.entry("InitInterface_R", ["fortcapture.ini", captain]);
  }

  /** TelescopeInitParameters: the spyglass in the player's gear, with its power and what it can make out. Null if none. */
  spyglass(): { texture: string; zoom: number; show: (what: string) => boolean } | null {
    const { vm, player } = this.session;
    const id = toText(vm.call("GetCharacterEquipByGroup", [player, "spyglass"]));
    const item = (vm.globals.get("items") as Obj[]).find((i) => i instanceof Obj && i.get("id") === id && !!id);
    if (!item) return null;
    return {
      texture: item.get("scope.texture") || "telescope.tga",
      zoom: Number(item.get("scope.zoom")) || 5.5,
      show: (what) => !item.has(`scope.show.${what}`) || toNumber(item.get(`scope.show.${what}`)) !== 0,
    };
  }

  /** SetSpyGlassData: what the glass tells of a ship. */
  shipReport(captain: Obj, hull: number, sail: number, crew: number, show: (what: string) => boolean, convert: (key: string) => string): string {
    const { vm } = this.session;
    const parts: string[] = [];
    const type = (vm.globals.get("shipstypes") as Obj[])[toNumber(captain.get("Ship.Type"))];
    if (show("ship_name")) parts.push(`${convert(type?.get("Name") ?? "")}: ${captain.get("Ship.Name")}`);
    if (show("nation")) parts.push(toText(vm.call("GetNationNameByType", [toNumber(captain.get("nation"))])));
    if (show("ship_type")) parts.push(`class ${type?.get("Class") ?? "?"}`);
    if (show("hull")) parts.push(`hull ${Math.round(hull * 100)}%`);
    if (show("sail")) parts.push(`sails ${Math.round(sail * 100)}%`);
    if (show("crew")) parts.push(`crew ${Math.round(crew)}`);
    if (show("cannons")) parts.push(`${toNumber(vm.call("GetCannonQuantity", [captain]))} guns`);
    return parts.join(", ");
  }

  /** Fantom_GetShipType: a ship of about the player's size to meet at sea. */
  randomShip(random: () => number = Math.random): ShipClass | null {
    const types = (this.session.vm.globals.get("shipstypes") as Obj[]).filter((t) => {
      const c = Number(t.get("Class"));
      return (c === 5 || c === 6) && Number(t.get("CannonsQuantity")) > 0 && t.get("Name") !== "";
    });
    const t = types[Math.floor(random() * types.length)];
    return t ? this.shipClass(t) : null;
  }

  /** A charge from Goods[], with the hit rules Ship_HullHitEvent keeps by type. */
  chargeBy(good: number): Charge {
    const g = (this.session.vm.globals.get("goods") as Obj[])[good];
    const name = g.get("Name");
    return {
      name,
      good,
      speedV0: Number(g.get("SpeedV0")),
      hull: Number(g.get("DamageHull")),
      rig: Number(g.get("DamageRig")),
      crew: Number(g.get("DamageCrew")),
      ...CHARGE_RULES[name.toLowerCase()],
    };
  }

  /** The four charges in the order of the battle interface's icons. */
  get charges(): Charge[] {
    const { vm } = this.session;
    return ["good_balls", "good_grapes", "good_knippels", "good_bombs"].map((d) => this.chargeBy(vm.defines.get(d) as number));
  }

  chargeOf(captain: Obj): Charge {
    return this.chargeBy(toNumber(captain.get("Ship.Cannons.Charge.Type")));
  }

  /** Ship_ChangeCharge's attributes. The reload it asks for is the Warship's. */
  setCharge(captain: Obj, charge: Charge): void {
    captain.set("Ship.Cannons.Charge", charge.name).set("Ship.Cannons.Charge.Type", charge.good);
  }

  /** Shot of one kind in a captain's hold, through the script's own cargo rules. */
  shotAboard(captain: Obj, charge: Charge): number {
    return toNumber(this.session.vm.entry("GetCargoGoods", [captain, charge.good]));
  }

  spendShot(captain: Obj, charge: Charge, count: number): void {
    this.session.vm.entry("RemoveCharacterGoods", [captain, charge.good, count]);
  }

  /** Ship_CheckSituation: keep the charge while a broadside of it is left, or take the next. Null is none left. */
  enemyCharge(captain: Obj): Charge | null {
    const type = this.classOf(captain);
    const guns = Number((this.session.vm.globals.get("shipstypes") as Obj[])[type?.typeIndex ?? 0]?.get("CannonsQuantity")) || 0;
    const current = this.chargeOf(captain);
    if (this.shotAboard(captain, current) >= guns) return current;
    const [balls, grapes, knippels, bombs] = this.charges;
    return [bombs, balls, grapes, knippels].find((c) => this.shotAboard(captain, c) >= guns) ?? null; // Ship_FindOtherBallType
  }

  /** A ship's guns from Cannon[], or null for a ship that carries none. */
  gunOf(captain: Obj): Gun | null {
    const { vm } = this.session;
    const type = toNumber(captain.get("Ship.Cannons.Type"));
    if (type === vm.defines.get("cannon_type_nonecannon")) return null;
    const c = (vm.globals.get("cannon") as Obj[])[type];
    if (!c) return null;
    return { speed: Number(c.get("SpeedV0")), maxAngle: Number(c.get("FireAngMax")), reload: Number(c.get("ReloadTime")), multiply: Number(c.get("DamageMultiply")) };
  }

  /** What Warship tracks of a ship in a fight, from its sheet and ShipsTypes. */
  fit(captain: Obj): { crew: number; maxCrew: number; minCrew: number; sp: number; maxSp: number; defence: number; repair: number } {
    const t = (this.session.vm.globals.get("shipstypes") as Obj[])[toNumber(captain.get("Ship.Type"))];
    return {
      crew: Number(captain.get("Ship.Crew.Quantity")) || 0,
      maxCrew: Number(t?.get("MaxCrew")) || 1,
      minCrew: Number(t?.get("MinCrew")) || 1,
      sp: Number(captain.get("Ship.SP")) || 0,
      maxSp: Number(t?.get("SP")) || 0,
      defence: this.tmpSkill(captain, "Defence"),
      repair: this.tmpSkill(captain, "Repair"),
    };
  }

  /** The player's ship, from ShipsTypes in Ships_init.c. */
  ship(): { model: string; stats: ShipStats; load: number; sailing: number } | null {
    const { vm, player } = this.session;
    const types = vm.globals.get("shipstypes") as Obj[];
    const t = types[toNumber(player.get("Ship.Type"))];
    if (!t) return null;
    const n = (key: string) => Number(t.get(key)) || 0;
    return {
      model: t.get("Name"),
      load: toNumber(player.get("Ship.Cargo.Load")),
      sailing: toNumber(player.get("skill.Sailing")),
      stats: {
        speedRate: n("SpeedRate"),
        turnRate: n("TurnRate"),
        capacity: n("Capacity"),
        speedDependWeight: n("SpeedDependWeight"),
        turnDependWeight: n("TurnDependWeight"),
        turnDependSpeed: n("TurnDependSpeed"),
        accelY: n("InertiaAccelerationY"),
        brakeY: n("InertiaBrakingY"),
        accelZ: n("InertiaAccelerationZ"),
        brakeZ: n("InertiaBrakingZ"),
      },
    };
  }

  /** The original mainmenu.c. Only what the port can do yet is switched on. */
  async openMenu(resume: boolean, canSave = false): Promise<void> {
    const { vm } = this.session;
    await this.session.loadScript("INTERFACE/mainmenu.c", true);
    const states = vm.globals.get("interfacestates") as Obj;
    states.set("Buttons.New.enable", 1);
    states.set("Buttons.Resume.enable", resume ? 1 : 0);
    states.set("Buttons.Load.enable", (await this.hasSaves()) ? 1 : 0);
    states.set("Buttons.Save.enable", canSave ? 1 : 0); // not at sea and not while boarding, as mainmenu.c rules
    // Options, Credits and Quit stay off on purpose: the user does not want them added. Do not port them.
    for (const off of ["Options", "Controls", "Credits", "Quit"]) states.set(`Buttons.${off}.enable`, 0);
    vm.entry("InitInterface", ["mainmenu.ini"]);
  }

  /** What the last menu was closed with: interfaceResultCommand against the script's codes. */
  get menuResult(): "new" | "resume" | "load" | "save" | "" {
    const { vm } = this.session;
    const code = vm.globals.get("interfaceresultcommand");
    if (code === vm.defines.get("rc_interface_do_new_game")) return "new";
    if (code === vm.defines.get("rc_interface_do_load_game")) return "load";
    if (code === vm.defines.get("rc_interface_do_save_game")) return "save";
    if (code === vm.defines.get("rc_interface_do_resume_game") || code === vm.defines.get("rc_interface_main_menu_exit")) return "resume";
    return "";
  }

  async openItems(trader: Obj): Promise<void> {
    const { vm, player } = this.session;
    await this.session.loadScript("INTERFACE/itemstrade.c", true);
    vm.entry("InitInterface_RR", ["itemstrade.ini", player, trader]);
  }

}

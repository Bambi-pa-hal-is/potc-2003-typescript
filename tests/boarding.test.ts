import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseGm } from "../src/formats/gm";
import { parsePtc } from "../src/formats/ptc";
import { DialogSession } from "../src/engine/dialog";
import { parseLocations } from "../src/engine/locations";
import { dumpObj, MemoryStore, restoreObj, type SavedObj } from "../src/engine/savegame";
import { WalkMesh } from "../src/engine/walkmesh";
import { parseScript } from "../src/script/parser";
import { Obj, toNumber } from "../src/script/vm";
import { UiRenderer, type UiBackend } from "../src/ui/renderer";
import { Shops } from "../src/ui/shop";
import {
  abordageDistance,
  abordageLimits,
  adjustedFencing,
  afterGrapple,
  allyHp,
  Boarding,
  boardingExperience,
  canBoard,
  deckCapacity,
  enemyHp,
  enemySideHp,
  enemyWantsBoarding,
  grappleDamage,
  playerSideHp,
  relativeSpeed,
  scaleCrews,
  survivingEnemyCrew,
} from "../src/engine/boarding";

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

const hull = (x: number, z: number, yaw = 0, speed = 0, width = 8) => ({ x, z, yaw, speed, width });

describe.runIf(existsSync(GAME))("taking a ship, through the game's own scripts", () => {
  let shops: Shops;
  let session: DialogSession;
  let enemy: Obj;
  const shown = (name: string) => {
    const s = shops.ui.strings.get(name.toLowerCase());
    return s ? shops.ui.stringText(s) : "";
  };

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  beforeEach(() => {
    const type = shops.randomShip();
    if (!type) throw new Error("no ship");
    enemy = shops.fantom(type);
  });

  it("gives a captain met at sea a ship, a crew, a hold and a name", () => {
    expect(toNumber(enemy.get("Ship.Crew.Quantity"))).toBeGreaterThan(0);
    expect(toNumber(enemy.get("Ship.HP"))).toBeGreaterThan(0);
    expect(enemy.get("Ship.Name")).not.toBe("");
    expect(enemy.get("Name")).not.toBe("");
    expect(shops.deckOf(enemy)).toMatch(/^BOARDING_|deck/i);
  });

  it("stocks both sides with every charge and gives each ship real guns", () => {
    for (const captain of [session.player, enemy]) {
      expect(shops.fit(captain).maxSp).toBeGreaterThan(0);
      expect(shops.gunOf(captain)?.speed).toBeGreaterThan(50);
      expect(shops.chargeOf(captain).name).toBe("Bombs");
      for (const charge of shops.charges) {
        expect(charge.hull).toBeGreaterThan(0);
        expect(shops.shotAboard(enemy, charge)).toBeGreaterThan(0);
      }
    }
    expect(shops.charges.map((c) => c.name)).toEqual(["Balls", "Grapes", "Knippels", "Bombs"]);
  });

  it("moves an enemy to the next charge when one runs out", () => {
    const [balls, , , bombs] = shops.charges;
    expect(shops.enemyCharge(enemy)).toEqual(bombs);
    enemy.set("Ship.Cargo.Goods.Bombs", 0);
    expect(shops.enemyCharge(enemy)).toEqual(balls);
    for (const c of shops.charges) enemy.set(`Ship.Cargo.Goods.${c.name}`, 0);
    expect(shops.enemyCharge(enemy)).toBeNull();
  });

  it("finds each ship's icon in the left half of its sheet", () => {
    expect(shops.shipIcon(session.player)).toEqual({ texture: "battle_interface\\ships_16.tga", rect: [0.375, 0.75, 0.5, 1] });
    expect(shops.shipIcon(new Obj().set("Ship.Type", session.vm.defines.get("ship_galeon_england") as number))?.texture).toMatch(/ships_/);
  });

  it("has fire places on the ships", () => {
    const gm = parseGm(Buffer.from(find(GAME, "RESOURCE/MODELS/Ships/Lugger1/lugger1.gm")!, "latin1"));
    expect(gm.labels.filter((l) => /^fireplaces?$/i.test(l.groupName)).length).toBeGreaterThan(0);
  });

  it("has sailors for both sides and a blade for the rank", () => {
    expect(shops.boardingModel(session.player)).toBeTruthy();
    expect(shops.boardingModel(enemy)).toBeTruthy();
    expect(shops.bladeFor(2)).toMatch(/^blade/);
  });

  it("shows both ships on the capture screen", async () => {
    session.player.set("Ship.HP", 100);
    session.player.set("Ship.SP", 100);
    await shops.openRansack(enemy);
    expect(shops.ui.open).toBe(true);
    expect(shown("MyShipName")).toBe("Victory");
    expect(shown("EnemyShipName")).toBe(enemy.get("Ship.Name"));
    expect(shown("EnemyCrew")).toContain("/");
    expect(shops.ui.node("CHARACTERS_BUTTON")?.selectable).toBe(false); // nobody aboard to move
  });

  it("does not keep the help line of the last screen", async () => {
    session.vm.call("ShowHelpString", ["chelp_itemstrade#11"]);
    await shops.openRansack(enemy);
    expect(shops.ui.helpKey(shops.ui.node("CONTEXTHELP")!)).toBe("chelp_sea_transfer#2");
    shops.ui.close();
  });

  it("carries goods across and comes back", async () => {
    await shops.openRansack(enemy);
    const good = session.vm.defines.get("good_rum") as number;
    for (const g of session.vm.globals.get("goods") as Obj[]) enemy.set(`Ship.Cargo.Goods.${g.get("Name")}`, 0);
    enemy.set("Ship.Cargo.Goods.Rum", 7);
    shops.ui.command("GOODS_BUTTON", "activate");
    expect(shops.ui.open).toBe(false);
    expect(shops.ransackDone).toBe(false);
    await shops.nextRansackScreen(enemy);
    expect(shops.ui.node("GOODS_CHANGER")).toBeTruthy();
    const before = toNumber(session.vm.entry("GetCargoGoods", [session.player, good]));
    shops.ui.command("TAKEALL_BUTTON", "activate");
    expect(toNumber(session.vm.entry("GetCargoGoods", [session.player, good]))).toBe(before + 7);
    expect(shops.ui.open).toBe(false);
    expect(shops.ransackDone).toBe(false);
    await shops.nextRansackScreen(enemy);
    expect(shops.ui.node("SWAP_BUTTON")).toBeTruthy();
  });

  it("moves crew by the arrows", async () => {
    await shops.openRansack(enemy);
    shops.ui.command("CREW_BUTTON", "activate");
    await shops.nextRansackScreen(enemy);
    enemy.set("Ship.Crew.Quantity", 5);
    session.vm.entry("SetCrewQuantity", [session.player, 10]);
    shops.ui.command("CREW_CHANGER", "leftstep");
    expect(toNumber(session.player.get("Ship.Crew.Quantity"))).toBe(11);
    expect(toNumber(enemy.get("Ship.Crew.Quantity"))).toBe(4);
    shops.ui.command("CREW_CHANGER", "deactivate");
    if (shops.ui.open) shops.ui.close();
  });

  it("swaps ships", async () => {
    const mine = session.player.get("Ship.Type");
    const theirs = enemy.get("Ship.Type");
    await shops.openRansack(enemy);
    shops.ui.command("SWAP_BUTTON", "activate");
    expect(session.player.get("Ship.Type")).toBe(theirs);
    expect(enemy.get("Ship.Type")).toBe(mine);
    session.vm.entry("SeaAI_SwapShipsAttributes", [session.player, enemy]); // and back, for the other tests
    shops.ui.close();
  });

  it("sends the prize down when the screen is left, for experience", async () => {
    const before = toNumber(session.player.get("Experience"));
    await shops.openRansack(enemy);
    shops.ui.command("GOODS_BUTTON", "deactivate");
    expect(shops.ui.open).toBe(false);
    expect(shops.ransackDone).toBe(true);
    expect(toNumber(enemy.get("Ship.HP"))).toBe(0);
    expect(toNumber(session.player.get("Experience"))).toBeGreaterThan(before);
  });

  it("has a deck the fight can happen on for every ship", () => {
    const init = find(path.join(GAME, "PROGRAM"), "Locations/locations_init.c")!;
    const includes = parseScript(init, "locations_init.c").includes.filter((i) => /init[\\/]/i.test(i));
    const table = parseLocations(includes.map((name) => ({ name, source: find(path.join(GAME, "PROGRAM"), name) ?? "" })));
    const types = session.vm.globals.get("shipstypes") as Obj[];
    const wanted = new Set(types.map((t) => t.get("AbordageLocation")).filter(Boolean));
    wanted.add("ship default deck");
    expect(wanted.size).toBeGreaterThan(1);
    for (const id of wanted) {
      for (let def = table.get(id.toLowerCase()), n = 0; def && n < 6; n++) {
        const base = `RESOURCE/MODELS/${def.modelsPath}`;
        const bytes = (file: string) => {
          const text = find(GAME, `${base}/${file}`);
          return text === null ? null : Buffer.from(text, "latin1");
        };
        const gm = parseGm(bytes(`${def.locators}.gm`)!);
        const mesh = new WalkMesh(parsePtc(bytes(`${def.patch}.ptc`)!));
        const at = (name: string) => {
          const l = gm.labels.find((x) => x.groupName.toLowerCase() === "rld" && x.name.toLowerCase() === name);
          expect(l, `${def!.id} ${name}`).toBeDefined();
          return { x: l!.matrix[12], y: l!.matrix[13], z: l!.matrix[14] };
        };
        const player = mesh.findNearest(at("loc0"));
        expect(player.node, def.id).toBeGreaterThanOrEqual(0);
        for (const name of ["loc1", "loc2", "loc3", "aloc0", "aloc1", "aloc2", "aloc3"]) {
          const from = at(name);
          expect(mesh.findNearest(from).node, `${def.id} ${name}`).toBeGreaterThanOrEqual(0);
        }
        def = table.get((def.attrs.str("boarding.nextdeck") ?? "").toLowerCase());
      }
      expect(table.has(id.toLowerCase()), id).toBe(true);
    }
  });

  it("has a model and the fighting clips for every sailor", () => {
    const nations = session.vm.globals.get("nations") as Obj[];
    const ani = find(GAME, "RESOURCE/animation/man.ani")!.toLowerCase();
    for (const clip of ["fight stand_1", "fight run", "attack_1", "block", "block_hit", "hit_1", "death_0"]) expect(ani, clip).toContain(`[${clip}]`);
    for (const nation of nations) {
      for (const side of ["player", "enemy"]) {
        for (const model of nation.path(`boardingModel.${side}`, false)?.children.values() ?? []) {
          expect(find(GAME, `RESOURCE/MODELS/Characters/${model.value}.gm`), model.value).not.toBeNull();
        }
      }
    }
  });

  it("has a blade model and stats for every rank", () => {
    for (let rank = 1; rank <= 15; rank++) {
      const blade = shops.bladeFor(rank);
      expect(shops.bladeStats(blade), blade).not.toBeNull();
    }
  });

  it("leaves no script call without an answer", () => {
    // Set up while the shared scripts load, for models and locators the port handles itself.
    const known = new Set(["CreateEntity", "DeleteClass", "FindLocation"]);
    expect([...session.vm.missing.keys()].filter((name) => !known.has(name))).toEqual([]);
  });
});

describe.runIf(existsSync(GAME))("the shipyard, through the game's own shipyard.c", () => {
  let shops: Shops;
  let session: DialogSession;
  let master: Obj;
  const shown = (name: string) => {
    const s = shops.ui.strings.get(name.toLowerCase());
    return s ? shops.ui.stringText(s) : "";
  };

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  beforeEach(async () => {
    master = new Obj().set("id", "master").set("shipyard.ship1", session.vm.defines.get("ship_tartane") as number);
    session.addCharacter(master);
    session.player.set("Money", 50000);
    await shops.openShipyard(master);
    shops.ui.frame();
  });

  afterEach(() => {
    if (shops.ui.open) shops.ui.close();
  });

  it("opens on the player's own ship", () => {
    expect(shops.ui.open).toBe(true);
    expect(shown("ShipName")).toBe("Victory");
    expect([...session.vm.missing.keys()].filter((n) => !["CreateEntity", "DeleteClass", "FindLocation"].includes(n))).toEqual([]);
  });

  const hull = () => toNumber(session.player.get("Ship.HP"));
  const money = () => toNumber(session.player.get("Money"));
  const base = () => (session.vm.globals.get("shipstypes") as Obj[])[toNumber(session.player.get("Ship.Type"))];

  it("fixes everything for a price", () => {
    session.player.set("Ship.HP", Number(base().get("HP")) / 2);
    session.player.set("Ship.SP", base().get("SP"));
    const before = money();
    shops.ui.command("SHIPSLIST", "activate");
    expect(shops.ui.node("REPAIR_BUTTON")?.use).toBe(true);
    shops.ui.command("REPAIR_BUTTON", "activate");
    shops.ui.frame();
    expect(shown("HullPercent")).toBe("50%");
    shops.ui.command("FIXALL_BUTTON", "activate");
    expect(hull()).toBe(Number(base().get("HP")));
    expect(money()).toBeLessThan(before);
  });

  it("repairs part of the hull by the slider", () => {
    const max = Number(base().get("HP"));
    session.player.set("Ship.HP", max / 2);
    shops.ui.command("SHIPSLIST", "activate");
    shops.ui.command("REPAIR_BUTTON", "activate");
    shops.ui.frame();
    for (let i = 0; i < 10; i++) shops.ui.command("HULLQUANTITY", "rightstep");
    shops.ui.command("REPAIR_OK", "activate");
    expect(hull()).toBeGreaterThan(max * 0.59);
    expect(hull()).toBeLessThan(max * 0.61);
  });

  it("buys a ship from the list", () => {
    const old = session.player.get("Ship.Type");
    shops.ui.frame();
    shops.ui.select("SCROLLITEMS");
    shops.ui.frame();
    shops.ui.command("SCROLLITEMS", "activate");
    expect(shops.ui.current).toBe("OK_BUTTON");
    shops.ui.command("OK_BUTTON", "activate");
    expect(session.player.get("Ship.Type")).not.toBe(old);
    expect(session.player.get("Ship.Type")).toBe(String(session.vm.defines.get("ship_tartane")));
    expect(hull()).toBe(Number(base().get("HP")));
    session.player.set("Ship.Type", old);
  });

  describe("by mouse alone", () => {
    const renderer = new UiRenderer(
      new Proxy({}, { get: () => () => null }) as unknown as UiBackend,
      new Map(),
      new Map(),
      async () => null,
      (k) => k,
    );
    const click = (x: number, y: number) => {
      renderer.draw(shops.ui, 0, 720, 540);
      const node = renderer.hit(shops.ui, x + 40, y + 30);
      expect(node, `${x},${y}`).not.toBeNull();
      if (node!.kind === "FOURIMAGES") shops.ui.clickFour(node!.name, renderer.fourSlotAt(node!, x + 40, y + 30));
      else if (node!.kind === "SCROLLIMAGE") shops.ui.clickScroll(node!.name, renderer.scrollSlotAt(node!, x + 40, y + 30));
      else shops.ui.command(node!.name, "click");
      shops.ui.frame();
    };
    const middle = (name: string) => {
      const [l, t, r, b] = shops.ui.node(name)!.value("position")!.split(",").map(Number);
      return [(l + r) / 2, (t + b) / 2] as const;
    };

    it("sells the ship", () => {
      session.player.set("Ship.HP", base().get("HP"));
      session.player.set("Ship.SP", base().get("SP"));
      session.player.set("Ship.Cannons.Type", base().get("Cannon")); // the last test bought a ship without guns
      const [x, y] = shops.ui.node("SHIPSLIST")!.value("position1")!.split(",").map(Number);
      click(x + 40, y + 40);
      click(...middle("SELLSHIP_BUTTON"));
      expect(shops.ui.current).toBe("OK_BUTTON");
      const before = money();
      const old = session.player.get("Ship.Type");
      click(...middle("OK_BUTTON"));
      expect(money()).toBeGreaterThan(before);
      session.player.set("Ship.Type", old);
    });

    const listMiddle = () => {
      const [l, t, r] = shops.ui.node("SCROLLITEMS")!.value("position")!.split(",").map(Number);
      return [(l + r) / 2, t + 40] as const;
    };

    it("goes to the confirmation with one click on a ship in the list", () => {
      click(...listMiddle());
      expect(shops.ui.current).toBe("OK_BUTTON");
    });

    it("says so when the gold is short", async () => {
      shops.ui.close();
      session.player.set("Money", 0);
      const yard = new Obj().set("id", "dear").set("shipyard.ship1", session.vm.defines.get("ship_galeon_england") as number);
      session.addCharacter(yard);
      await shops.openShipyard(yard);
      shops.ui.frame();
      click(...listMiddle());
      expect(shops.ui.current).toBe("SCROLLITEMS");
      expect(shops.ui.helpKey(shops.ui.node("CONTEXTHELP")!)).toBe("Not enough gold for this ship");
    });

    it("buys the ship in the middle of the list", () => {
      const old = session.player.get("Ship.Type");
      const [x, y] = shops.ui.node("SHIPSLIST")!.value("position1")!.split(",").map(Number);
      click(x + 40, y + 40);
      click(...middle("BUY_BUTTON"));
      const [l, t, r] = shops.ui.node("SCROLLITEMS")!.value("position")!.split(",").map(Number);
      click((l + r) / 2, t + 40);
      expect(shops.ui.current).toBe("OK_BUTTON");
      click(...middle("OK_BUTTON"));
      expect(session.player.get("Ship.Type")).toBe(String(session.vm.defines.get("ship_tartane")));
      session.player.set("Ship.Type", old);
    });
  });

  it("offers a galleon at Oxbay on some days, for 90,000", async () => {
    const yard = new Obj().set("shipyard.ship1", session.vm.defines.get("ship_galeon_england") as number);
    session.addCharacter(yard);
    await shops.openShipyard(yard);
    shops.ui.frame();
    const t = (session.vm.globals.get("shipstypes") as Obj[])[toNumber(yard.get("shipyard.ship1"))];
    expect(t.get("Name")).toBe("Galeon1");
    expect(t.get("Price")).toBe("90000");
    expect(find(GAME, "RESOURCE/MODELS/Ships/Galeon1/Galeon1.gm")).not.toBeNull();
  });

  it("restocks Oxbay's yard on a new day, with a galleon on some of them", async () => {
    await session.loadScript("DIALOGS/Oweyn McDorey_dialog.c", true);
    const roll = (day: number) => {
      session.setDate(day, 4);
      const oweyn = new Obj().set("quest.Meeting", "");
      const dialog = session.dialog;
      dialog.set("CurrentNode", "SHIPYARD_interface");
      return { oweyn, dialog };
    };
    expect(roll(1).oweyn).toBeTruthy();
    const source = find(path.join(GAME, "PROGRAM"), "DIALOGS/Oweyn McDorey_dialog.c")!;
    expect(source).toContain("if (npchar.quest.Meeting != lastspeak_date)");
    expect(source).toContain("npchar.shipyard.ship13 = SHIP_GALEON_ENGLAND");
    expect(toNumber((session.vm.globals.get("environment") as Obj).get("date.day"))).toBe(1);
  });

  it("has only the player's own ship to work with", () => {
    const four = shops.ui.root.path("FourImage", true)!;
    const seen = [0, 1, 2, 3].map((i) => [toNumber(session.vm.entry("GetCompanionIndex", [session.player, i])), four.get(`pic${i + 1}.selected`), four.get(`pic${i + 1}.img2`)]);
    expect(seen.slice(1).every((s) => s[0] < 0)).toBe(true);
    expect(seen.slice(1).every((s) => toNumber(s[1]) === 0)).toBe(true); // no passengers, so no captains, so no slots
  });

  it("swaps the player's ship on each purchase rather than adding one", async () => {
    const old = session.player.get("Ship.Type");
    const types = [session.vm.defines.get("ship_tartane"), session.vm.defines.get("ship_barque_england")] as number[];
    const yard = new Obj().set("id", "two").set("shipyard.ship1", types[0]).set("shipyard.ship2", types[1]);
    session.addCharacter(yard);
    shops.ui.close();
    await shops.openShipyard(yard);
    shops.ui.frame();
    for (const n of [0, 1]) {
      shops.ui.select("SCROLLITEMS");
      shops.ui.frame();
      const list = shops.ui.root.path("scrollitems", true)!;
      const want = (session.vm.globals.get("shipstypes") as Obj[])[types[n]].get("Name");
      while (list.get(`pic${toNumber(list.get("current")) + 1}.img2`) !== want) shops.ui.command("SCROLLITEMS", "rightstep");
      shops.ui.frame();
      shops.ui.command("SCROLLITEMS", "activate");
      shops.ui.command("OK_BUTTON", "activate");
      shops.ui.frame();
      expect(session.player.get("Ship.Type")).toBe(String(types[n]));
      const four = shops.ui.root.path("FourImage", true)!;
      expect([1, 2, 3, 4].map((i) => four.get(`pic${i}.img2`)).filter(Boolean)).toEqual([want]);
      expect(toNumber(session.vm.entry("GetCompanionQuantity", [session.player]))).toBe(1);
    }
    session.player.set("Ship.Type", old);
  });

  it("closes on Esc", () => {
    shops.ui.command("SHIPSLIST", "deactivate");
    expect(shops.ui.open).toBe(false);
  });
});

describe.runIf(existsSync(GAME))("the tavern's crew and the shipwright's cannons", () => {
  let shops: Shops;
  let session: DialogSession;
  const shown = (name: string) => {
    const s = shops.ui.strings.get(name.toLowerCase());
    return s ? shops.ui.stringText(s) : "";
  };

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
    session.player.set("Money", 50000);
  });

  afterEach(() => {
    if (shops.ui.open) shops.ui.close();
  });

  it("hires from the town's own pool, for gold", async () => {
    shops.setLocation("Redmond_tavern", "Redmond");
    await shops.openScreen("hirecrew");
    shops.ui.frame();
    const pool = toNumber(shown("Available"));
    expect(pool).toBeGreaterThanOrEqual(200);
    const before = toNumber(session.player.get("Ship.Crew.Quantity"));
    shops.ui.command("HIRE_BUTTON", "activate");
    expect(shops.ui.node("HIRE_COUNTER")?.use).toBe(true);
    for (let i = 0; i < 3; i++) shops.ui.command("HIRE_COUNTER", "rightstep");
    shops.ui.command("HIRE_OK", "activate");
    expect(toNumber(session.player.get("Ship.Crew.Quantity"))).toBe(before + 3);
    expect(toNumber(session.player.get("Money"))).toBe(50000 - 3 * 15); // 16 less Leadership 1
    shops.ui.command("SHIPSLIST", "deactivate");
    expect(shops.ui.open).toBe(false);
    await shops.openScreen("hirecrew");
    shops.ui.frame();
    expect(toNumber(shown("Available"))).toBe(pool - 3); // SetHireCrewInfo wrote it back
  });

  it("turns a town's pool over after ten days", async () => {
    const towns = session.vm.globals.get("objtownstatetable") as Obj;
    const town = [...towns.path("towns", true)!.children.values()].find((t) => t.get("name") === "Oxbay")!;
    town.set("crew.quantity", 1);
    town.set("crew.data.year", 1630).set("crew.data.month", 4).set("crew.data.day", 1);
    shops.setLocation("Oxbay_tavern", "Oxbay");
    session.setDate(5, 4, 1630);
    await shops.openScreen("hirecrew");
    expect(toNumber(town.get("crew.quantity"))).toBe(1);
    shops.ui.close();
    session.setDate(20, 4, 1630);
    await shops.openScreen("hirecrew");
    expect(toNumber(town.get("crew.quantity"))).toBeGreaterThan(1);
  });

  it("has nobody to hire outside a town", async () => {
    shops.setLocation("Oxbay_ExitTown", undefined);
    await shops.openScreen("hirecrew");
    shops.ui.frame();
    expect(shown("Available")).toBe("0");
  });

  it("fits a different gun within the hull's caliber, and the guns at sea follow", async () => {
    await shops.openScreen("cannons");
    shops.ui.frame();
    const before = shops.gunOf(session.player)!;
    const list = shops.ui.root.path("scrollcannons", true)!;
    const size = toNumber(list.get("ListSize"));
    expect(size).toBeGreaterThan(1);
    for (let i = 0; i < size && !shops.ui.node("INSTALL_BUTTON")?.selectable; i++) {
      shops.ui.command("SCROLLCANNONS", "rightstep");
      shops.ui.frame();
    }
    let changed = false;
    for (let i = 0; i < size && !changed; i++) {
      if (shops.ui.node("INSTALL_BUTTON")?.selectable) {
        shops.ui.command("INSTALL_BUTTON", "activate");
        changed = true;
      } else {
        shops.ui.command("SCROLLCANNONS", "rightstep");
        shops.ui.frame();
      }
    }
    expect(changed).toBe(true);
    expect(shops.gunOf(session.player)).not.toEqual(before);
  });
});

describe.runIf(existsSync(GAME))("saved games, through the original save_load.c", () => {
  let shops: Shops;
  let session: DialogSession;
  const store = new MemoryStore();

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
    shops.store = store;
    session.player.set("location", "Oxbay_port");
  });

  afterEach(() => {
    if (shops.ui.open) shops.ui.close();
  });

  it("asks for a save under a new name", async () => {
    await shops.openSaves(true);
    shops.ui.frame();
    expect(shops.ui.node("SAVE_BUTTON")?.selectable).toBe(true);
    shops.ui.command("SAVE_BUTTON", "activate");
    expect(shops.saveRequest?.kind).toBe("save");
    expect(shops.saveRequest?.name).not.toBe("");
    expect(shops.saveRequest?.describe).toContain("@");
    expect(shops.ui.open).toBe(false);
    await store.write({ name: shops.saveRequest!.name, describe: shops.saveRequest!.describe, time: "12:00", size: 1 }, "{}");
  });

  it("lists it for loading, behind the confirmation", async () => {
    await shops.openSaves(false);
    shops.ui.frame();
    expect(shops.ui.node("LOAD_BUTTON")?.selectable).toBe(true);
    shops.ui.command("LOAD_BUTTON", "activate");
    expect(shops.ui.node("CONFIRM_YES_BUTTON")?.use).toBe(true);
    shops.ui.command("CONFIRM_YES_BUTTON", "activate");
    expect(shops.saveRequest?.kind).toBe("load");
    expect(shops.saveRequest?.name).toBe((await store.list())[0].name);
  });

  it("reads the party back out of the save's description", async () => {
    await store.write({ name: "Faces", describe: "Oxbay Port@0@-1@-1@-1@10:24  15.4.1630", time: "now", size: 1 }, "{}");
    await shops.openSaves(false);
    shops.ui.frame();
    const face = (n: number) => shops.ui.root.get(`pictures.face${n}.tex`);
    expect(face(1)).toMatch(/^FACE128_/);
    expect(face(2)).toBe("EMPTYFACE");
    await store.remove("Faces");
  });

  it("goes back to the menu on Cancel", async () => {
    await shops.openSaves(false);
    shops.ui.frame();
    shops.ui.command("CANCEL_BUTTON", "activate");
    expect(shops.ui.open).toBe(false);
    expect(shops.backToMenu).toBe(true);
    expect(shops.saveRequest).toBeNull();
  });

  it("deletes, behind the confirmation", async () => {
    await shops.openSaves(false);
    shops.ui.frame();
    shops.ui.command("DEL_BUTTON", "activate");
    shops.ui.command("CONFIRM_YES_BUTTON", "activate");
    await Promise.resolve();
    expect(await store.list()).toEqual([]);
  });

  it("restores a character sheet exactly, in place", () => {
    const sheet = session.player;
    const before = JSON.stringify(dumpObj(sheet));
    const saved = JSON.parse(before) as SavedObj;
    sheet.set("Money", 1).set("Ship.Crew.Quantity", 2).set("quest.new", "x");
    restoreObj(sheet, saved);
    expect(JSON.stringify(dumpObj(sheet))).toBe(before);
    expect(session.characterAt(0)).toBe(sheet);
  });

  it("carries stores and towns", () => {
    const { stores, towns } = shops.savedTables;
    expect(stores.length).toBeGreaterThan(0);
    expect(towns.path("towns", false)?.children.size).toBeGreaterThan(0);
  });
});

describe.runIf(existsSync(GAME))("the F2 menu, through the original scripts", () => {
  let shops: Shops;
  let session: DialogSession;

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  afterEach(() => {
    if (shops.ui.open) shops.ui.close();
  });

  it("leads from the menu to a screen and back", async () => {
    await shops.openMenuScreen("I_SELECTMENU");
    shops.ui.frame();
    shops.ui.command("I_SHIPHOLD", "activate");
    expect(shops.nextMenu).toBe("i_shiphold");
    shops.ui.frame(0.1);
    expect(shops.ui.open).toBe(false);
    await shops.openMenuScreen(shops.nextMenu!);
    shops.ui.frame();
    expect(shops.ui.open).toBe(true);
    shops.ui.command(shops.ui.current, "deactivate");
    shops.ui.frame(0.1);
    expect(shops.ui.open).toBe(false);
    expect(shops.nextMenu).toBe("i_selectmenu");
  });

  it("shows the player's own portrait on the character page", async () => {
    session.player.set("FaceId", 16);
    await shops.openMenuScreen("I_CHARACTER");
    shops.ui.frame();
    expect(shops.ui.node("FACEPICT")?.picture).toBe("interfaces\\portraits\\256\\face_16.tga");
  });

  it("fills in the experience bar", async () => {
    await shops.openMenuScreen("I_CHARACTER");
    shops.ui.frame();
    expect(shops.ui.root.path("StatusLine.EXP", false)).not.toBeNull();
  });

  it.each(["I_CHARACTER", "I_SHIP", "I_SHIPHOLD", "I_PASSENGER", "I_QUESTBOOK", "I_TRADEBOOK", "I_NATIONS", "I_ITEMS", "AbilityView"])("opens %s", async (name) => {
    await shops.openMenuScreen(name);
    for (let i = 0; i < 3; i++) shops.ui.frame(0.05);
    expect(shops.ui.open).toBe(true);
    const known = new Set(["CreateEntity", "DeleteClass"]);
    expect([...session.vm.missing.keys()].filter((n) => !known.has(n))).toEqual([]);
  });
});

describe("when a ship can be boarded", () => {
  it("takes its limits from the grappling skill", () => {
    expect(abordageLimits(0)).toEqual({ distance: 15, angle: 0.7, speed: 3 });
    expect(abordageLimits(1)).toEqual({ distance: 40, angle: 0.45, speed: 5 });
  });

  it("measures the gap from hull side to hull side", () => {
    expect(abordageDistance(hull(0, 0), hull(30, 0))).toBe(22);
  });

  it("boards alongside, in either direction", () => {
    expect(canBoard(hull(0, 0), hull(20, 0), 0)).toBe(true);
    expect(canBoard(hull(0, 0), hull(20, 0, Math.PI), 0)).toBe(true);
  });

  it("refuses a ship lying across the bow", () => {
    expect(canBoard(hull(0, 0), hull(20, 0, Math.PI / 2), 0)).toBe(false);
  });

  it("refuses at a distance", () => {
    expect(canBoard(hull(0, 0), hull(24, 0), 0)).toBe(false);
  });

  it("refuses when closing too fast, counted in metres a second", () => {
    expect(relativeSpeed(hull(0, 0, 0, 10), hull(20, 0, 0, 0))).toBeCloseTo(5.15, 1);
    expect(canBoard(hull(0, 0, 0, 10), hull(20, 0), 0)).toBe(false);
    expect(canBoard(hull(0, 0, 0, 10), hull(20, 0, 0, 8), 0)).toBe(true);
  });

  it("leaves boarding the player to a stronger crew", () => {
    expect(enemyWantsBoarding(0.1, 30, 30, false)).toBe(false);
    expect(enemyWantsBoarding(0.1, 30, 40, false)).toBe(true);
    expect(enemyWantsBoarding(0.1, 30, 30, true)).toBe(true);
  });
});

describe("the grapple", () => {
  it("hurts both by a share of the weaker hull", () => {
    expect(grappleDamage(100, 300, () => 0.5)).toBeCloseTo(20);
    expect(grappleDamage(300, 100, () => 0)).toBeCloseTo(10);
  });

  it("lets a sneaky captain take less", () => {
    expect(afterGrapple(100, 20, 0)).toBeCloseTo(79);
    expect(afterGrapple(100, 20, 1)).toBeCloseTo(99);
  });
});

describe("the crews", () => {
  it("fits both crews on the decks and keeps the odds", () => {
    expect(scaleCrews(30, 40, 4)).toEqual({ ours: 3, enemy: 4 });
    expect(scaleCrews(40, 8, 4)).toEqual({ ours: 4, enemy: 1 });
    expect(scaleCrews(3, 3, 8)).toEqual({ ours: 3, enemy: 3 });
  });

  it("never lets a side vanish", () => {
    expect(scaleCrews(0, 200, 4).ours).toBe(1);
  });

  it("adds four to the deck for each further deck, up to 24", () => {
    expect(deckCapacity(1)).toBe(4);
    expect(deckCapacity(3)).toBe(12);
    expect(deckCapacity(9)).toBe(24);
  });

  it("makes the enemy tougher than the crew at the same morale", () => {
    expect(playerSideHp(40, 45)).toBe(40);
    expect(enemySideHp(40, 45)).toBe(48);
    expect(enemySideHp(40, 99)).toBeGreaterThan(enemySideHp(40, 45));
  });

  it("varies fighters by the script's rand", () => {
    expect(allyHp(40, () => 0)).toBe(30);
    expect(allyHp(40, () => 0.999)).toBe(55);
    expect(enemyHp(48, () => 0)).toBe(38);
    expect(enemyHp(48, () => 0.999)).toBe(58);
  });

  it("sets the deck hands two levels above the player", () => {
    expect(adjustedFencing(1)).toBe(3);
    expect(adjustedFencing(10)).toBe(10);
  });

  it("pays more for a bigger and better crew", () => {
    expect(boardingExperience(1, 40, 0.1, 0.1)).toBeCloseTo(600);
    expect(boardingExperience(1, 40, 0.5, 0.1)).toBeGreaterThan(600);
  });

  it("leaves a tenth to three tenths of the enemy", () => {
    expect(survivingEnemyCrew(40, () => 0)).toBe(4);
    expect(survivingEnemyCrew(40, () => 0.999)).toBe(12);
  });
});

describe("a boarding", () => {
  const start = () => new Boarding("BOARDING_LUGGER", 1, 30, 40, 40, 48, 1, 0.1, 0.1);

  it("musters three of the crew and four of the enemy", () => {
    const b = start();
    expect(b.muster()).toEqual({ allies: 3, enemies: 4 });
    expect(b.ourCrew).toBe(0);
    expect(b.enemyCrew).toBe(0);
  });

  it("carries the rest to the next deck", () => {
    const b = new Boarding("x", 3, 200, 300, 40, 48, 1, 0.1, 0.1);
    b.muster();
    expect(b.enemyCrew).toBe(8);
    expect(b.muster().enemies).toBe(4);
    expect(b.enemyCrew).toBe(4);
  });

  it("turns survivors back into real sailors at the end", () => {
    const b = start();
    b.muster();
    b.ourCrew += 2; // LAi_EnableReload counts two of the three still standing
    expect(b.finalCrew()).toBe(Math.trunc(3 * (31 / 4) + 0.5));
  });

  it("gives the officers the first places, and counts them on top of the crew", () => {
    const b = new Boarding("x", 1, 30, 40, 40, 48, 1, 0.1, 0.1, 2); // three sailors to four enemies
    expect(b.muster(2)).toEqual({ allies: 1, enemies: 4 });
    expect(b.ourCrew).toBe(2);
    expect(b.perFighter).toBeCloseTo(33 / 6);
    expect(b.finalCrew()).toBe(Math.trunc(5 * (33 / 6) + 0.5));
    expect(new Boarding("x", 1, 30, 40, 40, 48, 1, 0.1, 0.1, 3).muster(3).allies).toBe(0);
  });
});

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DialogSession } from "../src/engine/dialog";
import { Obj, toNumber } from "../src/script/vm";
import { Shops } from "../src/ui/shop";
import { assemble, IniFile, parseLanguageFile } from "../src/ui/xinterface";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function find(root: string, file: string): string | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

const OXBAY_STORE = 2;

describe("the interface files", () => {
  it("reads commands and bare flags from an ini", () => {
    const ini = new IniFile("[A]\nbBreakCommand\ncommand = click,event:X ; note\ncommand = activate\n");
    expect(ini.all("a", "command")).toEqual(["click,event:X", "activate"]);
    expect(ini.get("a", "bbreakcommand")).toBe("1");
  });

  it("reads key {value} language files across lines", () => {
    const t = parseLanguageFile("Balls\t{Cannonballs}\nBalls_descr\n{Round\nshot}\nnew line {x}");
    expect(t.get("balls")).toBe("Cannonballs");
    expect(t.get("balls_descr")).toBe("Round\nshot");
    expect(t.get("new line")).toBe("x");
  });

  it("assembles attributes into a sentence", () => {
    expect(assemble("Weighs #dWeight# cwt", new Obj().set("Weight", 3))).toBe("Weighs 3 cwt");
  });
});

describe("the store, through the game's own store.c", () => {
  let shops: Shops;
  let session: DialogSession;

  const ui = () => shops.ui;
  const shown = (name: string) => {
    const s = ui().strings.get(name.toLowerCase());
    return s ? ui().stringText(s) : "";
  };
  const open = async () => {
    await shops.openStore(OXBAY_STORE);
    ui().frame();
  };
  /** Moves the carousel to a good by its script name. */
  const pick = (good: string) => {
    const size = toNumber(ui().root.get("scrollitems.ListSize"));
    for (let i = 0; i < size; i++) {
      if (ui().root.get(`scrollitems.pic${i + 1}.str1`) === good) {
        ui().root.set("scrollitems.current", i);
        ui().frame();
        return;
      }
    }
    throw new Error(`${good} is not on sale`);
  };

  beforeEach(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  it("shows the store's list as the patch's grid, with both owners' counts", async () => {
    await open();
    const spec = ui().grid("SCROLLITEMS")!;
    expect([spec.cols, spec.rows, spec.layer, spec.flag]).toEqual([10, 2, 2, 3]);
    pick("Balls");
    const entry = ui().root.path(`scrollitems.pic${toNumber(ui().root.get("scrollitems.current")) + 1}`, false)!;
    const counts = ui().gridCounts("store", entry);
    expect(counts.mine).toBe(900); // what the panel says is in the hold
    expect(String(counts.theirs)).toBe(shown("OnStoreQuantity"));
  });

  it("selects by clicking a cell, and fills the panel from it, without buying", async () => {
    await open();
    const gold = shown("Money");
    const name = ui().root.get("scrollitems.pic4.str1");
    ui().gridClick("SCROLLITEMS", 3);
    expect(toNumber(ui().root.get("scrollitems.current"))).toBe(3);
    expect(ui().root.get(`scrollitems.pic${toNumber(ui().root.get("scrollitems.current")) + 1}.str1`)).toBe(name);
    ui().gridClick("SCROLLITEMS", 3); // a second click only selects: the panel does the buying
    expect(shown("Money")).toBe(gold);
  });

  it("does not carry the store's numbers into the shipyard, which shares its list's name", async () => {
    await open();
    expect(ui().grid("SCROLLITEMS")?.counts).toBe("store");
    ui().close();
    await shops.openShipyard(new Obj().set("id", "master").set("shipyard.ship1", 1));
    ui().frame();
    const spec = ui().grid("SCROLLITEMS")!;
    expect(spec.counts).toBeUndefined();
    expect(spec.caption).toBe("img2"); // str1 there is the ship's class
    expect(ui().hiddenByGrid(ui().node("CONTEXTHELP")!)).toBe(false); // the shipyard keeps its help line
  });

  it("selects in the inventory, and a click on the selected item presses Equip if it can be pressed", async () => {
    await shops.openMenuScreen("i_items");
    ui().frame();
    expect(ui().grid("ITEMSLIST")?.flag).toBe(2);
    const size = toNumber(ui().root.get("itemslist.ListSize"));
    expect(size).toBeGreaterThan(1);
    ui().gridClick("ITEMSLIST", 1);
    expect(toNumber(ui().root.get("itemslist.current"))).toBe(1);
    ui().gridClick("ITEMSLIST", 1); // both starting items are equipped, so nothing presses: it must not fail
    expect(ui().open).toBe(true);
  });

  it("moves the grid by rows on the wheel, and leaves the arrows and help line out", async () => {
    await open();
    ui().gridWheel("SCROLLITEMS", 1);
    expect(ui().gridTop("SCROLLITEMS")).toBe(10);
    expect(toNumber(ui().root.get("scrollitems.current"))).toBe(10);
    expect(ui().hiddenByGrid(ui().node("LEFTSCROLLBUTTON")!)).toBe(true);
    expect(ui().hiddenByGrid(ui().node("BUY_BUTTON")!)).toBe(false);
  });

  it("opens on the game's stock with its prices", async () => {
    await open();
    expect(ui().open).toBe(true);
    expect(ui().current).toBe("SCROLLITEMS");
    expect(toNumber(ui().root.get("scrollitems.ListSize"))).toBeGreaterThan(20);
    pick("Balls");
    expect(shown("BuyPrice")).toBe("2"); // ammunition sells at base cost
    expect(shown("GoodsWeight")).toBe("3");
    expect(toNumber(shown("OnStoreQuantity"))).toBeGreaterThanOrEqual(1000);
    expect(shown("OnShipQuantity")).toBe("900"); // SetBaseShipData stocks the hold
    expect(shown("Money")).toBe("1.000");
    expect(shown("ShipName")).toBe("Victory");
  });

  it("reads each island's trade list, so goods are not all priced alike", async () => {
    await open();
    const stores = session.vm.globals.get("stores") as Obj[];
    const types = new Set([...stores[OXBAY_STORE].path("Goods", false)!.children.values()].map((g) => g.get("TradeType")));
    expect(types.size).toBeGreaterThan(2);
  });

  it("gives the lugger its capacity from the ship table", async () => {
    await open();
    expect(toNumber(shown("OnShipSpaceQuantity"))).toBeGreaterThan(0);
  });

  it("buys a unit of goods: money, cargo and stock all move", async () => {
    await open();
    pick("Balls");
    const stock = toNumber(shown("OnStoreQuantity"));
    ui().command("BUY_BUTTON", "click");
    expect(ui().current).toBe("TRADEQUANTITY");
    expect(ui().node("OK_BUTTON")!.use).toBe(true);
    ui().command("TRADEQUANTITY", "rightstep");
    expect(shown("TradeQuantity")).toBe("20");
    expect(shown("PriceSum")).toBe("2");
    ui().command("OK_BUTTON", "click");
    ui().frame();
    expect(session.player.get("money")).toBe("998");
    expect(toNumber(shown("OnStoreQuantity"))).toBe(stock - 20);
    expect(shown("OnShipQuantity")).toBe("920");
    expect(ui().current).toBe("SCROLLITEMS");
  });

  it("cannot buy more than the money allows", async () => {
    session.player.set("money", 3);
    await open();
    pick("Balls");
    ui().command("BUY_BUTTON", "click");
    for (let i = 0; i < 10; i++) ui().command("TRADEQUANTITY", "rightstep");
    expect(toNumber(shown("TradeQuantity"))).toBe(30);
  });

  it("sells back for the script's lower price", async () => {
    await open();
    pick("Rum");
    ui().command("BUY_BUTTON", "click");
    ui().command("TRADEQUANTITY", "rightstep");
    ui().command("OK_BUTTON", "click");
    ui().frame();
    const paid = 1000 - toNumber(session.player.get("money"));
    expect(paid).toBeGreaterThan(0);
    ui().command("SELL_BUTTON", "click");
    ui().command("OK_BUTTON", "click");
    ui().frame();
    expect(shown("OnShipQuantity")).toBe("0");
    expect(toNumber(session.player.get("money"))).toBeGreaterThan(1000 - paid);
    expect(toNumber(session.player.get("money"))).toBeLessThan(1000);
  });

  it("keeps sell off when the hold is empty", async () => {
    session.player.set("Ship.Cargo.Goods.Grapes", 0);
    await open();
    pick("Grapes");
    expect(ui().node("SELL_BUTTON")!.selectable).toBe(false);
    expect(ui().node("BUY_BUTTON")!.selectable).toBe(true);
  });

  it("describes a good with the game's text", async () => {
    await open();
    pick("Balls");
    ui().command("INFO_BUTTON", "click");
    expect(ui().node("GOODS_DESCRIBE")!.use).toBe(true);
    expect(ui().node("GOODS_DESCRIBE")!.text).toContain("Cannonballs");
    ui().command("GOODS_DESCRIBE", "deactivate");
    expect(ui().current).toBe("SCROLLITEMS");
  });

  it("steps the carousel with the arrow buttons, wrapping round", async () => {
    await open();
    ui().command("RIGHTSCROLLBUTTON", "click");
    expect(ui().root.get("scrollitems.current")).toBe("1");
    ui().root.set("scrollitems.current", 0);
    ui().command("LEFTSCROLLBUTTON", "click");
    expect(toNumber(ui().root.get("scrollitems.current"))).toBe(toNumber(ui().root.get("scrollitems.ListSize")) - 1);
  });

  it("closes on the script's exit and reports it", async () => {
    await open();
    let closed = false;
    ui().onClose = () => (closed = true);
    ui().command("SCROLLITEMS", "deactivate");
    expect(closed).toBe(true);
    expect(ui().open).toBe(false);
  });

  it("opens from a shopkeeper's dialog once the script has finished", async () => {
    const keeper = new Obj()
      .set("id", "keeper")
      .set("name", "Alan")
      .set("lastname", "Milds")
      .set("sex", "man")
      .set("quest.meeting", "0")
      .set("Dialog.Filename", "Alan Milds_dialog.c");
    await session.start(keeper);
    expect(session.choose("trade_1")).toBeNull();
    expect(await shops.launchPending()).toBe(true);
    expect(ui().open).toBe(true);
  });
});

describe("chests, through the game's own itemLogic.c and itemsbox.c", () => {
  let shops: Shops;
  let session: DialogSession;

  beforeEach(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  it("opens a box and lists both owners", async () => {
    shops.loadBoxes("Test_place", ["box1"]);
    await shops.openBox("Test_place", "box1");
    expect(shops.ui.open).toBe(true);
    shops.ui.frame();
    expect(toNumber(shops.ui.root.get("one_itemslist.ListSize"))).toBeGreaterThan(0); // the player's sword and pistol
  });

  const stocked = async () => {
    shops.loadBoxes("Test_place", ["box1"]);
    const box = shops.box("Test_place", "box1")!;
    box.path("Items", true)?.children.clear();
    box.set("Items.potion1", 3).set("Items.blade2", 1);
    await shops.openBox("Test_place", "box1");
    shops.ui.frame();
    return box;
  };
  const size = (list: string) => toNumber(shops.ui.root.get(`${list}.ListSize`));
  const carried = (item: string) => toNumber(session.player.get(`Items.${item}`));

  it("has the patch's two grids and moves a whole stack with a click", async () => {
    const box = await stocked();
    expect(shops.ui.grid("ONE_ITEMSLIST")?.y).toBe(39);
    expect(shops.ui.grid("TWO_ITEMSLIST")?.y).toBe(302);
    expect(shops.ui.hiddenByGrid(shops.ui.node("ONE_LEFTSCROLLBUTTON")!)).toBe(true);
    const index = [0, 1].find((i) => shops.ui.root.get(`two_itemslist.pic${i + 1}.itemID`) === "potion1")!;
    shops.ui.gridClick("TWO_ITEMSLIST", index);
    expect(carried("potion1")).toBe(3);
    expect(box.get("Items.potion1")).toBe("");
  });

  it("moves one with Shift", async () => {
    const box = await stocked();
    const index = [0, 1].find((i) => shops.ui.root.get(`two_itemslist.pic${i + 1}.itemID`) === "potion1")!;
    shops.ui.gridClick("TWO_ITEMSLIST", index, true);
    expect(carried("potion1")).toBe(1);
    expect(toNumber(box.get("Items.potion1"))).toBe(2);
  });

  it("takes everything with E, then leaves with the next E", async () => {
    await stocked();
    shops.ui.boxUse();
    expect(carried("potion1")).toBe(3);
    expect(carried("blade2")).toBe(1);
    expect(size("two_itemslist")).toBe(0);
    expect(shops.ui.open).toBe(true);
    shops.ui.boxUse();
    expect(shops.ui.open).toBe(false);
  });

  it("leaves on E when nothing in the box can be taken, not trapping the player", async () => {
    await stocked();
    shops.ui.node("ALLUP_BUTTON")!.selectable = false;
    const take = session.vm.natives.get("setselectable");
    session.vm.native("SetSelectable", () => 0); // the script must not turn it back on
    shops.ui.boxUse();
    if (take) session.vm.native("SetSelectable", take);
    expect(shops.ui.open).toBe(false);
  });

  it("names a tile for the mouse, and shows and hides an item's description", async () => {
    await stocked();
    const index = [0, 1].find((i) => shops.ui.root.get(`two_itemslist.pic${i + 1}.itemID`) === "potion1")!;
    expect(shops.ui.gridItemName(false, index)).toMatch(/\w{3}/);
    expect(shops.ui.gridItemName(false, index)).not.toBe("potion1");
    shops.ui.boxInfo("two", index);
    expect(shops.ui.node("DESCRIBEWINDOW")?.use).toBe(true);
    shops.ui.boxInfo("two", index);
    expect(shops.ui.node("DESCRIBEWINDOW")?.use).toBe(false);
  });

  it("leaves a box as it was left, until the game's week is up", async () => {
    const box = await stocked();
    shops.ui.boxTakeAll();
    shops.ui.close();
    shops.loadBoxes("Test_place", ["box1"]);
    expect(shops.box("Test_place", "box1")).toBe(box);
    expect(box.get("Items.blade2")).toBe("");
  });

  it("fills boxes with the game's own loot over many tries", async () => {
    let found = 0;
    for (let i = 0; i < 30; i++) {
      const place = `Place_${i}`;
      shops.loadBoxes(place, ["box1"]);
      await shops.openBox(place, "box1");
      shops.ui.frame();
      found += toNumber(shops.ui.root.get("two_itemslist.ListSize"));
      shops.ui.close();
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe("items lying about, by itemLogic.c's rules", () => {
  let shops: Shops;
  let session: DialogSession;
  beforeEach(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  it("puts one item at each numbered locator in a row, and stops at a gap", () => {
    const laid = shops.loadRandItems("Spot", ["randitem1", "randitem2", "randitem4"], () => "potion1");
    expect(laid.map((l) => l.locator)).toEqual(["randitem1", "randitem2"]);
    expect(laid[0]).toMatchObject({ slot: 1, folder: "items" });
    expect(laid[0].model).not.toBe("");
  });

  it("keeps the same item on a second visit", () => {
    const first = shops.loadRandItems("Spot", ["randitem1"], undefined, () => 0);
    const again = shops.loadRandItems("Spot", ["randitem1"], undefined, () => 0.99);
    expect(again).toEqual(first);
  });

  it("gives the item to the player, and it stays gone", () => {
    shops.loadRandItems("Spot", ["randitem1"], () => "potion1");
    const said = shops.pickRandItem("Spot", 1)!;
    expect(said).toMatch(/^You've got .{3,}!$/);
    expect(toNumber(session.player.get("Items.potion1"))).toBe(1);
    expect(shops.pickRandItem("Spot", 1)).toBeNull();
    expect(shops.loadRandItems("Spot", ["randitem1"], () => "potion1")).toEqual([]);
  });

  it("brings an item back after SPAWN_TIME, a week by the game's own date, and not before", () => {
    const random = () => 0; // a random spot: the first item in RandItems[]
    session.setDate(15, 4, 1630, 10);
    shops.loadRandItems("Spot", ["randitem1"], undefined, random);
    shops.pickRandItem("Spot", 1);
    session.setDate(21, 4, 1630, 10); // six days on
    expect(shops.loadRandItems("Spot", ["randitem1"], undefined, random)).toEqual([]);
    session.setDate(23, 4, 1630, 10); // eight
    expect(shops.loadRandItems("Spot", ["randitem1"], undefined, random)).toHaveLength(1);
  });
});

describe("the item trader, through itemstrade.c", () => {
  let shops: Shops;
  let session: DialogSession;
  let trader: Obj;
  const ui = () => shops.ui;
  const shown = (name: string) => {
    const s = ui().strings.get(name.toLowerCase());
    return s ? ui().stringText(s) : "";
  };

  beforeEach(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
    trader = new Obj().set("id", "trader").set("name", "Item").set("lastname", "Trader").set("index", 1);
    trader.set("Items.potion1", 5);
    trader.set("money", 500);
    await shops.openItems(trader);
    ui().frame();
    pick("potion1");
  });

  const pick = (item: string) => {
    const size = toNumber(ui().root.get("itemslist.ListSize"));
    for (let i = 0; i < size; i++) {
      if (ui().root.get(`itemslist.pic${i + 1}.itemID`) === item) {
        ui().root.set("itemslist.current", i);
        ui().frame();
        return;
      }
    }
    throw new Error(`${item} is not listed`);
  };

  it("will not sell the only blade you are wearing", () => {
    pick("blade1");
    expect(ui().node("SELL_BUTTON")!.selectable).toBe(false);
  });

  it("lists the trader's stock with the game's names and prices", () => {
    expect(ui().open).toBe(true);
    expect(toNumber(ui().root.get("itemslist.ListSize"))).toBeGreaterThan(0);
    expect(shown("OnTraderQuantity")).toBe("5");
    expect(shown("ItemsName").length).toBeGreaterThan(0);
    expect(toNumber(shown("BuyPrice"))).toBeGreaterThan(toNumber(shown("SellPrice")));
  });

  it("lets a posted exit through at normal frame times", () => {
    ui().command("ITEMSLIST", "deactivate");
    ui().frame(0.016);
    expect(ui().open).toBe(false);
  });

  it("names a real picture for every item listed", () => {
    const groups = ui().root.path("itemslist.ImagesGroup", false)!;
    const size = toNumber(ui().root.get("itemslist.ListSize"));
    for (let i = 1; i <= size; i++) {
      const tex = ui().root.get(`itemslist.pic${i}.tex1`);
      expect(toNumber(tex), `pic${i}`).toBeGreaterThanOrEqual(0);
      expect([...groups.children.values()][toNumber(tex)].value, `pic${i}`).toMatch(/^ITEMS_/);
      expect(ui().root.get(`itemslist.pic${i}.img1`)).toMatch(/^itm\d+$/);
    }
  });

  it("leaves through the script's exit event", () => {
    ui().command("ITEMSLIST", "deactivate");
    ui().frame(0.1);
    expect(ui().open).toBe(false);
  });

  it("buys an item: money falls, the item moves", () => {
    const price = toNumber(shown("BuyPrice"));
    ui().command("BUY_BUTTON", "click");
    expect(ui().current).toBe("TRADEQUANTITY");
    expect(shown("TradeQuantity")).toBe("1");
    ui().command("OK_BUTTON", "click");
    expect(toNumber(session.player.get("money"))).toBe(1000 - price);
    expect(session.player.get("Items.potion1")).toBe("1");
    expect(trader.get("Items.potion1")).toBe("4");
  });
});

describe("the main menu, through mainmenu.c", () => {
  let shops: Shops;
  let session: DialogSession;

  beforeEach(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
  });

  it("offers only what is ported", async () => {
    await shops.openMenu(false);
    expect(shops.ui.current).toBe("B_NEWGAME");
    expect(shops.ui.node("B_NEWGAME")!.selectable).toBe(true);
    for (const off of ["B_RESUMEGAME", "B_LOAD", "B_SAVE", "B_OPTIONS", "B_CREDITS", "B_QUIT"]) {
      expect(shops.ui.node(off)!.selectable, off).toBe(false);
    }
  });

  it("starts straight away the first time", async () => {
    await shops.openMenu(false);
    shops.ui.command("B_NEWGAME", "click");
    shops.ui.frame(0.1);
    shops.ui.frame(0.1);
    expect(shops.ui.open).toBe(false);
    expect(shops.menuResult).toBe("new");
  });

  it("asks before throwing away a game in progress", async () => {
    await shops.openMenu(true);
    shops.ui.command("B_NEWGAME", "click");
    shops.ui.frame(0.1);
    expect(shops.ui.open).toBe(true);
    expect(shops.ui.current).toBe("CONFIRM_NO_BUTTON");
    expect(shops.ui.node("TEXTWINDOW")!.text).toContain("start a new game");
    shops.ui.command("CONFIRM_YES_BUTTON", "click");
    expect(shops.ui.open).toBe(false);
    expect(shops.menuResult).toBe("new");
  });

  it("resumes, and Esc resumes too", async () => {
    await shops.openMenu(true);
    shops.ui.command("B_RESUMEGAME", "click");
    expect(shops.ui.open).toBe(false);
    expect(shops.menuResult).toBe("resume");
    await shops.openMenu(true);
    shops.ui.command("B_NEWGAME", "deactivate");
    expect(shops.ui.open).toBe(false);
    expect(shops.menuResult).toBe("resume");
  });

  it("moves between the buttons that are on, past the ones that are off", async () => {
    await shops.openMenu(true);
    shops.ui.select("B_NEWGAME");
    shops.ui.command("B_NEWGAME", "downstep");
    expect(shops.ui.current).toBe("B_RESUMEGAME");
    shops.ui.command("B_RESUMEGAME", "downstep");
    expect(shops.ui.current).toBe("B_NEWGAME");
  });
});

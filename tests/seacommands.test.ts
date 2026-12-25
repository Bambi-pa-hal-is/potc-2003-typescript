import { describe, expect, it } from "vitest";
import { CommandMenu, iconCell, rowIcons, SHEETS, type SeaMenuState } from "../src/engine/seacommands";

const state = (over: Partial<SeaMenuState> = {}): SeaMenuState => ({
  ship: { texture: "battle_interface\\ships_16.tga", rect: [0, 0, 0.125, 0.25] },
  moor: false,
  board: false,
  landTroops: false,
  map: true,
  charge: true,
  shot: [100, 20, 0, 5],
  targets: [],
  abilities: [],
  boardTargets: [],
  branders: [],
  companions: [],
  attackTargets: [],
  defendTargets: [],
  items: [],
  notes: { sea_Map: "Map", sea_Speed: "Sails", sea_Charge: "Reload", sea_Cancel: "Cancel", sea_Ability: "UseAbility" },
  ...over,
});

const notes = (s: SeaMenuState, stage: Parameters<typeof rowIcons>[0]) => rowIcons(stage, s).map((i) => i.note);

describe("the sea's command menu, as BattleInterface.c lists it", () => {
  it("takes a picture from the left half, and its lit twin from the right", () => {
    expect(iconCell(SHEETS.command, 5, false)).toEqual([0.125, 0.25, 0.125, 0.25]);
    expect(iconCell(SHEETS.command, 5, true)).toEqual([0.625, 0.25, 0.125, 0.25]);
    expect(iconCell(SHEETS.charge, 3, false)).toEqual([0, 0.75, 0.5, 0.25]);
  });

  it("offers what BI_SetPossibleCommands allows, in its order, with Cancel last", () => {
    expect(notes(state(), "commands")).toEqual(["Map", "Reload", "Sails", "UseAbility", "Cancel"]);
    const busy = notes(state({ map: false, moor: true, board: true, targets: [{ key: 0, texture: "t", rect: [0, 0, 0.1, 0.1], note: "Hawk" }] }), "commands");
    expect(busy).toEqual(["sea_Moor", "sea_SailTo", "sea_Board", "Reload", "Sails", "UseAbility", "Cancel"]);
  });

  it("shows the shot aboard on each charge", () => {
    expect(rowIcons("charge", state()).map((i) => i.count)).toEqual([100, 20, 0, 5, undefined]);
  });

  it("walks from the ship to a command to its choice, and closes on the order", () => {
    const menu = new CommandMenu();
    const s = state();
    menu.activate("ship", (stage) => rowIcons(stage, s));
    expect(menu.stage).toBe("ship");
    expect(menu.confirm((stage) => rowIcons(stage, s))).toBeNull();
    expect(menu.stage).toBe("commands");
    menu.right(); // Reload
    menu.right(); // Sails
    expect(menu.confirm((stage) => rowIcons(stage, s))).toBeNull();
    expect(menu.stage).toBe("speed");
    expect(menu.confirm((stage) => rowIcons(stage, s))).toEqual({ kind: "sail", state: 0 });
    expect(menu.open).toBe(false);
  });

  it("stops at the ends of a row, and Cancel closes it", () => {
    const menu = new CommandMenu();
    const s = state();
    menu.activate("ship", (stage) => rowIcons(stage, s));
    menu.confirm((stage) => rowIcons(stage, s));
    menu.left();
    expect(menu.index).toBe(0);
    for (let i = 0; i < 20; i++) menu.right();
    expect(menu.index).toBe(menu.icons.length - 1);
    expect(menu.confirm((stage) => rowIcons(stage, s))).toBeNull();
    expect(menu.open).toBe(false);
  });

  it("lists only the abilities the player can use now", () => {
    expect(rowIcons("ability", state({ abilities: ["Turn180"] })).length).toBe(2);
    expect(rowIcons("ability", state()).length).toBe(1);
  });

  it("offers an item a quest lets the player use, after the abilities", () => {
    const row = rowIcons("ability", state({ abilities: ["Turn180"], items: [{ id: "artefact", pic: 0, quest: "onuseartefact" }] }));
    expect(row.map((i) => i.note)).toEqual(["Turn180", "artefact", "Cancel"]);
    expect(row[1].next).toEqual({ kind: "item", quest: "onuseartefact" });
    expect(row[1].normal).toEqual([0, 0, 0.5, 1]);
  });
});

import { landRow, type LandMenuState } from "../src/engine/landcommands";

describe("the land command menu, as LandInterface.c lists it", () => {
  const land = (over: Partial<LandMenuState> = {}): LandMenuState => ({ enabled: [], places: [], potions: [], notes: { land_FastReload: "FastTravel", land_ItemsUse: "UseItem", land_DialogStart: "Talk", sea_Cancel: "Cancel" }, ...over });

  it("lists what the player can do here, in BLI_SetObjectData's order", () => {
    expect(landRow("commands", land({ enabled: ["DialogStart", "FastReload", "ItemsUse"] })).map((i) => i.note)).toEqual(["FastTravel", "UseItem", "Talk", "Cancel"]);
    expect(landRow("commands", land()).length).toBe(1);
  });

  it("leads from fast travel to its places, and from a place to the journey", () => {
    const s = land({ enabled: ["FastReload"], places: [{ tex: 1, pic: 2, note: "Tavern", value: "Oxbay_tavern" }] });
    const menu = new CommandMenu();
    const rows = (stage: string) => landRow(stage as never, s);
    menu.activate("commands", rows);
    expect(menu.confirm(rows)).toBeNull();
    expect(menu.icons.map((i) => i.note)).toEqual(["Tavern", "Cancel"]);
    expect(menu.icons[0].texture).toMatch(/LandTarget4/);
    expect(menu.confirm(rows)).toEqual({ kind: "travel", location: "Oxbay_tavern" });
  });
});

describe("orders with a target", () => {
  const foe = { key: 2, texture: "t", rect: [0, 0, 0.1, 0.1] as [number, number, number, number], note: "Foe" };
  const mate = { ...foe, key: 1, note: "Mate" };

  it("asks whom to board at once", () => {
    const s = state({ abilities: ["InstantBoarding"], boardTargets: [foe] });
    expect(rowIcons("ability", s)[0].next).toBe("boardTargets");
    expect(rowIcons("boardTargets", s).map((i) => i.next)).toEqual([{ kind: "instantBoarding", target: 2 }, null]);
  });

  it("gives a companion her own orders, with whom to attack or stand by", () => {
    const s = state({ companions: [mate], attackTargets: [foe], defendTargets: [{ ...foe, key: -1, note: "Us" }, mate] });
    expect(rowIcons("ship", s).map((i) => i.note)).toEqual(["", "Mate"]);
    expect(notes(s, "companion:1")).toEqual(["sea_Attack", "sea_Defend", "sea_SailAway", "sea_HeaveToDrift", "UseAbility", "Cancel"]);
    expect(rowIcons("Attack:1", s)[0].next).toEqual({ kind: "companion", id: "Attack", ship: 1, target: 2 });
    expect(notes(s, "Defend:1")).toEqual(["Us", "Cancel"]);
    expect(notes(state({ companions: [mate] }), "companion:1")).toEqual(["sea_SailAway", "sea_HeaveToDrift", "UseAbility", "Cancel"]);
  });

  it("leads from a companion who can be a fire-ship to whom to burn", () => {
    expect(rowIcons("ship", state()).length).toBe(1);
    expect(notes(state({ companions: [mate] }), "companionAbility:1")).toEqual(["Cancel"]);
    const s = state({ companions: [mate], branders: [mate], attackTargets: [foe] });
    const menu = new CommandMenu();
    const rows = (stage: string) => rowIcons(stage, s);
    menu.activate("ship", rows);
    menu.right();
    expect(menu.confirm(rows)).toBeNull(); // her
    while (menu.icons[menu.index].note !== "UseAbility") menu.right();
    for (let i = 0; i < 2; i++) expect(menu.confirm(rows)).toBeNull(); // UseAbility, Brander
    expect(menu.confirm(rows)).toEqual({ kind: "brander", ship: 1, target: 2 });
  });
});

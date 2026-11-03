import { iconCell, type IconSheet, type MenuIcon } from "./seacommands";

/**
 * The land command menu, from LandInterface.c: Enter brings up what the player can do where they stand, as
 * BLI_SetPossibleCommands allows it, and fast travel and potions bring up a second row of places or bottles.
 * The pictures are objLandInterface.CommandTextures, normal on the left half and lit on the right.
 */

/** objLandInterface.CommandTextures.list, t0 to t5. */
export const LAND_SHEETS: IconSheet[] = [
  { texture: "battle_interface\\LandCommands.tga", cols: 2, rows: 4 },
  { texture: "battle_interface\\LandTarget4.tga", cols: 4, rows: 1 },
  { texture: "battle_interface\\LandTarget1.tga", cols: 1, rows: 1 },
  { texture: "battle_interface\\Cancel.tga", cols: 1, rows: 1 },
  { texture: "battle_interface\\UsedItems1.tga", cols: 2, rows: 2 },
  { texture: "battle_interface\\UsedItems2.tga", cols: 1, rows: 2 },
];

/** BLI_SetObjectData's commands, in their order. */
export const LAND_COMMANDS = [
  { id: "FastReload", pic: 3 },
  { id: "ItemsUse", pic: 0 },
  { id: "DialogStart", pic: 4 },
  { id: "ItemsChange", pic: 1 },
  { id: "TakeItem", pic: 5 },
  { id: "PlaceItem", pic: 5 },
  { id: "OutDoor", pic: 2 },
  { id: "UseBox", pic: 1 },
  { id: "ActivateRush", pic: 6 },
] as const;
export type LandCommandId = (typeof LAND_COMMANDS)[number]["id"];

/** A UserIcons entry: a place to travel to or a bottle to drink, in its own sheet. */
export interface LandChoice {
  tex: number;
  pic: number;
  note: string;
  /** The location to travel to, or the item to use. */
  value: string;
}

export interface LandMenuState {
  enabled: LandCommandId[];
  places: LandChoice[];
  potions: LandChoice[];
  notes: Record<string, string>;
}

export type LandOrder = { kind: "command"; id: LandCommandId } | { kind: "travel"; location: string } | { kind: "potion"; item: string };

export type LandStage = "commands" | "travel" | "potions";

function icon(tex: number, pic: number, note: string, next: MenuIcon["next"]): MenuIcon {
  const sheet = LAND_SHEETS[tex];
  const box = (lit: boolean): [number, number, number, number] => {
    const [u, v, w, h] = iconCell(sheet, pic, lit);
    return [u, v, u + w, v + h];
  };
  return { texture: sheet.texture, normal: box(false), lit: box(true), note, next };
}

/** One row, with objLandInterface.UserIcons.cancel last. */
export function landRow(stage: LandStage, s: LandMenuState): MenuIcon[] {
  const note = (key: string) => s.notes[key] ?? "";
  const out: MenuIcon[] = [];
  if (stage === "commands") {
    for (const c of LAND_COMMANDS) {
      if (!s.enabled.includes(c.id)) continue;
      const next = c.id === "FastReload" ? "travel" : c.id === "ItemsUse" ? "potions" : ({ kind: "command", id: c.id } as LandOrder);
      out.push(icon(0, c.pic, note(`land_${c.id}`), next));
    }
  } else {
    for (const choice of stage === "travel" ? s.places : s.potions) {
      if (!LAND_SHEETS[choice.tex]) continue;
      const order: LandOrder = stage === "travel" ? { kind: "travel", location: choice.value } : { kind: "potion", item: choice.value };
      out.push(icon(choice.tex, choice.pic, choice.note, order));
    }
  }
  out.push(icon(3, 0, note("sea_Cancel"), null));
  return out;
}

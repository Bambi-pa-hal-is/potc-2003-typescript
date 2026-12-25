/**
 * The sea's command menu, from battle_interface.dll's command list and BattleInterface.c: Enter brings up the
 * player's ship, then the commands she can carry out, then the choices a command needs. Left and right move along
 * the row, Enter confirms and Esc goes away. Each texture holds its pictures twice across: as they are on the left,
 * lit for the selection on the right.
 */

export interface IconSheet {
  texture: string;
  /** Pictures across in one half of the texture, and down. */
  cols: number;
  rows: number;
}

/** BattleInterface.CommandTextures.list. */
export const SHEETS = {
  charge: { texture: "battle_interface\\cicons_charge.tga", cols: 1, rows: 4 },
  command: { texture: "battle_interface\\cicons_command.tga", cols: 4, rows: 4 },
  sails: { texture: "battle_interface\\SailControls.tga", cols: 4, rows: 1 },
  ability: { texture: "battle_interface\\sea_abilitys.tga", cols: 4, rows: 2 },
  item: { texture: "battle_interface\\Artefact.tga", cols: 1, rows: 1 },
} satisfies Record<string, IconSheet>;

/** The cell of a picture, as u, v, width and height, normal or lit. */
export function iconCell(sheet: IconSheet, pic: number, lit: boolean): [number, number, number, number] {
  const w = 1 / sheet.cols / 2;
  const h = 1 / sheet.rows;
  const u = (pic % sheet.cols) * w + (lit ? 0.5 : 0);
  const v = Math.floor(pic / sheet.cols) * h;
  return [u, v, w, h];
}

/** BI_InitializeCommands, in its order, which the list keeps, for the player's own ship. */
export const COMMANDS = [
  { id: "Moor", pic: 1, event: "BI_Moor" },
  { id: "SailTo", pic: 3, event: "BI_SailTo" },
  { id: "Board", pic: 2, event: "BI_Board" },
  { id: "LandTroops", pic: 4, event: "BI_LandTroops" },
  { id: "Map", pic: 5, event: "BI_Map" },
  { id: "Charge", pic: 11, event: "BI_Charge" },
  { id: "Speed", pic: 12, event: "BI_Speed" },
  { id: "Ability", pic: 13, event: "BI_Ability" },
] as const;
export type CommandId = (typeof COMMANDS)[number]["id"];

/** The same list's commands for a companion. Attack and Defend ask whom. */
export const COMPANION_COMMANDS = [
  { id: "Attack", pic: 7, targets: "attackTargets" },
  { id: "Defend", pic: 8, targets: "defendTargets" },
  { id: "SailAway", pic: 9 },
  { id: "HeaveToDrift", pic: 10 },
] as const;
export type CompanionCommand = (typeof COMPANION_COMMANDS)[number]["id"];

/** BattleInterface.AbilityIcons for the player's own ship, in their order. Troopers is commented out of perks_init.c. */
export const ABILITIES = [
  { id: "ImmediateReload", pic: 6 },
  { id: "InstantBoarding", pic: 7 },
  { id: "LightRepair", pic: 5 },
  { id: "InstantRepair", pic: 1 },
  { id: "Turn180", pic: 2 },
  { id: "SandbankManeuver", pic: 3 },
] as const;
export type AbilityId = (typeof ABILITIES)[number]["id"];

/** BattleInterface.UserIcons: the three sail settings for BI_Speed. */
export const SAILS = [
  { state: 0, pic: 0, name: "sail_none" },
  { state: 0.5, pic: 1, name: "sail_midi" },
  { state: 1, pic: 2, name: "sail_fast" },
] as const;

const CANCEL_PIC = 0;
/** AbilityIcons.Brander, which is a companion's. */
const BRANDER_PIC = 0;

/** A ship an order can be aimed at: her picture comes from her own sheet. */
export interface SailTarget {
  key: number;
  texture: string;
  rect: [number, number, number, number];
  note: string;
}

/** An item with a quest of its own (Items[].quest): its id, its picture and the quest that using it completes. */
export interface QuestTool {
  id: string;
  pic: number;
  quest: string;
}

/** What BI_SetPossibleCommands and procSetUsingAbility read, gathered by the game. */
export interface SeaMenuState {
  ship: { texture: string; rect: [number, number, number, number] } | null;
  moor: boolean;
  board: boolean;
  landTroops: boolean;
  map: boolean;
  /** Ship.Cannons.Charge.Type is set. */
  charge: boolean;
  /** BI_GetChargeQuantity: balls, grapes, knippels, bombs. */
  shot: [number, number, number, number];
  targets: SailTarget[];
  abilities: AbilityId[];
  /** procCheckEnableShip: the enemies InstantBoarding can take. */
  boardTargets: SailTarget[];
  /** The companions, and those of them who can be sent as a fire-ship. */
  companions: SailTarget[];
  branders: SailTarget[];
  /** The enemies, and the ships a companion can stand by: the player's, and the others in the fleet. */
  attackTargets: SailTarget[];
  defendTargets: SailTarget[];
  /** FindQuestUsableItem: what the player carries that a quest lets them use at sea (the artefact), after the abilities. */
  items: QuestTool[];
  notes: Record<string, string>;
}

export type SeaOrder =
  | { kind: "command"; id: "Moor" | "Board" | "LandTroops" | "Map" }
  | { kind: "charge"; index: number }
  | { kind: "sail"; state: number }
  | { kind: "sailTo"; target: number }
  | { kind: "ability"; id: Exclude<AbilityId, "InstantBoarding"> }
  | { kind: "instantBoarding"; target: number }
  | { kind: "brander"; ship: number; target: number }
  | { kind: "companion"; id: CompanionCommand; ship: number; target?: number }
  | { kind: "item"; quest: string };

/** One icon in the row: a cell of a sheet, or a ship's own picture, with what it does. */
export interface MenuIcon {
  texture: string;
  /** The normal picture and the lit one. */
  normal: [number, number, number, number];
  lit: [number, number, number, number];
  note: string;
  count?: number;
  /** Where confirming it leads: a deeper row by name, an order, or nothing for Cancel. */
  next: string | { kind: string; [key: string]: unknown } | null;
}


const isStage = (n: MenuIcon["next"]): n is string => typeof n === "string";

function sheetIcon(sheet: IconSheet, pic: number, note: string, next: MenuIcon["next"], count?: number): MenuIcon {
  const box = (lit: boolean): [number, number, number, number] => {
    const [u, v, w, h] = iconCell(sheet, pic, lit);
    return [u, v, u + w, v + h];
  };
  return { texture: sheet.texture, normal: box(false), lit: box(true), note, next, count };
}

/** The icons of one row, with Cancel last as AddCancelIcon puts it. */
export function rowIcons(stage: string, s: SeaMenuState): MenuIcon[] {
  const note = (key: string) => s.notes[key] ?? key;
  const cancel = sheetIcon(SHEETS.command, CANCEL_PIC, note("sea_Cancel"), null);
  const out: MenuIcon[] = [];
  // The ship sheets hold the lit picture half a texture to the right, as the command sheets do.
  const shipIcon = (t: Pick<SailTarget, "texture" | "rect">, text: string, next: MenuIcon["next"]): MenuIcon => {
    const [l, top, r, b] = t.rect;
    return { texture: t.texture, normal: [l, top, r, b], lit: [l + 0.5, top, r + 0.5, b], note: text, next };
  };
  // A companion's rows carry her number: her commands, her abilities, then whom to burn.
  const [row, whose] = stage.split(":");
  switch (row) {
    case "ship":
      if (s.ship) out.push(shipIcon(s.ship, "", "commands"));
      for (const c of s.companions) out.push(shipIcon(c, c.note, `companion:${c.key}`));
      return out;
    case "companion":
      for (const c of COMPANION_COMMANDS) {
        if ("targets" in c && !s[c.targets].some((t) => t.key !== Number(whose))) continue;
        out.push(sheetIcon(SHEETS.command, c.pic, note(`sea_${c.id}`), "targets" in c ? `${c.id}:${whose}` : { kind: "companion", id: c.id, ship: Number(whose) }));
      }
      out.push(sheetIcon(SHEETS.command, COMMANDS.find((c) => c.id === "Ability")!.pic, note("sea_Ability"), `companionAbility:${whose}`));
      break;
    case "companionAbility":
      if (s.branders.some((c) => c.key === Number(whose))) out.push(sheetIcon(SHEETS.ability, BRANDER_PIC, note("Brander"), `brander:${whose}`));
      break;
    case "Attack":
    case "Defend":
      for (const t of row === "Attack" ? s.attackTargets : s.defendTargets) {
        if (t.key !== Number(whose)) out.push(shipIcon(t, t.note, { kind: "companion", id: row, ship: Number(whose), target: t.key }));
      }
      break;
    case "brander":
      for (const t of s.attackTargets) out.push(shipIcon(t, t.note, { kind: "brander", ship: Number(whose), target: t.key }));
      break;
    case "boardTargets":
      for (const t of s.boardTargets) out.push(shipIcon(t, t.note, { kind: "instantBoarding", target: t.key }));
      break;
    case "commands": {
      const enabled: Record<CommandId, boolean> = {
        Moor: s.moor,
        SailTo: s.targets.length > 0,
        Board: s.board,
        LandTroops: s.landTroops,
        Map: s.map,
        Charge: s.charge,
        Speed: true,
        Ability: true,
      };
      for (const c of COMMANDS) {
        if (!enabled[c.id]) continue;
        const next: MenuIcon["next"] =
          c.id === "Charge" ? "charge" : c.id === "Speed" ? "speed" : c.id === "SailTo" ? "targets" : c.id === "Ability" ? "ability" : { kind: "command", id: c.id };
        out.push(sheetIcon(SHEETS.command, c.pic, note(`sea_${c.id}`), next));
      }
      break;
    }
    case "charge":
      s.shot.forEach((count, i) => out.push(sheetIcon(SHEETS.charge, i, "", { kind: "charge", index: i }, count)));
      break;
    case "speed":
      for (const sail of SAILS) out.push(sheetIcon(SHEETS.sails, sail.pic, "", { kind: "sail", state: sail.state }));
      break;
    case "targets":
      for (const t of s.targets) out.push(shipIcon(t, t.note, { kind: "sailTo", target: t.key }));
      break;
    case "ability":
      for (const a of ABILITIES) if (s.abilities.includes(a.id)) {
        out.push(sheetIcon(SHEETS.ability, a.pic, note(a.id), a.id === "InstantBoarding" ? "boardTargets" : { kind: "ability", id: a.id }));
      }
      for (const i of s.items) out.push(sheetIcon(SHEETS.item, i.pic, note(i.id), { kind: "item", quest: i.quest }));
      break;
  }
  out.push(cancel);
  return out;
}

/** A row of icons for a stage of a menu. */
export type MenuRows = (stage: string) => MenuIcon[];

/** BI_COMMODE's walk through the rows, at sea and on land alike. */
export class CommandMenu {
  stage: string | null = null;
  index = 0;
  icons: MenuIcon[] = [];

  get open(): boolean {
    return this.stage !== null;
  }

  /** BICommandsActivate: the first row comes up. */
  activate(first: string, rows: MenuRows): void {
    this.show(first, rows);
  }

  left(): void {
    if (this.index > 0) this.index--;
  }

  right(): void {
    if (this.index < this.icons.length - 1) this.index++;
  }

  /** BICommandsConfirm: a deeper row, or the order to carry out, which closes the menu. */
  confirm(rows: MenuRows): { kind: string; [key: string]: unknown } | null {
    const icon = this.icons[this.index];
    if (!icon || !icon.next) {
      this.close();
      return null;
    }
    if (isStage(icon.next)) {
      this.show(icon.next, rows);
      return null;
    }
    this.close();
    return icon.next;
  }

  /** BICommandsCancel. */
  close(): void {
    this.stage = null;
    this.icons = [];
    this.index = 0;
  }

  /** The row again with what has changed, keeping the place in it. */
  refresh(rows: MenuRows): void {
    if (!this.stage) return;
    const at = this.index;
    this.icons = rows(this.stage);
    this.index = Math.min(at, this.icons.length - 1);
  }

  private show(stage: string, rows: MenuRows): void {
    this.stage = stage;
    this.icons = rows(stage);
    this.index = 0;
  }
}

import { Obj } from "../script/vm";
import type { Order } from "./actors";
import type { SavedGroups } from "./groups";

/**
 * Saved games. The original dumps the whole script state with SaveEngineState. The port keeps its world
 * on character sheets and in a few script tables, so a save is those, plus the game's own few numbers.
 */

export const SAVE_VERSION = 2; // 2: the game's own scripts run, and the main character is theirs

/** An attribute tree as plain JSON. Names keep the case the scripts gave them. */
export interface SavedObj {
  v?: string;
  c?: Record<string, SavedObj>;
}

export function dumpObj(o: Obj): SavedObj {
  const out: SavedObj = {};
  if (o.value !== "") out.v = o.value;
  if (o.children.size) {
    out.c = {};
    for (const [key, child] of o.children) out.c[o.names.get(key) ?? key] = dumpObj(child);
  }
  return out;
}

/** Replaces an attribute tree in place, as scripts and the character list hold the object itself. */
export function restoreObj(o: Obj, saved: SavedObj): void {
  o.value = saved.v ?? "";
  o.children.clear();
  o.names.clear();
  for (const [name, child] of Object.entries(saved.c ?? {})) restoreObj(o.child(name), child);
}

/** An errand (Order) for JSON: whoever it is about by their index in Characters[], and no end of time as a word. */
export type PackedOrder = Record<string, unknown>;

export function packOrder(order: Order, characters: Obj[]): PackedOrder {
  return Object.fromEntries(
    Object.entries(order).map(([key, value]) => [key, value instanceof Obj ? { who: characters.indexOf(value) } : value === Infinity ? "ever" : value]),
  );
}

export function unpackOrder(packed: PackedOrder, characters: (Obj | undefined)[]): Order {
  return Object.fromEntries(
    Object.entries(packed).map(([key, value]) => {
      if (value && typeof value === "object" && "who" in value) return [key, characters[(value as { who: number }).who] ?? null];
      return [key, key === "left" && value === "ever" ? Infinity : value];
    }),
  ) as unknown as Order;
}

/**
 * Script globals that quests change besides characters and locations, and that a save must therefore hold: landings and
 * models of islands (KhaelRoa1), the ship groups of quests (Story_Pirate_Squadron) and those due at the next sea,
 * what waits on the map, and the rumours.
 */
export const QUEST_TABLES = ["islands", "aigroups", "questmapencounters", "logingroupsnow", "rumour"];
export const QUEST_FLAGS = ["bquestdisablemapenter", "bdisablefastreload", "squestnameafterreload", "bmainmenulaunchaftervideo"];

export function dumpTables(globals: Map<string, unknown>): Record<string, SavedObj[]> {
  const out: Record<string, SavedObj[]> = {};
  for (const name of QUEST_TABLES) {
    const table = globals.get(name);
    if (table instanceof Obj) out[name] = [dumpObj(table)];
    else if (Array.isArray(table)) out[name] = table.map((o) => (o instanceof Obj ? dumpObj(o) : {}));
  }
  return out;
}

export function restoreTables(globals: Map<string, unknown>, saved: Record<string, SavedObj[]>): void {
  for (const [name, rows] of Object.entries(saved)) {
    const table = globals.get(name);
    if (table instanceof Obj) restoreObj(table, rows[0] ?? {});
    else if (Array.isArray(table)) table.forEach((o, i) => o instanceof Obj && restoreObj(o, rows[i] ?? {}));
  }
}

export interface SavedGame {
  version: number;
  /** Everything game.ts holds outside the sheets. */
  world: {
    location: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    shipAt: string;
    hp: number;
    maxHp: number;
    /** CharactersGroups: every group's radii, and each pair's alarm and relation. Older saves have groupRelations. */
    groups?: SavedGroups;
    date: { year: number; month: number; day: number; hour: number; minute: number };
    /** chr_ai.hp of everyone hurt, by their place in the people list. */
    wounds: [number, number][];
    /** Who lies or sits in a pose a quest put them in: index in Characters[], clip. */
    poses?: [number, string][];
    /** What quests have asked of people and is not done yet: index in Characters[], errand. Poses are among them. */
    orders?: [number, PackedOrder][];
    /** Where everyone here stands: index in Characters[], x, y, z, yaw. */
    places?: [number, number, number, number, number][];
    /** Of saves from before the groups were kept whole: who is at war with whom. */
    groupRelations?: [string, string][];
  };
  player: SavedObj;
  sheets: Record<string, SavedObj>;
  stores: SavedObj[];
  towns: SavedObj;
  /** The scripts' own state, which quests change: doors, who is where, what they are waiting for, who is at war. */
  script: {
    locations: SavedObj[];
    characters: Record<string, SavedObj>;
    delays: SavedObj;
    /** LAi_group_SetCheck: the quests waiting for the last of a group to fall. Older saves have none. */
    groupQuests?: SavedObj;
    /** The other tables quests write to (QUEST_TABLES), by name. Older saves have none. */
    tables?: Record<string, SavedObj[]>;
    /** And the flags (QUEST_FLAGS). */
    flags?: Record<string, number | string>;
    relations: number[];
    relationsToPlayer: number[];
  };
  /** The world map's towns and shores opened, by name. Older saves have none. */
  mapSeen?: string[];
  /** Boxes in the locations visited, by location. Saves from before chests have none. */
  boxes?: Record<string, SavedObj>;
}

export interface SaveEntry {
  name: string;
  /** The script's sSaveDescriber: location@faces@time. */
  describe: string;
  time: string;
  size: number;
  /** What was on the screen, as a data URL. Saves from before pictures have none, and show the disk. */
  picture?: string;
}

export interface SaveStore {
  list(): Promise<SaveEntry[]>;
  read(name: string): Promise<string | null>;
  write(entry: SaveEntry, data: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export class MemoryStore implements SaveStore {
  private readonly files = new Map<string, { entry: SaveEntry; data: string }>();

  async list(): Promise<SaveEntry[]> {
    return [...this.files.values()].map((f) => f.entry);
  }

  async read(name: string): Promise<string | null> {
    return this.files.get(name)?.data ?? null;
  }

  async write(entry: SaveEntry, data: string): Promise<void> {
    this.files.set(entry.name, { entry, data });
  }

  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }
}

const DB_NAME = "potc";
const DB_STORE = "saves";

/** IndexedDB, as a save can run past what localStorage will hold. */
export class BrowserStore implements SaveStore {
  constructor(private readonly database = DB_NAME) {}

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE, { keyPath: "entry.name" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = work(db.transaction(DB_STORE, mode).objectStore(DB_STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async list(): Promise<SaveEntry[]> {
    const all = await this.run("readonly", (s) => s.getAll() as IDBRequest<{ entry: SaveEntry }[]>);
    return all.map((f) => f.entry);
  }

  async read(name: string): Promise<string | null> {
    const file = await this.run("readonly", (s) => s.get(name) as IDBRequest<{ data: string } | undefined>);
    return file?.data ?? null;
  }

  async write(entry: SaveEntry, data: string): Promise<void> {
    await this.run("readwrite", (s) => s.put({ entry, data }));
  }

  async remove(name: string): Promise<void> {
    await this.run("readwrite", (s) => s.delete(name));
  }
}

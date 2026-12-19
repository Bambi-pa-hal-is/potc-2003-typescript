import { Obj } from "../script/vm";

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
    alarm: number;
    date: { year: number; month: number; day: number; hour: number; minute: number };
    /** chr_ai.hp of everyone hurt, by their place in the people list. */
    wounds: [number, number][];
    /** LAi_group_SetRelation's table: who is at war with whom, which no sheet holds. Older saves have none. */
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
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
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

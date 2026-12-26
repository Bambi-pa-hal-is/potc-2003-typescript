import type { Game } from "../engine/game";
import { BrowserStore } from "../engine/savegame";

/** Where a lobby's game can begin, other than at the beginning. */
export interface Start {
  /** "auto:<name>", or "step:<folder>". */
  id: string;
  title: string;
}

/** As the server lists them: the states the side-by-side runs saved at each step of the main quest. */
export interface Checkpoint {
  id: string;
  step: number;
  title: string;
}

const KEPT = 10;
/** Not oftener than this, unless the player has come to another place. */
const PAUSE_MS = 120000;
const LEAST_MS = 20000;
/** The runs played with all the money there is. Theirs is not a purse to start a game with. */
const TEST_MONEY = 900_000_000;
const ALL_MONEY = 999_999_999;
const PURSE = 10_000;

/** Autosaves of games played together, apart from the player's own saves. */
const store = new BrowserStore("potc-together");

/** The newest first. */
export async function autosaves(): Promise<Start[]> {
  const all = await store.list().catch(() => []);
  return all.sort((a, b) => (a.name < b.name ? 1 : -1)).map((s) => ({ id: `auto:${s.name}`, title: `${s.describe}, ${s.time}` }));
}

export async function checkpoints(): Promise<Start[]> {
  try {
    const list = (await (await fetch("/checkpoints/")).json()) as Checkpoint[];
    return list.map((c) => ({ id: `step:${c.id}`, title: `${c.step}. ${c.title}` }));
  } catch {
    return []; // a server without them
  }
}

/** Puts the game where a start says. */
export async function goToStart(game: Game, id: string): Promise<void> {
  const [kind, name] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  let data: string | null;
  if (kind === "auto") data = await store.read(name);
  else {
    const answer = await fetch(`/checkpoints/${name}.json`);
    data = answer.ok ? await answer.text() : null;
  }
  if (!data) throw new Error("That starting point could not be read.");
  if (!(await game.loadData(data))) throw new Error("That starting point is from another version.");
  const { player } = game.session;
  for (const purse of ["money", "tempmoney"]) {
    const has = Number(player.get(purse));
    if (has >= TEST_MONEY) player.set(purse, PURSE + Math.max(0, has - ALL_MONEY));
  }
}

/**
 * Keeps a game played together, by itself: on coming ashore or into another place, and every couple of minutes. Every
 * player's page keeps its own, so that any of them can open the lobby again if another's is lost.
 */
export class Autosaver {
  private at = performance.now();
  private place = "";
  private busy = false;

  constructor(private readonly game: Game, private readonly lobby: () => string) {}

  update(): void {
    const { game } = this;
    const { location } = game;
    const since = performance.now() - this.at;
    if (this.busy || since < LEAST_MS || !location || (location.id === this.place && since < PAUSE_MS)) return;
    if (!game.canSave || game.status.dialog || game.talkStarting || game.over || game.groups.alarmActive || game.session.player.get("id") !== "Blaze") return;
    this.place = location.id;
    void this.save().catch((e) => console.warn("The autosave failed:", e));
  }

  async save(): Promise<void> {
    const { game } = this;
    const data = game.saveData();
    if (!data || !game.location) return;
    this.busy = true;
    this.at = performance.now();
    try {
      const time = new Date();
      await store.write({ name: time.toISOString(), describe: `${game.placeName(game.location.id)} (${this.lobby()})`, time: time.toLocaleString([], { dateStyle: "short", timeStyle: "short" }), size: data.length }, data);
      const old = (await store.list()).map((s) => s.name).sort().reverse().slice(KEPT);
      for (const name of old) await store.remove(name);
    } finally {
      this.busy = false;
    }
  }
}

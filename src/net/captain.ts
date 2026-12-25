import type { Game } from "../engine/game";
import { dumpObj, restoreObj, type SavedObj } from "../engine/savegame";
import { toNumber } from "../script/vm";

/** What of the player's sheet is their own, and not the story's: it comes along from one evening to the next. */
const OWN = ["ship", "skill", "perks", "items", "equip", "money", "experience", "rank", "reputation"];
const KEY = "potc.captain.";

interface Kept {
  own: Record<string, SavedObj>;
  hp: number;
}

const keyOf = (name: string) => KEY + name.trim().toLowerCase();

/** Keeps the captain of a player with this name in this browser. */
export function keepCaptain(game: Game, name: string): void {
  const { player } = game.session;
  const own: Kept["own"] = {};
  for (const [key, child] of player.children) if (OWN.includes(key)) own[player.names.get(key) ?? key] = dumpObj(child);
  try {
    localStorage.setItem(keyOf(name), JSON.stringify({ own, hp: toNumber(player.get("chr_ai.hp_max")) } satisfies Kept));
  } catch (e) {
    console.warn("The captain could not be kept:", e);
  }
}

function read(name: string): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(name)) ?? "null") as Kept | null;
    return kept?.own && typeof kept.own === "object" ? kept : null;
  } catch {
    return null;
  }
}

export const hasCaptain = (name: string): boolean => !!read(name);

/** The captain kept under this name takes the player's place. Without one, nothing changes. */
export function bringCaptain(game: Game, name: string): boolean {
  const kept = read(name);
  if (!kept) return false;
  const { player } = game.session;
  for (const [key, saved] of Object.entries(kept.own)) if (OWN.includes(key.toLowerCase())) restoreObj(player.child(key), saved);
  if (kept.hp > 0) {
    player.set("chr_ai.hp_max", kept.hp).set("chr_ai.hp", kept.hp);
    game.fighter.maxHp = game.fighter.hp = kept.hp;
  }
  return true;
}

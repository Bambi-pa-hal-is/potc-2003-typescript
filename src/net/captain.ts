import type { Game } from "../engine/game";
import { dumpObj, restoreObj, type SavedObj } from "../engine/savegame";
import { Obj, toNumber, type Vm } from "../script/vm";

/** What of the player's sheet is their own, and not the story's: it comes along from one evening to the next. */
const OWN = ["ship", "skill", "perks", "items", "equip", "money", "experience", "rank", "reputation"];
const KEY = "potc.captain.";
/** Whose sheet the story puts a player's ship on while it has them without one. */
const STORAGE = "Ship Storage";
/** On a player's sheet while their ship is there. */
export const STASH = "Temp.Stash";

interface Kept {
  own: Record<string, SavedObj>;
  hp: number;
}

export const storage = (game: Game) => game.session.characters.find((c) => c?.get("id") === STORAGE);

const keyOf = (name: string) => KEY + name.trim().toLowerCase();

/** Keeps the captain of a player with this name in this browser. */
export function keepCaptain(game: Game, name: string): void {
  const { player } = game.session;
  if (player.get("id") !== "Blaze") return; // the story has them as Danielle for a while: her things are not theirs
  const own: Kept["own"] = {};
  for (const [key, child] of player.children) if (OWN.includes(key)) own[player.names.get(key) ?? key] = dumpObj(child);
  // A ship and a purse the story has put away are still theirs.
  const ship = player.has(STASH) && storage(game)?.path("ship", false);
  if (ship) own.ship = dumpObj(ship);
  if (player.has(STASH) && player.has("tempmoney")) own.money = { v: player.get("tempmoney") };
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

/** The things only quests are about: they belong to the story, and so to everyone in it. They are the ones without a price. */
export function questItems(vm: Vm): Set<string> {
  const table = vm.globals.get("items") as unknown;
  const ids = new Set<string>();
  if (Array.isArray(table)) for (const item of table) if (item instanceof Obj && item.get("price") !== "" && toNumber(item.get("price")) === 0) ids.add(item.get("id").toLowerCase());
  return ids;
}

/** What of a player's sheet is theirs, to be looked at or changed in another game. */
export const dumpOwn = (player: Obj): Kept["own"] => Object.fromEntries([...player.children].filter(([key]) => OWN.includes(key)).map(([key, child]) => [key, dumpObj(child)]));

export function restoreOwn(player: Obj, own: Kept["own"]): void {
  for (const key of OWN) if (own[key]) restoreObj(player.child(key), own[key]);
}

/** The captain kept under this name takes the player's place. Without one, nothing changes. */
export function bringCaptain(game: Game, name: string): boolean {
  const kept = read(name);
  if (!kept) return false;
  const { player } = game.session;
  const { vm } = game.session;
  const quest = questItems(vm);
  const story = [...player.child("Items").children].filter(([key]) => quest.has(key)).map(([key, item]) => [key, item.value] as const);
  for (const [key, saved] of Object.entries(kept.own)) if (OWN.includes(key.toLowerCase())) restoreObj(player.child(key), saved);
  // Of quests' things they have what this story has given, not another one's.
  const items = player.child("Items");
  for (const key of quest) (items.children.delete(key), items.names.delete(key));
  for (const [key, count] of story) items.set(key, count);
  if (kept.hp > 0) {
    player.set("chr_ai.hp_max", kept.hp).set("chr_ai.hp", kept.hp);
    game.fighter.maxHp = game.fighter.hp = kept.hp;
  }
  return true;
}

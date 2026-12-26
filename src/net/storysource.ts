import type { DialogSession } from "../engine/dialog";
import type { CharacterGroups } from "../engine/groups";
import { QUEST_FLAGS as SAVED_FLAGS, QUEST_TABLES } from "../engine/savegame";
import { Obj, toNumber, type Value } from "../script/vm";
import { questItems } from "./captain";
import type { StoryMap } from "./protocol";
import type { StorySource } from "./storysync";

/** What of a player's own sheet is the story's: the rest, money and skills and ship, is each player's own. */
const PLAYER = ["quest", "questinfo", "qh"];
/** And, deeper down, whom the story has made its officers in Muelle's tavern: it goes on with whoever talks to them. */
const PLAYER_DEEP = ["Temp.Officer"];
/**
 * What of the flags is about one player's own way there, and not the story's: the quest at the end of their reload, which
 * would keep the others from any of their own (DoQuestReloadToLocation), and the menu after their film.
 */
const OWN_FLAGS = new Set(["squestnameafterreload", "bmainmenulaunchaftervideo"]);
const QUEST_FLAGS = SAVED_FLAGS.filter((f) => !OWN_FLAGS.has(f));
/** What a character's sheet holds that is no story: clips, skills, what a fight or a template is counting. */
const NOT_OF_CHARACTERS = new Set(["actions", "skill", "experience", "quests", "seaai", "perks", "activity_begin", "activity_end", "tmpperks", "act", "luck"]);
const OF_SHIPS = new Set(["type", "name", "cannons"]);
/** And what a place's holds that is read from its files, or belongs to the visit. */
const NOT_OF_LOCATIONS = new Set(["models", "locators", "locators_radius", "filespath", "environment", "image", "music", "index", "id"]);
/** A list whose order matters: the logbook has the newest quest first. */
const ORDER = "player.questinfo#order";

const lower = (s: string) => s.toLowerCase();

/** The story of a game that is running, as paths and values: quests, people, places and nations. */
export function storySource(session: DialogSession, groups?: CharacterGroups<object>): StorySource {
  const { vm } = session;
  /** Beyond these are the nameless ones each place and sea makes up for itself. */
  const known = Number(vm.defines.get("max_characters") ?? 850);
  /**
   * The sheet the story is on: Blaze's, also while a quest has someone else as this game's player (dagger_3: Danielle).
   * Read off that player's, all the quests would be gone for the others, and Blaze's purse would be put on theirs.
   */
  const home = () => session.characters.find((c) => c?.get("id") === "Blaze") ?? session.player;
  let things: Set<string> | null = null;
  const table = (name: string) => (vm.globals.get(name) as unknown as Obj[] | undefined) ?? [];

  const flatten = (o: Obj, path: string, out: Map<string, string>) => {
    // An attribute with neither value nor children still counts: scripts ask whether it is there.
    if (o.value !== "" || !o.children.size) out.set(path, o.value);
    for (const [key, child] of o.children) flatten(child, `${path}.${o.names.get(key) ?? key}`, out);
  };

  const person = (o: Obj, path: string, out: Map<string, string>) => {
    if (o.value !== "") out.set(path, o.value);
    for (const [key, child] of o.children) {
      if (NOT_OF_CHARACTERS.has(key)) continue;
      const at = `${path}.${o.names.get(key) ?? key}`;
      if (key === "ship") {
        for (const [part, c] of child.children) if (OF_SHIPS.has(part)) flatten(c, `${at}.${child.names.get(part) ?? part}`, out);
      } else if (key === "chr_ai") {
        for (const [part, c] of child.children) {
          if (part === "hp") {
            if (toNumber(c) <= 0) out.set(`${path}#dead`, "1"); // wounds heal by the second, and are the place's owner's to keep
          } else if (part === "type") {
            out.set(`${at}.type`, c.value);
            const mode = c.children.get("mode");
            if (mode) out.set(`${at}.type.mode`, mode.value);
          } else if (!/^(tmpl|hp_bottle|poison|chargeprc)/.test(part)) flatten(c, `${at}.${child.names.get(part) ?? part}`, out);
        }
      } else flatten(child, at, out);
    }
  };

  /** The object a path begins at, and the rest of the path. */
  const target = (path: string): [Obj, string] | null => {
    const dot = path.indexOf(".");
    const head = dot < 0 ? path : path.slice(0, dot);
    const rest = dot < 0 ? "" : path.slice(dot + 1);
    if (head === "player") return [home(), rest];
    const match = /^([cl])(\d+)$/.exec(head) ?? /^t:([^:]+):(\d+)$/.exec(head);
    if (!match) return null;
    const list = match[1] === "c" ? session.characters : match[1] === "l" ? table("locations") : match[0].startsWith("t:") ? tableRows(match[1]) : [];
    const o = list[Number(match[2])];
    return o instanceof Obj && o !== home() ? [o, rest] : null; // nobody writes on another player's own sheet
  };

  const tableRows = (name: string): Obj[] => {
    const found = vm.globals.get(name) as unknown;
    return found instanceof Obj ? [found] : Array.isArray(found) ? (found as Obj[]) : [];
  };

  const remove = (o: Obj, path: string) => {
    const parts = path.split(".").map(lower);
    const trail: [Obj, string][] = [];
    let node: Obj | undefined = o;
    for (const part of parts) {
      if (!node) return;
      trail.push([node, part]);
      node = node.children.get(part);
    }
    if (!node) return;
    node.value = "";
    // Gone with whatever above it is left with nothing, as far as the story reaches.
    for (const [parent, key] of trail.reverse()) {
      const child = parent.children.get(key)!;
      if (child.children.size || child.value !== "") break;
      parent.children.delete(key);
      parent.names.delete(key);
    }
  };

  return {
    read() {
      const out = new Map<string, string>();
      const sheet = home();
      for (const key of PLAYER) {
        const child = sheet.children.get(key);
        if (child) flatten(child, `player.${sheet.names.get(key) ?? key}`, out);
      }
      for (const key of PLAYER_DEEP) {
        const child = sheet.path(key, false);
        if (child) flatten(child, `player.${key}`, out);
      }
      // What a quest needs is everyone's, whoever picked it up: any of them can hand it in, and none can leave with it.
      if (!things?.size) things = questItems(vm);
      for (const [key, item] of sheet.children.get("items")?.children ?? []) if (things.has(key)) out.set(`player.Items.${key}`, item.value);
      const info = sheet.children.get("questinfo");
      if (info) out.set(ORDER, [...info.children.keys()].join("|"));
      session.characters.forEach((c, i) => {
        if (c && c !== sheet && i < known && c.get("id")) person(c, `c${i}`, out);
      });
      table("locations").forEach((l, i) => {
        if (!(l instanceof Obj)) return;
        for (const [key, child] of l.children) if (!NOT_OF_LOCATIONS.has(key)) flatten(child, `l${i}.${l.names.get(key) ?? key}`, out);
      });
      for (const name of QUEST_TABLES) tableRows(name).forEach((o, i) => o instanceof Obj && flatten(o, `t:${name}:${i}`, out));
      for (const flag of QUEST_FLAGS) if (vm.globals.has(flag)) out.set(`f:${flag}`, String(vm.globals.get(flag)));
      for (const name of ["nationsrelations", "nationsrelations2maincharacter"]) out.set(`n:${name}`, ((vm.globals.get(name) as Value[] | undefined) ?? []).map(toNumber).join(","));
      for (const [key, value] of groups?.relations() ?? []) out.set(`g:${key}`, value);
      return out;
    },

    write(set: StoryMap, del: string[]) {
      for (const path of del) {
        if (path.startsWith("g:")) {
          groups?.setRelations(path.slice(2), null);
          continue;
        }
        if (path.endsWith("#dead")) {
          const c = target(path.slice(0, -5))?.[0];
          if (c) c.set("chr_ai.hp", c.get("chr_ai.hp_max") || "40");
          continue;
        }
        const at = target(path);
        if (at?.[1]) remove(at[0], at[1]);
      }
      for (const [path, value] of Object.entries(set)) {
        if (path === ORDER) continue;
        if (path.endsWith("#dead")) target(path.slice(0, -5))?.[0].set("chr_ai.hp", 0);
        else if (path.startsWith("f:")) vm.globals.set(path.slice(2), Number.isNaN(Number(value)) || value === "" ? value : Number(value));
        else if (path.startsWith("g:")) groups?.setRelations(path.slice(2), value);
        else if (path.startsWith("n:")) vm.globals.set(path.slice(2), value.split(",").map(Number));
        else {
          const at = target(path);
          if (!at) continue;
          if (at[1]) at[0].set(at[1], value);
          else at[0].value = value;
        }
      }
      const order = set[ORDER];
      const info = home().children.get("questinfo");
      if (order !== undefined && info) {
        const kids = new Map(info.children);
        info.children.clear();
        for (const key of [...order.split("|"), ...kids.keys()]) {
          const child = kids.get(key);
          if (child && !info.children.has(key)) info.children.set(key, child);
        }
      }
    },
  };
}

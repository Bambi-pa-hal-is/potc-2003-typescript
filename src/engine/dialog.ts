import type { Stage } from "./actors";
import type { WorldEvents } from "./events";
import { Obj, ScriptError, toNumber, toText, Vm, type Value } from "../script/vm";
import { parseScript } from "../script/parser";

/** The scripts' rand and frnd. With a seed, `seeded` makes what they draw the same in every game. */
export const dice = { roll: Math.random };

export function rolls(seed: number): () => number {
  let a = seed | 0; // mulberry32
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seeded(seed: number, run: () => void): void {
  dice.roll = rolls(seed);
  try {
    run();
  } finally {
    dice.roll = Math.random;
  }
}

/** Reads a file under PROGRAM. The browser and the offline audit each supply their own. */
export type ProgramReader = (path: string) => Promise<string | null>;

export interface DialogLine {
  text: string;
  links: { text: string; go: string }[];
}

const SKILL_NAMES = ["Leadership", "Fencing", "Sailing", "Accuracy", "Cannons", "Grappling", "Repair", "Defence", "Commerce", "Sneak"];

/** Engine and script-library calls the dialog scripts lean on. */
function installNatives(vm: Vm, session: DialogSession): void {
  const attr = (v: Value, path: Value) => (v instanceof Obj ? v.path(toText(path), false) : null);
  vm.native("CheckAttribute", (_, [o, p]) => (attr(o, p) ? 1 : 0));
  vm.native("DeleteAttribute", (_, [o, p]) => {
    if (!(o instanceof Obj)) return;
    const path = toText(p ?? "");
    if (!path) return void o.clear();
    const parts = path.split(".");
    const leaf = parts.pop()!;
    const parent = parts.length ? o.path(parts.join("."), false) : o;
    parent?.children.delete(leaf.toLowerCase());
    parent?.names.delete(leaf.toLowerCase());
  });
  vm.native("GetAttributesNum", (_, [o]) => (o instanceof Obj ? o.children.size : 0));
  vm.native("GetAttributeN", (_, [o, i]) => (o instanceof Obj ? ([...o.children.values()][toNumber(i)] ?? "") : ""));
  vm.native("GetAttributeName", (_, [o]) => {
    if (!(o instanceof Obj)) return "";
    return session.nameOf(o);
  });
  vm.native("GetAttributeValue", (_, [o]) => toText(o));
  vm.native("CopyAttributes", (_, [to, from]) => {
    if (to instanceof Obj && from instanceof Obj) to.copyFrom(from);
  });

  vm.native("sti", (_, [v]) => Math.trunc(toNumber(v)));
  vm.native("stf", (_, [v]) => toNumber(v));
  vm.native("makeint", (_, [v]) => Math.trunc(toNumber(v)));
  vm.native("makefloat", (_, [v]) => toNumber(v));
  vm.native("rand", (_, [n]) => Math.floor(dice.roll() * (toNumber(n) + 1)));
  vm.native("frnd", () => dice.roll());
  vm.native("abs", (_, [v]) => Math.abs(toNumber(v)));
  vm.native("sqrt", (_, [v]) => Math.sqrt(toNumber(v)));
  vm.native("sin", (_, [v]) => Math.sin(toNumber(v)));
  vm.native("cos", (_, [v]) => Math.cos(toNumber(v)));
  vm.native("strlen", (_, [v]) => toText(v).length);
  vm.native("strcut", (_, [s, a, b]) => toText(s).slice(toNumber(a), toNumber(b) + 1));
  vm.native("findSubStr", (_, [s, sub, from]) => toText(s).indexOf(toText(sub), toNumber(from ?? 0)));
  // The scripts' log: silent in play; the side-by-side test turns it on to set it against the original's compile.log.
  vm.native("Trace", (_, [text]) => {
    if ((globalThis as { potcTrace?: boolean }).potcTrace) console.log(`[trace] ${toText(text)}`);
  });
  vm.native("IsEntity", (_, [o]) => (o instanceof Obj ? 1 : 0));
  vm.native("GetMainCharacter", () => session.player);
  vm.native("GetMainCharacterIndex", () => session.mainIndex);
  vm.native("SetMainCharacterIndex", (_, [i]) => session.setMain(toNumber(i)));
  vm.native("GetCharacter", (_, [i]) => session.characterAt(toNumber(i)));
  vm.native("GetCharacterIndex", (_, [id]) => session.indexOf(toText(id)));
  vm.native("characterFromID", (_, [id]) => session.indexOf(toText(id)));
  vm.native("DialogExit", () => session.exit());
  vm.native("Log_SetStringToLog", (_, [s]) => session.onLog(toText(s)));
  vm.native("Log_SetEternalString", (_, [s]) => session.onLog(toText(s), true));
  vm.native("NextDiag", () => {});
  vm.native("GetQuestsCount", () => 0);
  vm.native("GetTargetPlatform", () => "pc");
  vm.native("XI_ConvertString", (_, [s]) => session.strings.get(toText(s).toLowerCase()) ?? toText(s));
  vm.native("LAi_IsDead", () => 0);
  vm.native("IsCharacterPerkOn", () => 0);
  vm.native("GetCharacterSkill", (_, [c, skill]) => (c instanceof Obj ? toNumber(c.get(`skill.${toText(skill)}`)) : 0));
  vm.native("CalcCharacterSkill", (_, [c, skill]) => (c instanceof Obj ? toNumber(c.get(`skill.${toText(skill)}`)) : 0));
  vm.native("GetRelation2BaseNation", () => 0);
  vm.native("GetSummonSkillFromName", (_, [c, skill]) => (c instanceof Obj ? toNumber(c.get(`skill.${toText(skill)}`)) : 0));
}

/** One conversation engine: the shared scripts stay loaded, and each dialog file is its own segment. */
/** The text files spell a line break as backslash n, which the engine's font code acts on. */
function lineBreaks(text: string): string {
  return text.replace(/\\n/g, "\n");
}

export class DialogSession {
  readonly vm = new Vm();
  player = new Obj();
  readonly dialog = new Obj();
  /** common.ini, for XI_ConvertString. */
  strings = new Map<string, string>();
  onLog: (text: string, eternal?: boolean) => void = () => {};
  /** Everyone the dialog can name, by Characters[] index. */
  readonly characters: Obj[] = [];
  private readonly byId = new Map<string, number>();
  private segments = new Map<string, boolean>();
  private running = false;
  private npc: Obj | null = null;

  constructor(private readonly read: ProgramReader) {
    installNatives(this.vm, this);
    this.player
      .set("name", "Nathaniel")
      .set("lastname", "Hawk")
      .set("id", "Blaze")
      .set("sex", "man")
      .set("rank", 1)
      .set("reputation", 50)
      .set("money", 1000)
      .set("Ship.name", "Unsinkable");
    for (const skill of SKILL_NAMES) this.player.set(`skill.${skill}`, 1);
    this.addCharacter(this.player);
    this.vm.globals.set("dialog", this.dialog);
    this.vm.globals.set("characters", this.characters as unknown as Value);
    this.vm.globals.set("characterref", new Obj());
    this.vm.globals.set("pchar", this.player);
  }

  /** Scripts the dialogs call into. Order follows the #includes in seadogs.c. */
  async init(): Promise<void> {
    await this.segment("dialog_func.c");
    await this.segment("Characters/CharacterUtilite.c");
    await this.segment("Characters/Characters_tables.c");
    await this.segment("QUESTS/quests.c");
    await this.segment("Characters/characters.h");
    await this.segment("Items/items.h");
    await this.segment("Weather/WhrWeather.c");
    await this.segment("Nations/nations.h");
    await this.segment("Dialog_func.c");
    try {
      this.vm.entry("InitCharactersTables");
      this.vm.entry("Set_inDialog_Attributes");
      this.vm.entry("Quest_Init");
    } catch {
      // Script state that depends on the rest of the game: the dialogs still read what was set.
    }
  }

  private async segment(path: string, freshDialog = false): Promise<boolean> {
    const key = path.toLowerCase();
    const seen = this.segments.get(key);
    if (!freshDialog && seen !== undefined) return seen;
    this.segments.set(key, false);
    const source = await this.read(path);
    if (source === null) return false;
    const script = parseScript(source, path);
    // Headers carry constants and text tables, which the code needs.
    for (const include of script.includes) {
      const name = include.replace(/\\/g, "/");
      if (/\.h$/i.test(name) || /rumour_data\.c$/i.test(name)) {
        await this.segment(name, freshDialog && /^dialogs\/.*\.h$/i.test(name));
      }
    }
    this.vm.add(script);
    this.segments.set(key, true);
    return true;
  }

  /** Loads a script and everything it includes, as the engine compiles seadogs.c. */
  async loadAll(path: string): Promise<boolean> {
    const key = path.replace(/\\/g, "/").toLowerCase();
    if (this.everything.has(key)) return true;
    this.everything.add(key);
    const source = await this.read(path);
    if (source === null) return false;
    const script = parseScript(source, path);
    for (const include of script.includes) await this.loadAll(include);
    this.vm.add(script);
    this.segments.set(key, true);
    // LoadSegment happens while a script runs, and a native can't wait for a file, so its files come now.
    for (const [, segment] of source.matchAll(/LoadSegment\(\s*"([^"]+)"/g)) await this.loadAll(segment);
    return true;
  }

  /**
   * After CharactersInit the scripts' Characters[] is the real table, with their Blaze in it. From here their
   * character is the player, and the lookups search their table.
   */
  adoptScriptCharacters(): void {
    const table = [...(this.vm.globals.get("characters") as unknown as Obj[])]; // on a new game it is this.characters
    const main = table.find((c) => c instanceof Obj && c.get("id") === "Blaze");
    if (!main) throw new Error("the scripts made no main character");
    this.characters.length = 0;
    table.forEach((c, i) => {
      if (c instanceof Obj) this.characters[i] = c;
    });
    this.vm.globals.set("characters", this.characters as unknown as Value);
    this.player = main;
    this.vm.globals.set("pchar", main);
    this.mainIndex = table.indexOf(main);
    this.byId.clear();
    for (const c of this.characters) if (c?.get("id")) this.byId.set(c.get("id").toLowerCase(), c.get("index") === "" ? this.characters.indexOf(c) : Number(c.get("index")));
  }

  /** Where the main character is in Characters[]. */
  mainIndex = 0;
  /** Someone else is the main character from here on (SetMainCharacterIndex). */
  onMain: () => void = () => {};

  /** SetMainCharacterIndex in globals.c: a quest hands the player another character (dagger_3: Danielle), and back. */
  setMain(index: number): void {
    const next = this.characters[index];
    if (!next || next === this.player) return;
    this.player.set("MainCharacter", "0").set("model.entity", "NPCharacter");
    next.set("MainCharacter", "1").set("model.entity", "Player");
    this.player = next;
    this.mainIndex = index;
    this.onMain();
  }

  /** The world's events, once the scripts have booted. */
  events: WorldEvents | null = null;
  /** Who carries out what quests tell characters to do. */
  stage: Stage | null = null;
  /** A quest sends the player somewhere: the game does it when it next can. */
  onReload: (location: string, group: string, locator: string) => void = () => {};
  /** Runs one node of a dialog, for whoever wants to know what it gives. */
  around: (work: () => void) => void = (work) => work();
  /**
   * LAi_Character_EndDialog: DialogExit completes the actor's quest on the spot, before the rest of the dialog's node
   * runs. Camilo Machado's goodbye sets main_line after it, and that is the value that stays.
   */
  onEnd: () => void = () => {};
  /** An answer that is not to be offered. */
  withheld: (go: string) => boolean = () => false;
  private readonly everything = new Set<string>();
  private readonly stories = new Map<string, string>();

  /**
   * Whether someone's dialog file has a part in the main quest, or in the very step of it that `line` (quest.main_line)
   * names. No until the file has been looked at, which the first question sees to.
   */
  tellsStory(file: string, line = ""): boolean {
    const key = file.toLowerCase();
    if (file && !this.stories.has(key)) {
      this.stories.set(key, "");
      void this.read(`DIALOGS/${file}`).then((source) => this.stories.set(key, /main_line|\bStory_/i.test(source ?? "") ? source!.toLowerCase() : ""));
    }
    const source = this.stories.get(key) ?? "";
    return !!source && (!line || source.includes(`"${line.toLowerCase()}"`));
  }

  /** Loads another script into this VM. `fresh` replaces it, as LoadSegment does for each screen. */
  async loadScript(path: string, fresh = false): Promise<boolean> {
    if (fresh) this.segments.delete(path.toLowerCase());
    return this.segment(path);
  }

  /** Environment.date in the scripts. */
  setDate(day: number, month: number, year = 1630, hour = 0): void {
    let environment = this.vm.globals.get("environment");
    if (!(environment instanceof Obj)) {
      environment = new Obj();
      this.vm.globals.set("environment", environment);
    }
    const whole = Math.floor(hour);
    const when = environment as Obj;
    when.set("date.day", day).set("date.month", month).set("date.year", year).set("time", hour);
    when.set("date.hour", whole).set("date.min", Math.floor((hour - whole) * 60));
    const map = this.vm.globals.get("worldmap");
    if (map instanceof Obj) map.set("date.day", day).set("date.month", month).set("date.year", year).set("date.hour", whole).set("date.min", Math.floor((hour - whole) * 60));
  }

  /** AddMoneyToCharacter in the scripts. */
  addMoney(amount: number): void {
    this.vm.entry("AddMoneyToCharacter", [this.player, amount]);
  }

  /** The script's own rule, which logs when the player's reputation title changes. */
  changeReputation(by: number): void {
    this.vm.entry("ChangeCharacterReputation", [this.player, by]);
  }

  addCharacter(character: Obj): number {
    const index = this.characters.length;
    character.set("index", index);
    this.characters.push(character);
    const id = character.get("id");
    if (id) this.byId.set(id.toLowerCase(), index);
    return index;
  }

  characterAt(index: number): Obj {
    return this.characters[index] ?? this.player;
  }

  indexOf(id: string): number {
    return this.byId.get(id.toLowerCase()) ?? -1;
  }

  nameOf(o: Obj): string {
    return o.name;
  }

  exit(): void {
    // dialog.c posts this, and the quests waiting on the end of a conversation hang off it.
    const ended = this.running && this.npc;
    this.running = false;
    if (!ended) return;
    this.events?.post("evntDialogExit", 0, [this.characters.indexOf(ended)]);
    this.onEnd();
  }

  /** Starts talking to a character. Returns its first line, or null when it has no dialog file. */
  async start(npc: Obj): Promise<DialogLine | null> {
    const file = npc.get("Dialog.Filename");
    if (!file) return null;
    // The original reloads the segment, including its private DLG_TEXT table.
    if (!(await this.segment(`DIALOGS/${file}`, true))) return null;
    this.npc = npc;
    this.vm.globals.set("characterref", npc);
    if (!npc.has("Dialog.CurrentNode")) npc.set("Dialog.CurrentNode", "First time");
    if (!npc.has("Dialog.TempNode")) npc.set("Dialog.TempNode", npc.get("Dialog.CurrentNode"));
    this.dialog.set("CurrentNode", npc.get("Dialog.CurrentNode"));
    this.running = true;
    return this.step();
  }

  /** Follows the answer at `index`. Returns the next line, or null when the conversation ended. */
  choose(go: string): DialogLine | null {
    if (!this.running) return null;
    this.dialog.set("CurrentNode", go);
    return this.step();
  }

  private step(): DialogLine | null {
    try {
      this.around(() => this.vm.entry("ProcessDialogEvent"));
    } catch (e) {
      // Whatever went wrong in a script, the conversation ends rather than trapping the player.
      console.warn(e instanceof ScriptError ? e.message : e);
      this.running = false;
      return null;
    }
    if (!this.running) return null;
    const links: DialogLine["links"] = [];
    const node = this.dialog.path("Links", false);
    for (const link of node?.children.values() ?? []) {
      if (link.value && !this.withheld(link.get("go"))) links.push({ text: lineBreaks(link.value), go: link.get("go") });
    }
    const text = lineBreaks(this.dialog.get("Text"));
    if (!text || !links.length) {
      // DIALOG.dll (0x10005130): "Invalid text or links, emergency exit!", and the conversation ends by itself. The scripts
      // lean on it where a node forgets DialogExit: Virginie d'Espivant sent away goes, and her quest with her.
      this.exit();
      return null;
    }
    return { text, links };
  }

  /** The line on show. */
  dialogLine(): DialogLine {
    return { text: lineBreaks(this.dialog.get("Text")), links: [] };
  }

  set dialogText(text: string) {
    this.dialog.set("Text", text);
  }
}

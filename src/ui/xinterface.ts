import { gridFor, keepInView, wheelGrid, type GridCounts, type GridSpec } from "./grid";
import { Obj, toNumber, toText, type Value, type Vm } from "../script/vm";

/**
 * The part of XINTERFACE the interface scripts talk to: nodes read from the game's .ini screens,
 * the strings and images scripts create, events, and the commands buttons run. It holds no pixels,
 * so the game's own store.c can be run and checked offline. renderer.ts draws what is here.
 */

const MSG_INTERFACE_INIT = 45010;
const MSG_INTERFACE_MSG_TO_NODE = 45045;
const MSG_INTERFACE_SET_SCROLLER = 45034;
const MSG_INTERFACE_LOCK_NODE = 45046;

export class IniFile {
  readonly sections = new Map<string, [string, string][]>();

  constructor(text: string) {
    let current: [string, string][] | null = null;
    for (const raw of text.split(/\r?\n/)) {
      const comment = raw.indexOf(";");
      const line = (comment >= 0 ? raw.slice(0, comment) : raw).trim();
      if (!line) continue;
      const section = /^\[([^\]]+)\]/.exec(line);
      if (section) {
        current = [];
        this.sections.set(section[1].toLowerCase(), current);
        continue;
      }
      const eq = line.indexOf("=");
      const key = (eq >= 0 ? line.slice(0, eq) : line).trim().toLowerCase();
      current?.push([key, eq >= 0 ? line.slice(eq + 1).trim() : "1"]);
    }
  }

  all(section: string, key: string): string[] {
    return (this.sections.get(section.toLowerCase()) ?? []).filter(([k]) => k === key).map(([, v]) => v);
  }

  get(section: string, key: string): string | undefined {
    return this.all(section, key)[0];
  }
}

export interface UiNode {
  /** SetNewPicture: replaces textureName. Empty hides the picture. */
  picture?: string;
  kind: string;
  name: string;
  priority: number;
  use: boolean;
  selectable: boolean;
  /** Text set by SetFormatedText. */
  text: string;
  /** A script relabelled it, as Equip becomes Release: message 0 with a string. */
  label?: string;
  /** A script moved it: message 0 to the node. */
  rect?: [number, number, number, number];
  /** STRINGCOLLECTION: the lines a script put in, by name. */
  added?: Map<string, UiString & { width: number }>;
  /** The node's own value, or the default for its kind from defaultnode.ini. */
  value(key: string): string | undefined;
  values(key: string): string[];
}

/**
 * CXI_FORMATEDTEXT in list mode, as the abilities screen uses it: every message 0 to the node adds a group,
 * a row lineSpace high, and the node reports which groups are in view.
 */
export interface TextList {
  groups: string[];
  first: number;
  sel: number;
}

/** A logbook entry of quests_texts.txt. */
export interface QuestText {
  title: string;
  texts: Map<string, string>;
}

/** RESOURCE/QUESTSTEXT: #QUEST id, its title on the next line, then #TEXT n and that record. */
export function parseQuestTexts(file: string): Map<string, QuestText> {
  const quests = new Map<string, QuestText>();
  let quest: QuestText | null = null;
  let record = "";
  let lines: string[] = [];
  const flush = () => {
    if (quest && record) quest.texts.set(record, lines.join("\n").trim());
    record = "";
    lines = [];
  };
  for (const line of file.split(/\r?\n/)) {
    const head = /^#(QUEST|TEXT)\s+(.+?)\s*$/.exec(line);
    if (!head) {
      if (quest && !quest.title && !record) quest.title = line.trim();
      else lines.push(line);
      continue;
    }
    flush();
    if (head[1] === "QUEST") {
      quest = { title: "", texts: new Map() };
      quests.set(head[2].toLowerCase(), quest);
    } else record = head[2];
  }
  flush();
  return quests;
}

export interface UiString {
  name: string;
  font: string;
  color: number;
  x: number;
  y: number;
  align: number;
  scale: number;
  enabled: boolean;
}

export interface UiImage {
  name: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The text files LanguageOpenFile takes: key {value}. */
export function parseLanguageFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/([^\r\n{}]+?)\s*\{([^}]*)\}/g)) out.set(m[1].trim().toLowerCase(), m[2]);
  return out;
}

/** GetAssembledString: #sname# and #dname# put an attribute into a sentence. */
export function assemble(format: string, data: Obj | null): string {
  return format.replace(/#(\w)(\w+)#/g, (_, __, name: string) => data?.get(name) ?? "");
}

/** Everything a screen reads, loaded ahead because script calls cannot wait on a file. */
export interface ScreenFiles {
  defaults: IniFile;
  screen: (name: string) => IniFile | undefined;
  language: (file: string) => Map<string, string> | undefined;
}

type Handler = { fn: string };

export class XInterface {
  /** GameInterface in the scripts: lists and strings are attributes on it. */
  readonly root = new Obj();
  nodes: UiNode[] = [];
  readonly strings = new Map<string, UiString>();
  readonly images = new Map<string, UiImage>();
  open = false;
  current = "";
  onClose: () => void = () => {};
  /** Messages for the owner of the screens: saved games. An answer ends SendMessage there. */
  onMessage: (code: number, args: Value[]) => Value | undefined = () => undefined;
  /** MSG_CHARACTER_ENTRY_TO_LOCATION: a character made after the place loaded (LAi_CreateFantomCharacter) steps into it. */
  onCharacterEntry: (who: Obj, group: string, locator: string) => boolean = () => false;
  /** Events the game handles itself. True keeps them from the posted queue. */
  onPost: (event: string, data: Value[]) => boolean = () => false;
  private readonly handlers = new Map<string, Handler[]>();
  private eventData: Value[] = [];
  private posted: { event: string; at: number; data: Value[] }[] = [];
  private clock = 0;
  /** What a grid's corners show for a list entry, from the owner of the screens. Null keeps the list's own text. */
  gridCounts: (kind: GridCounts, entry: Obj) => { mine?: number; theirs?: number; number?: string } = () => ({});
  private iniName = "";
  /** The name of the tile under the mouse in a chest. */
  gridHover = "";
  /** The name of a chest screen's entry, from the owner of the screens. */
  gridItemName: (mine: boolean, index: number) => string = () => "";
  /** Each grid's first shown entry. */
  private readonly gridFirst = new Map<string, number>();
  private readonly lists = new Map<string, TextList>();
  /** Where a SCROLLER's roller stands, 0 to 1, from MSG_INTERFACE_SET_SCROLLER. */
  readonly scrollers = new Map<string, number>();
  /** MSG_INTERFACE_LOCK_NODE: while a box is up over a screen, only its nodes answer the mouse. */
  private locked: Set<string> | null = null;
  private helpOverride = "";
  /** quests_texts.txt. */
  questTexts = new Map<string, QuestText>();
  /** The pictures of saved games, by the name of the save, as data URLs. */
  readonly photos = new Map<string, string>();
  /** What QUESTTITLE lists, and the row picked. */
  questTitles: { title: string; complete: boolean }[] = [];
  questRow = 0;
  /** What QUESTTEXT shows, and how many lines it has scrolled. */
  questPage = "";
  questPageDone = false;
  questScroll = 0;
  private screen: IniFile | null = null;
  private readonly ran = new Set<string>();
  private stepped = false;
  private readonly languages: (Map<string, string> | undefined)[] = [];

  constructor(
    private readonly vm: Vm,
    private readonly files: ScreenFiles,
  ) {
    this.install();
  }

  node(name: string): UiNode | undefined {
    const n = name.toLowerCase();
    return this.nodes.find((x) => x.name.toLowerCase() === n);
  }

  private load(iniName: string): void {
    const ini = this.files.screen(iniName);
    if (!ini) throw new Error(`no interface ${iniName}`);
    this.screen = ini;
    this.iniName = iniName;
    this.gridHover = "";
    this.gridFirst.clear();
    this.lists.clear();
    this.scrollers.clear();
    this.locked = null;
    this.helpOverride = ""; // ShowHelpString's line belonged to the last screen
    this.nodes = [];
    this.strings.clear();
    this.images.clear();
    for (const item of ini.all("main", "item")) {
      const parts = item.split(",").map((s) => s.trim());
      let priority = 80;
      if (/^\d+$/.test(parts[0])) priority = Number(parts.shift());
      if (parts[0].toUpperCase() === "PC") parts.shift();
      if (parts[0].toUpperCase() === "LANG") {
        parts.shift();
        if (parts.shift()?.toLowerCase() !== "english") continue;
      }
      const [kind, name] = parts;
      if (kind && name) this.nodes.push(this.makeNode(ini, kind.toUpperCase(), name, priority));
    }
    this.nodes.sort((a, b) => a.priority - b.priority);
    const start = ini.get("main", "start");
    const first = (start && this.node(start)) || this.nodes.find((n) => n.value("command") !== undefined && n.use);
    this.current = first?.name ?? "";
    this.open = true;
  }

  private makeNode(ini: IniFile, kind: string, name: string, priority: number): UiNode {
    const { defaults } = this.files;
    const values = (key: string) => {
      const own = ini.all(name, key);
      return own.length ? own : defaults.all(kind, key);
    };
    return {
      kind,
      name,
      priority,
      use: ini.get(name, "bnotuse") === undefined,
      selectable: true,
      text: "",
      value: (key) => values(key)[0],
      values,
    };
  }

  private install(): void {
    const { vm } = this;
    const text = (v: Value | undefined) => toText(v ?? "");
    vm.globals.set("gameinterface", this.root);
    vm.native("SendMessage", (_, args) => {
      const code = toNumber(args[2]);
      if (code === this.vm.defines.get("msg_character_entry_to_location") && args[0] instanceof Obj) {
        return this.onCharacterEntry(args[0], text(args[3]), text(args[4])) ? 1 : 0;
      }
      const answer = this.onMessage(code, args);
      if (answer !== undefined) return answer;
      if (code === MSG_INTERFACE_INIT) this.load(text(args[3]));
      if (code === MSG_INTERFACE_LOCK_NODE) {
        const how = toNumber(args[3]);
        if (how === 0) this.locked = null;
        else {
          if (how === 1 || !this.locked) this.locked = new Set();
          this.locked.add(text(args[4]).toLowerCase());
        }
      }
      if (code === MSG_INTERFACE_SET_SCROLLER) this.scrollers.set(text(args[3]).toLowerCase(), toNumber(args[4]));
      if (code === this.vm.defines.get("msg_interface_init_qtext_show")) this.showQuest(args[4] as Obj, toNumber(args[5]));
      // Message 0 to the help node puts its text back after ShowHelpString.
      if (code === MSG_INTERFACE_MSG_TO_NODE && text(args[3]).toLowerCase() === "contexthelp") this.helpOverride = "";
      else if (code === MSG_INTERFACE_MSG_TO_NODE && toNumber(args[4]) === 0 && args.length === 6 && this.node(text(args[3]))?.kind === "TEXTBUTTON") {
        this.node(text(args[3]))!.label = text(args[5]);
      }
      // Message 0 to a string collection adds a line, or changes the one of that name.
      else if (code === MSG_INTERFACE_MSG_TO_NODE && toNumber(args[4]) === 0 && args.length >= 15 && this.node(text(args[3]))?.kind === "STRINGCOLLECTION") {
        const name = text(args[5]);
        (this.node(text(args[3]))!.added ??= new Map()).set(name.toLowerCase(), {
          name,
          font: text(args[7]),
          x: toNumber(args[8]),
          y: toNumber(args[9]),
          color: toNumber(args[10]),
          align: toNumber(args[12]),
          scale: toNumber(args[14]),
          width: toNumber(args[15] ?? 0),
          enabled: true,
        });
        this.root.set(`strings.${name}`, text(args[6]));
      }
      // Message 0 with a rectangle moves a node, as the skill screen moves its pointer to the chosen row.
      else if (code === MSG_INTERFACE_MSG_TO_NODE && toNumber(args[4]) === 0 && args.length >= 9 && this.node(text(args[3]))) {
        this.node(text(args[3]))!.rect = [toNumber(args[5]), toNumber(args[6]), toNumber(args[7]), toNumber(args[8])];
      }
      // A list of text groups: message 0 adds one, 2 scrolls to a fraction, 4 asks which are in view.
      else if (code === MSG_INTERFACE_MSG_TO_NODE && this.node(text(args[3]))?.kind === "FORMATEDTEXT" && [0, 2, 4].includes(toNumber(args[4]))) {
        this.textListMessage(this.node(text(args[3]))!, toNumber(args[4]), args[5]);
      }
      // SetNewPicture: message 2 to a PICTURE node swaps its texture.
      else if (code === MSG_INTERFACE_MSG_TO_NODE && toNumber(args[4]) === 2 && this.node(text(args[3]))?.kind === "PICTURE") {
        this.node(text(args[3]))!.picture = text(args[6]);
      }
      // The list arrows pass ACTION_LEFTSTEP or ACTION_RIGHTSTEP on to the list itself.
      else if (code === MSG_INTERFACE_MSG_TO_NODE && args.length > 6) {
        const action = args[6];
        const name = ["leftstep", "rightstep"].find((c) => this.vm.defines.get(`action_${c}`) === action);
        if (name) this.run(text(args[3]), name);
      }
      return 0;
    });
    vm.native("CreateString", (_, [enable, name, data, font, color, x, y, align, scale]) => {
      this.root.set(`strings.${text(name)}`, text(data));
      this.strings.set(text(name).toLowerCase(), {
        name: text(name),
        font: text(font),
        color: toNumber(color),
        x: toNumber(x),
        y: toNumber(y),
        align: toNumber(align),
        scale: toNumber(scale),
        enabled: toNumber(enable) !== 0,
      });
    });
    const setEnabled = (name: Value | undefined, on: boolean) => {
      const s = this.strings.get(text(name).toLowerCase());
      if (s) s.enabled = on;
    };
    vm.native("DisableString", (_, [name]) => setEnabled(name, false));
    vm.native("EnableString", (_, [name]) => setEnabled(name, true));
    vm.native("ChangeStringColor", (_, [name, color]) => {
      const s = this.strings.get(text(name).toLowerCase());
      if (s) s.color = toNumber(color);
    });
    vm.native("CreateImage", (_, [name, group, pic, left, top, right, bottom]) => {
      const key = text(name);
      this.root.set(`pictures.${key}.tex`, text(group));
      this.root.set(`pictures.${key}.pic`, text(pic));
      this.images.set(key.toLowerCase(), {
        name: key,
        left: toNumber(left),
        top: toNumber(top),
        right: toNumber(right),
        bottom: toNumber(bottom),
      });
    });
    vm.native("SetNodeUsing", (_, [name, on]) => {
      const n = this.node(text(name));
      if (n) n.use = toNumber(on) !== 0;
    });
    vm.native("SetSelectable", (_, [name, on]) => {
      const n = this.node(text(name));
      if (n) n.selectable = toNumber(on) !== 0;
    });
    vm.native("GetSelectable", (_, [name]) => (this.node(text(name))?.selectable ? 1 : 0));
    vm.native("SetCurrentNode", (_, [name]) => this.select(text(name)));
    vm.native("GetCurrentNode", () => this.current);
    vm.native("SetFormatedText", (_, [name, value]) => {
      const n = this.node(text(name));
      if (n) n.text = text(value);
    });
    vm.native("ShowHelpString", (_, [key]) => void (this.helpOverride = text(key)));
    vm.native("SetEventHandler", (_, [event, fn]) => {
      const key = text(event).toLowerCase();
      this.handlers.set(key, [...(this.handlers.get(key) ?? []), { fn: text(fn) }]);
    });
    vm.native("DelEventHandler", (_, [event, fn]) => {
      const key = text(event).toLowerCase();
      this.handlers.set(key, (this.handlers.get(key) ?? []).filter((h) => h.fn.toLowerCase() !== text(fn).toLowerCase()));
    });
    vm.native("GetEventData", () => this.eventData.shift() ?? "");
    vm.native("PostEvent", (_, [event, delay, , ...data]) => {
      if (this.onPost(text(event), data)) return;
      this.posted.push({ event: text(event), at: this.clock + toNumber(delay) / 1000, data });
    });
    vm.native("Event", (_, [event, , ...data]) => {
      if (this.open) this.fire(text(event), data);
    });
    vm.native("EndCancelInterface", () => this.close());
    vm.native("XI_SetQuestTitles", (_, [, info]) => this.listQuests(info as Obj));
    vm.native("LanguageOpenFile", (_, [file]) => {
      this.languages.push(this.files.language(text(file)));
      return this.languages.length - 1;
    });
    vm.native("LanguageCloseFile", () => {});
    vm.native("LanguageConvertString", (_, [id, key]) => this.languages[toNumber(id)]?.get(text(key).toLowerCase()) ?? "");
    vm.native("GetAssembledString", (_, [format, data]) => assemble(text(format), data instanceof Obj ? data : null));
  }

  takesPost(event: string, data: Value[]): boolean {
    return this.onPost(event, data);
  }

  /** Esc with nothing selected: the screen's own way out, then the hard way if it has none. */
  cancel(): void {
    this.fire("exitCancel");
    if (this.open) this.fire("InterfaceBreak");
    if (this.open) this.close();
  }

  /** Whether this screen listens for an event. */
  handles(event: string): boolean {
    return (this.handlers.get(event.toLowerCase())?.length ?? 0) > 0;
  }

  close(): void {
    this.open = false;
    this.nodes = [];
    this.handlers.clear();
    this.posted = [];
    this.onClose();
  }

  private fire(event: string, data: Value[] = []): void {
    for (const h of [...(this.handlers.get(event.toLowerCase()) ?? [])]) {
      this.eventData = [...data];
      this.vm.entry(h.fn);
    }
  }

  select(name: string): void {
    const n = this.node(name);
    if (n) this.current = n.name;
  }

  frame(dt = 0): void {
    if (!this.open) return;
    this.clock += dt;
    const due = this.posted.filter((p) => p.at <= this.clock);
    this.posted = this.posted.filter((p) => p.at > this.clock);
    for (const p of due) {
      this.fire(p.event, p.data);
      if (!this.open) return;
    }
    if (this.open) this.fire("frame");
  }

  /** XINTERFACE::DoControl: a key or a click runs the node's command line from its .ini. */
  command(name: string, command: string): void {
    this.ran.clear();
    this.stepped = false;
    this.run(name, command);
  }

  /** Lines point back at each other, as a list's rightstep and its arrow's activate do: each runs once. */
  private run(name: string, command: string): void {
    const n = this.node(name);
    const key = `${name}|${command}`.toLowerCase();
    if (!n?.use || !n.selectable || this.ran.has(key)) return;
    this.ran.add(key);
    if (n.kind === "SCROLLIMAGE" && !this.stepped) this.stepped = this.stepScroll(n, command);
    if (n.kind === "FOURIMAGES" && !this.stepped) this.stepped = this.stepFour(command);
    if (n.kind === "CHANGER" && !this.stepped) this.stepped = this.stepChanger(n, command);
    if (n.kind === "FORMATEDTEXT" && !this.stepped) this.stepped = this.stepTextList(n, command);
    if (n.kind === "QUESTTITLE" && !this.stepped) this.stepped = this.stepQuest(command);
    if (n.kind === "QUESTTEXT" && !this.stepped) this.stepped = this.stepQuestPage(command);
    const line = n.values("command").find((c) => c.split(",")[0].trim().toLowerCase() === command);
    const screen = this.screen;
    this.fire("ievnt_command", [command, n.name]);
    if (!line || this.screen !== screen || !this.open) return;
    for (const part of line.split(",").slice(1)) {
      const [verb, a, b] = part.trim().split(":");
      if (verb === "select") this.select(a);
      else if (verb === "event") this.fire(a);
      else if (verb === "com" && b) this.run(b, a.toLowerCase());
      if (!this.open) return;
    }
  }

  private stepScroll(n: UiNode, command: string): boolean {
    const by = command === "leftstep" || command === "speedleft" ? -1 : command === "rightstep" || command === "speedright" ? 1 : 0;
    if (!by) return false;
    const list = this.root.path(n.name, true)!;
    const size = toNumber(list.get("ListSize"));
    if (size > 0) list.set("current", (toNumber(list.get("current")) + by + size) % size);
    return true;
  }

  private listQuests(info: Obj): void {
    this.questTitles = [...info.children.entries()].map(([id, quest]) => ({
      title: this.questTexts.get(id.toLowerCase())?.title || id,
      complete: toNumber(quest.get("Complete")) !== 0,
    }));
    this.questRow = 0;
  }

  /** MSG_INTERFACE_INIT_QTEXT_SHOW. QuestInfo.<id>.Text lists its records, the newest first. */
  private showQuest(info: Obj, index: number): void {
    const [id, quest] = [...info.children.entries()][index] ?? [];
    if (!id || !quest) return;
    const records = this.questTexts.get(id.toLowerCase())?.texts;
    this.questPage = quest
      .get("Text")
      .split(",")
      .map((record) => records?.get(record.trim()) ?? "")
      .filter(Boolean)
      .join("\n\n");
    this.questPageDone = toNumber(quest.get("Complete")) !== 0;
    this.questScroll = 0;
  }

  private stepQuest(command: string): boolean {
    const by = { upstep: -1, speedup: -1, downstep: 1, speeddown: 1 }[command];
    if (command === "activate" || command === "click") {
      if (this.questTitles.length) this.fire("QuestActivate", [this.questRow]);
      return true;
    }
    if (!by) return false;
    this.questRow = Math.max(0, Math.min(this.questTitles.length - 1, this.questRow + by));
    return true;
  }

  private stepQuestPage(command: string): boolean {
    const by = { upstep: -1, speedup: -5, downstep: 1, speeddown: 5 }[command];
    if (!by) return false;
    this.questScroll = Math.max(0, this.questScroll + by);
    return true;
  }

  textList(name: string): TextList | undefined {
    return this.lists.get(name.toLowerCase());
  }

  /** How many rows of a list fit in its box. */
  listRows(n: UiNode): number {
    const [, top, , bottom] = (n.value("position") ?? "0,0,0,0").split(",").map(Number);
    return Math.max(1, Math.floor((bottom - top) / Number(n.value("linespace") ?? 32)));
  }

  private textListMessage(n: UiNode, message: number, arg: Value | undefined): void {
    const key = n.name.toLowerCase();
    const list = this.lists.get(key) ?? { groups: [], first: 0, sel: 0 };
    this.lists.set(key, list);
    const rows = this.listRows(n);
    if (message === 0) list.groups.push(toText(arg ?? ""));
    else if (message === 2) {
      // xi_formttext.cpp: the scroller goes through the rows, and the view follows the chosen one.
      this.chooseGroup(n, list, Math.floor(toNumber(arg ?? 0) * list.groups.length + 1e-6));
    } else if (arg instanceof Obj) {
      // The groups in view, each with the top of its row: the script counts them to place its icons.
      const space = Number(n.value("linespace") ?? 32);
      const up = Number(n.value("upoffset") ?? 0);
      for (let i = 0; i < rows && list.first + i < list.groups.length; i++) arg.set(`l${i}`, up + i * space);
    }
  }

  private textListChanged(n: UiNode, list: TextList): void {
    this.fire("evntUpdateFormtText", [n.name, list.first, 0]);
    this.fire("SetScrollerPos", [n.name, list.groups.length > 1 ? list.sel / (list.groups.length - 1) : 0]);
  }

  /** Chooses a row, and brings it into view. */
  private chooseGroup(n: UiNode, list: TextList, row: number): void {
    const rows = this.listRows(n);
    list.sel = Math.max(0, Math.min(list.groups.length - 1, row));
    if (list.sel < list.first) list.first = list.sel;
    else if (list.sel >= list.first + rows) list.first = list.sel - rows + 1;
    this.textListChanged(n, list);
  }

  /** Whether the mouse can reach a node, or a box over the screen keeps it off. */
  reachable(n: UiNode): boolean {
    return !this.locked || this.locked.has(n.name.toLowerCase());
  }

  /** The mouse over a row of a text list chooses it, as in the original. */
  hoverTextList(node: string, row: number): void {
    const n = this.node(node);
    const list = this.lists.get(node.toLowerCase());
    if (!n || !list || row < 0 || row >= this.listRows(n) || list.first + row >= list.groups.length) return;
    this.select(node);
    if (list.first + row !== list.sel) this.chooseGroup(n, list, list.first + row);
  }

  /** The wheel, which the original has no use for: the rows move and the one under the mouse stays chosen. */
  wheelTextList(node: string, by: number): void {
    const n = this.node(node);
    const list = this.lists.get(node.toLowerCase());
    if (!n || !list) return;
    const first = Math.max(0, Math.min(list.groups.length - this.listRows(n), list.first + by));
    if (first === list.first) return;
    list.sel += first - list.first;
    list.first = first;
    this.textListChanged(n, list);
  }

  private stepTextList(n: UiNode, command: string): boolean {
    const list = this.lists.get(n.name.toLowerCase());
    if (!list?.groups.length) return false;
    if (command === "activate" || command === "click") {
      this.fire("FormatedTextActivate", [n.name, list.sel]);
      return true;
    }
    const rows = this.listRows(n);
    const by = { upstep: -1, downstep: 1, speedup: -rows, speeddown: rows }[command];
    if (!by) return false;
    this.chooseGroup(n, list, list.sel + by);
    return true;
  }

  /** A click on a row of a text list: it is chosen and activated. */
  clickTextList(node: string, row: number): void {
    const list = this.lists.get(node.toLowerCase());
    const n = this.node(node);
    if (!n || !list || row < 0 || row >= this.listRows(n) || list.first + row >= list.groups.length) return;
    this.hoverTextList(node, row);
    this.command(node, "click");
  }

  /** A click on a scroller's track: the script is told where, and scrolls its list. */
  clickScroller(node: string, fraction: number): void {
    const at = Math.max(0, Math.min(1, fraction));
    this.fire("ScrollPosChange", [at]);
    this.scrollers.set(node.toLowerCase(), at); // the roller stays under the mouse, between rows too
  }

  /** A click on a row of the quest list. */
  clickQuest(node: string, row: number): void {
    if (row < 0 || row >= this.questTitles.length) return;
    this.questRow = row;
    this.command(node, "click");
  }

  /** CXI_CHANGER: the highlight walks up and down its "place" list and stops at the ends. */
  private stepChanger(n: UiNode, command: string): boolean {
    const by = { upstep: -1, speedup: -1, downstep: 1, speeddown: 1 }[command];
    if (!by) return false;
    const list = this.root.path(n.name, true)!;
    const next = toNumber(list.get("current")) + by;
    if (next >= 0 && next < n.values("place").length) list.set("current", next);
    return true;
  }

  /** A click on one place of a CHANGER. */
  clickChanger(node: string, place: number): void {
    this.root.path(node, true)!.set("current", place);
    this.select(node);
    this.command(node, "click");
  }

  /** CXI_FOURIMAGE::CommandExecute: the 2x2 grid, wrapping, and only onto slots marked selected. */
  private stepFour(command: string): boolean {
    const by = { rightstep: 1, speedright: 1, leftstep: -1, speedleft: -1, upstep: -2, downstep: 2 }[command];
    if (!by) return false;
    const four = this.root.path("FourImage", true)!;
    const next = (toNumber(four.get("current")) + by + 8) % 4;
    if (toNumber(four.get(`pic${next + 1}.selected`))) four.set("current", next);
    return true;
  }

  /** A click on one slot of the grid. A second click on the current one activates it. */
  clickFour(node: string, slot: number): void {
    const four = this.root.path("FourImage", true)!;
    const again = toNumber(four.get("current")) === slot && this.current.toLowerCase() === node.toLowerCase();
    if (toNumber(four.get(`pic${slot + 1}.selected`))) four.set("current", slot);
    this.select(node);
    this.command(node, again ? "activate" : "click");
  }

  /**
   * CXI_SCROLLIMAGE::CommandExecute's mouse click: on the list already in use the middle picture
   * activates and a side picture scrolls to itself. slot is the picture's place from the middle.
   */
  clickScroll(node: string, slot: number | null): void {
    // The original wants one click to enter the shipyard's list and another to buy. Here one is enough.
    const shipyard = node.toLowerCase() === "scrollitems" && !!this.node("SHIPSLIST");
    const already = shipyard || this.current.toLowerCase() === node.toLowerCase();
    this.helpOverride = "";
    this.command(node, "click");
    if (!already || slot === null || !this.open) return;
    this.frame(); // ProcessFrame reads the list before the script can act on it
    if (slot !== 0) {
      for (let i = 0; i < Math.abs(slot) && this.open; i++) this.command(node, slot > 0 ? "rightstep" : "leftstep");
      return;
    }
    this.command(node, "activate");
    // shipyard.c stays silent when the gold is short, which looks as if the click did nothing.
    if (shipyard && this.open && this.current.toLowerCase() === node.toLowerCase()) this.helpOverride = "Not enough gold for this ship";
  }

  /** The grid that replaces this list, if it has one and the list is on show. */
  grid(node: string): GridSpec | null {
    return this.node(node)?.use ? gridFor(this.iniName, node) : null;
  }

  private gridList(node: string): { size: number; current: number; list: Obj } {
    const list = this.root.path(node, true)!;
    return { list, size: toNumber(list.get("ListSize")), current: toNumber(list.get("current")) };
  }

  /** The first entry on show, kept round the selection however it moved. */
  gridTop(node: string): number {
    const spec = this.grid(node);
    if (!spec) return 0;
    const { size, current } = this.gridList(node);
    const key = node.toLowerCase();
    const first = keepInView(spec, this.gridFirst.get(key) ?? 0, current, size);
    this.gridFirst.set(key, first);
    return first;
  }

  /** The stock arrows and help line that the grid does without, as the patch's SetNodeUsing calls do. */
  hiddenByGrid(n: UiNode): boolean {
    const name = n.name.toLowerCase();
    if (!name.endsWith("scrollbutton") && name !== "contexthelp") return false;
    const specs = this.nodes.map((x) => this.grid(x.name)).filter((s) => s !== null);
    return name === "contexthelp" ? specs.some((s) => s.noHelp) : specs.length > 0;
  }

  /** PotcTradeUI, PotcShipUI and PotcCannonUI: a click selects, and on some screens a second one acts. */
  gridClick(node: string, index: number, shift = false): void {
    const spec = this.grid(node);
    if (!spec || index < 0) return;
    const { list, current } = this.gridList(node);
    const here = this.current.toLowerCase() === node.toLowerCase();
    const { act } = spec;
    if (act && "box" in act) return this.boxClick(act.box, index, shift);
    if (act && "button" in act && index === current) return this.command(act.button, "activate"); // only if it can be pressed
    if (act && !("button" in act) && here && index === current) {
      if ("event" in act) this.fire(act.event);
      else if ("command" in act) this.command(node, act.command);
      return;
    }
    list.set("current", index);
    if (act && !("button" in act)) this.select(node);
    this.frame(); // ProcessFrame reads the list, and fills the panels from it
  }

  /** The inventory. Back from its Equip button only moves the focus in the original, which reads as being stuck. */
  get itemsOpen(): boolean {
    return this.iniName.toLowerCase() === "items.ini";
  }

  /** True while a chest's screen is up. */
  get boxOpen(): boolean {
    return this.iniName.toLowerCase() === "itemsbox.ini";
  }

  private usable(button: string): boolean {
    const n = this.node(button);
    return !!n?.use && n.selectable;
  }

  /** PotcBoxPick: selects an entry the way itemsbox.c expects, leaving its buttons up to date. */
  private boxPick(side: "one" | "two", index: number): void {
    const node = side === "one" ? "ONE_ITEMSLIST" : "TWO_ITEMSLIST";
    this.root.path(node, true)!.set("current", index);
    this.vm.globals.set(side === "one" ? "ncurscroll1" : "ncurscroll2", index);
    this.select(node);
    this.vm.call("IGotoNewNode", [node]);
    this.vm.call("SetUpDownUsed");
  }

  /** PotcBoxUI's click: the whole stack across, or one with Shift. */
  private boxClick(side: "one" | "two", index: number, shift: boolean): void {
    this.boxPick(side, index);
    const [button, action] =
      side === "one"
        ? shift ? ["ONEDOWN_BUTTON", "GiveOneItem"] : ["ALLDOWN_BUTTON", "GiveItemsCollection"]
        : shift ? ["ONEUP_BUTTON", "TakeOneItem"] : ["ALLUP_BUTTON", "TakeItemsCollection"];
    if (this.usable(button)) this.vm.call(action);
    this.frame();
  }

  /** PotcTakeAll, from the end of the list so taking an entry does not move the ones still to come. */
  boxTakeAll(): void {
    const size = toNumber(this.root.get("two_itemslist.ListSize"));
    for (let i = size - 1; i >= 0; i--) {
      this.boxPick("two", i);
      if (this.usable("ALLUP_BUTTON")) this.vm.call("TakeItemsCollection");
    }
    if (toNumber(this.root.get("two_itemslist.ListSize")) > 0) this.boxPick("two", 0);
    this.frame();
  }

  /** E in a chest: everything, and with nothing left to take, out. What can't be taken must not trap the player. */
  boxUse(): void {
    const before = toNumber(this.root.get("two_itemslist.ListSize"));
    if (before > 0) this.boxTakeAll();
    if (before === 0 || toNumber(this.root.get("two_itemslist.ListSize")) === before) this.fire("exitCancel");
  }

  /** Right click on a tile: the item's description, and again to go back. */
  boxInfo(side: "one" | "two", index: number): void {
    const info = toNumber(this.vm.defines.get("item_mode_info") as Value);
    if (toNumber(this.vm.globals.get("olditemmode") as Value) === info) {
      this.vm.call("SetItemMode", [toNumber(this.vm.defines.get("item_mode_swap") as Value)]);
      this.boxPick(side === "one" ? "one" : "two", Math.max(index, 0));
      return;
    }
    if (index < 0) return;
    this.boxPick(side, index);
    this.vm.call("SetItemMode", [info]);
    this.vm.call("SetDescribeText");
    this.select("DESCRIBEWINDOW");
  }

  gridWheel(node: string, delta: number): void {
    const spec = this.grid(node);
    if (!spec) return;
    const { list, size, current } = this.gridList(node);
    if (size <= 0) return;
    const moved = wheelGrid(spec, this.gridTop(node), current, size, delta);
    this.gridFirst.set(node.toLowerCase(), moved.first);
    list.set("current", moved.current);
    this.frame();
  }

  /** CXI_CONTEXTHELP: the line for the current node, or the screen's default. */
  helpKey(help: UiNode): string {
    if (this.helpOverride) return this.helpOverride;
    const line = help.values("helpstr").find((l) => l.split(",")[0].trim().toLowerCase() === this.current.toLowerCase());
    return (line?.split(",")[1] ?? help.value("defhelp") ?? "").trim();
  }

  /** The string a script set for a CreateString entry. */
  stringText(s: UiString): string {
    return this.root.get(`strings.${s.name}`);
  }
}

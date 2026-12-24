import type { Expr, Stmt } from "../script/ast";
import { parseScript } from "../script/parser";
import type { Obj } from "../script/vm";
import { gameText } from "./vfs";

/** Everyone the scripts put in a location, read from PROGRAM/Characters/init. */
export interface PersonDef {
  id: string;
  name: string;
  model: string;
  /** The .ani file: characters_init.c picks it from the character's sex. */
  animation: string;
  location: string;
  group: string;
  locator: string;
  /** From LAi_Set<Type>Type: Citizen, Guardian, Merchant, Sit and so on. */
  type: string;
  blade: string | null;
  gun: string | null;
  loginFrom: number;
  loginTo: number;
  hp: number;
  maxHp: number;
  fencing: number;
  /** Every attribute the script set, for the dialog scripts to read. */
  attrs: Map<string, string>;
}

type Fields = Map<string, string>;

const DEFAULT_HP = 40; // LAI_DEFAULT_HP

function value(e: Expr, defines: Map<string, string>): string | null {
  switch (e.t) {
    case "string":
      return e.value;
    case "int":
    case "float":
      return String(e.value);
    case "name":
      return defines.get(e.name) ?? null;
    default:
      return null;
  }
}

function fieldPath(e: Expr): string | null {
  if (e.t === "name") return e.name === "ch" ? "" : null;
  if (e.t !== "attr") return null;
  const base = fieldPath(e.target);
  if (base === null) return null;
  return base ? `${base}.${e.name.toLowerCase()}` : e.name.toLowerCase();
}

const numberArg = (e: Expr | undefined): number | null =>
  e && (e.t === "float" || e.t === "int") ? e.value : null;

/** Walks a Create...Characters function, starting a record at each makeref(ch, Characters[n]). */
function collect(body: Stmt[], defines: Map<string, string>, out: Fields[]): void {
  let current: Fields | null = null;
  const visit = (s: Stmt): void => {
    if (s.t === "block") s.body.forEach(visit);
    else if (s.t === "if") {
      visit(s.then);
      if (s.otherwise) visit(s.otherwise);
    } else if (s.t === "expr") {
      const e = s.expr;
      if (e.t === "call") {
        if (e.name.toLowerCase() === "makeref" && e.args[0]?.t === "name" && e.args[0].name === "ch") {
          current = new Map();
          out.push(current);
        } else if (current) {
          const type = /^LAi_Set(\w+)Type$/.exec(e.name);
          if (type) current.set("$type", type[1]);
          if (e.name === "LAi_SetHP") {
            const cur = numberArg(e.args[1]);
            const max = numberArg(e.args[2]);
            if (cur !== null && max !== null) current.set("$hp", `${cur},${max}`);
          }
          if (e.name === "LAi_SetLoginTime") {
            const from = numberArg(e.args[1]);
            const to = numberArg(e.args[2]);
            if (from !== null && to !== null) current.set("$login", `${from},${to}`);
          }
        }
      } else if (e.t === "assign" && current) {
        const path = fieldPath(e.target);
        const v = value(e.value, defines);
        if (path && v !== null) current.set(path, v);
      }
    }
  };
  body.forEach(visit);
}

function toPerson(f: Fields): PersonDef | null {
  const location = f.get("location");
  const model = f.get("model");
  if (!model || model === "none") return null; // someone at location "none" is waiting for a quest to place them
  // characters_init.c: every character starts with LAi_SetLoginTime(ch, 6.0, 21.98333), so the town's people are out by day only.
  const [loginFrom, loginTo] = (f.get("$login") ?? "6,21.98333").split(",").map(Number);
  const [hp, maxHp] = (f.get("$hp") ?? `${DEFAULT_HP},${DEFAULT_HP}`).split(",").map(Number);
  const first = f.get("name") ?? "";
  const last = (f.get("lastname") ?? "").trim();
  return {
    id: f.get("id") ?? `${first} ${last}`,
    name: `${first} ${last}`.trim(),
    model,
    animation: f.get("sex") === "woman" ? "towngirl" : "man",
    location: location ?? "none",
    group: f.get("location.group") ?? "goto",
    locator: f.get("location.locator") ?? "",
    type: f.get("$type") ?? "Stay",
    blade: f.get("equip.blade") ?? null,
    gun: f.get("equip.gun") ?? null,
    loginFrom,
    loginTo,
    hp,
    maxHp,
    fencing: Number(f.get("skill.fencing") ?? 1),
    attrs: new Map([...f].filter(([k]) => !k.startsWith("$"))),
  };
}

/**
 * Whether a character is out at this hour. A window past midnight wraps, as night watchmen's do. The live sheet has the
 * say when there is one: quests change the hours, and LAi_RemoveLoginTime (Danielle, the governors) takes them away, which
 * leaves someone out at any hour (LAi_CharacterLogin).
 */
export function isOnDuty(person: PersonDef, hour: number, sheet?: Pick<Obj, "has" | "get">): boolean {
  let { loginFrom: a, loginTo: b } = person;
  if (sheet) {
    if (!sheet.has("location.stime") || !sheet.has("location.etime")) return true;
    a = Number(sheet.get("location.stime"));
    b = Number(sheet.get("location.etime"));
  }
  return a <= b ? hour >= a && hour <= b : hour >= a || hour <= b;
}

export function parsePeople(files: { name: string; source: string }[], itemsHeader: string): PersonDef[] {
  const defines = new Map<string, string>();
  for (const d of parseScript(itemsHeader, "items.h").defines) {
    if (d.value.t === "string") defines.set(d.name, d.value.value);
  }
  const people: PersonDef[] = [];
  for (const { name, source } of files) {
    for (const fn of parseScript(source, name).functions) {
      if (!fn.body) continue;
      const records: Fields[] = [];
      collect(fn.body, defines, records);
      for (const record of records) {
        const person = toPerson(record);
        if (person) people.push(person);
      }
    }
  }
  return people;
}

export async function loadPeople(): Promise<PersonDef[]> {
  const [index, items] = await Promise.all([
    gameText("PROGRAM/Characters/characters_init.c"),
    gameText("PROGRAM/Items/items.h"),
  ]);
  if (!index || !items) return [];
  const includes = parseScript(index, "characters_init.c").includes.filter((i) => /init[\\/]/i.test(i));
  const files = await Promise.all(
    includes.map(async (name) => ({ name, source: (await gameText(`PROGRAM/${name}`)) ?? "" })),
  );
  return parsePeople(files, items);
}

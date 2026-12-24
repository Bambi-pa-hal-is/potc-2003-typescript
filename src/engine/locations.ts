import type { Expr, FunctionDecl, Stmt } from "../script/ast";
import { parseScript } from "../script/parser";
import type { Obj } from "../script/vm";
import { gameText } from "./vfs";

/** Script attribute tree. Names are case-insensitive, so keys are lowercased. */
export class Attr {
  value: string | null = null;
  readonly children = new Map<string, Attr>();
  /** Original spelling of each child, in insertion order. */
  readonly names: string[] = [];

  child(name: string): Attr {
    const key = name.toLowerCase();
    let c = this.children.get(key);
    if (!c) {
      c = new Attr();
      this.children.set(key, c);
      this.names.push(name);
    }
    return c;
  }

  get(path: string): Attr | undefined {
    let node: Attr | undefined = this;
    for (const part of path.split(".")) node = node?.children.get(part.toLowerCase());
    return node;
  }

  str(path: string): string | null {
    return this.get(path)?.value ?? null;
  }
}

export interface ReloadLink {
  name: string;
  go: string;
  emerge: string;
  label: string;
  /** locators_radius.reload for this locator: a boat offshore is reached from nine metres. */
  radius: number;
  /** autoreload: the door is taken the moment the player steps into its locator (chrCharacterEntryToLocator). */
  auto?: boolean;
}

export interface LocationDef {
  id: string;
  attrs: Attr;
  modelsPath: string;
  /** What the script says about each model beyond its name. */
  setups: Map<string, ModelSetup>;
  /** Under the sky: environment.weather. A town can have this with no sea. */
  outdoors: boolean;
  /** Next to the sea: environment.sea. */
  hasSea: boolean;
  models: string[];
  /** What LocationLoader shows by night: models.always and models.night. */
  nightModels: string[];
  /** models.back: what is seen through the windows, finished with Weathers[n].InsideBack. */
  back: string | null;
  locators: string | null;
  patch: string | null;
  nightPatch: string | null;
  grass: string | null;
  reloads: ReloadLink[];
}

/** The two #defines boarding.c names its fallback decks by, from LAi_boarding.c. */
const NAMED: Record<string, string> = {
  locinitbrd_defaultlocation: "ship default deck",
  locinitbrd_defaultlocation_fort: "fort default deck",
};

/** Literal value of an expression, or null when it needs game state the port does not run yet. */
function literal(e: Expr): string | null {
  switch (e.t) {
    case "string":
      return e.value;
    case "name":
      return NAMED[e.name.toLowerCase()] ?? null;
    case "int":
    case "float":
      return String(e.value);
    case "unary":
      if (e.op === "-") {
        const v = literal(e.expr);
        return v === null ? null : `-${v}`;
      }
      return null;
    case "binary": {
      if (e.op !== "+") return null;
      const a = literal(e.left);
      const b = literal(e.right);
      return a === null || b === null ? null : a + b;
    }
    default:
      return null;
  }
}

/** Resolves Locations[n].a.b to its path, or null for any other target. */
function locationPath(e: Expr): string[] | null {
  if (e.t === "attr") {
    const base = locationPath(e.target);
    return base && [...base, e.name];
  }
  if (e.t === "index" && e.target.t === "name" && e.target.name.toLowerCase() === "locations") return [];
  return null;
}

/**
 * Runs the data half of a LocationInit function: the Locations[n] assignments and the counter that
 * advances n. A stand-in until the script VM exists; it reads the real scripts, so nothing is hardcoded.
 */
function collect(fn: FunctionDecl, table: Attr[]): void {
  let current = new Attr();
  table.push(current);

  const visit = (s: Stmt): void => {
    switch (s.t) {
      case "block":
        s.body.forEach(visit);
        break;
      case "if":
        visit(s.then);
        if (s.otherwise) visit(s.otherwise);
        break;
      case "expr": {
        const e = s.expr;
        if (e.t === "update" && e.target.t === "name" && e.target.name === "n") {
          current = new Attr();
          table.push(current);
        }
        if (e.t !== "assign") break;
        if (e.target.t === "name" && e.target.name === "n") {
          current = new Attr();
          table.push(current);
          break;
        }
        const path = locationPath(e.target);
        const value = literal(e.value);
        if (!path || !path.length || value === null) break;
        let node = current;
        for (const part of path) node = node.child(part);
        node.value = value;
        break;
      }
    }
  };
  fn.body?.forEach(visit);
}

const NON_MODEL_KEYS = new Set(["locators", "grasspatch", "characterspatch", "jumppatch", "lights"]);

/** LocLoad_LoadModel's attributes for one model. */
export interface ModelSetup {
  tech: string;
  /** Draw order, when the script gives one. */
  level: number | null;
  /** uvslide: u0, v0, u1, v1 in texture widths per second. */
  slide: [number, number, number, number];
  reflection: number;
  foam: boolean;
  locator: { group: string; name: string } | null;
  rotate: [number, number, number] | null;
}

/**
 * A place's models as the scripts have them now, by day or by night (LocLoadModel over models.always, then the hour's):
 * quests put one in or take one away - the stone door of Labirint_3 until the idol is used, the pyre in Greenford.
 */
export function liveModels(live: Obj, night: boolean): { models: string[]; setups: Map<string, ModelSetup> } {
  const models: string[] = [];
  const setups = new Map<string, ModelSetup>();
  for (const group of ["models.always", night ? "models.night" : "models.day"]) {
    for (const [key, entry] of live.path(group, false)?.children ?? []) {
      if (!entry.value || NON_MODEL_KEYS.has(key)) continue;
      models.push(entry.value);
      setups.set(entry.value, modelSetup({ str: (path) => (entry.has(path) ? entry.get(path) : null), get: (path) => entry.path(path, false) }));
    }
  }
  return { models, setups };
}

function modelSetup(entry: { str(path: string): string | null; get(path: string): unknown }): ModelSetup {
  const n = (key: string) => Number(entry.str(key)) || 0;
  const group = entry.str("locator.group");
  const name = entry.str("locator.name");
  const level = entry.str("level");
  return {
    tech: entry.str("tech") ?? "",
    level: level ? Number(level) : null,
    slide: [n("uvslide.u0"), n("uvslide.v0"), n("uvslide.u1"), n("uvslide.v1")],
    reflection: n("reflection"),
    foam: entry.str("foam") === "1",
    locator: group && name ? { group, name } : null,
    rotate: entry.get("rotate") ? [n("rotate.x"), n("rotate.y"), n("rotate.z")] : null,
  };
}

function toDefinition(attrs: Attr): LocationDef | null {
  const id = attrs.str("id");
  const modelsPath = attrs.str("filespath.models");
  if (!id || !modelsPath) return null;

  const setups = new Map<string, ModelSetup>();
  const read = (groups: string[]) => {
    const models: string[] = [];
    for (const group of groups) {
      const node = attrs.get(group);
      if (!node) continue;
      for (const name of node.names) {
        const entry = node.children.get(name.toLowerCase());
        if (!entry?.value || NON_MODEL_KEYS.has(name.toLowerCase())) continue;
        models.push(entry.value);
        setups.set(entry.value, modelSetup(entry));
      }
    }
    return models;
  };
  const models = read(["models.always", "models.day"]);
  const nightModels = read(["models.always", "models.night"]);

  const reloads: ReloadLink[] = [];
  const reload = attrs.get("reload");
  if (reload) {
    for (const entry of reload.children.values()) {
      const name = entry.str("name");
      const go = entry.str("go");
      if (name && go) {
        const radius = Number(attrs.str(`locators_radius.reload.${name}`)) || 1;
        reloads.push({ name, go, emerge: entry.str("emerge") ?? "", label: entry.str("label") ?? go, radius });
      }
    }
  }

  return {
    id,
    attrs,
    modelsPath: modelsPath.replace(/\\/g, "/"),
    outdoors: attrs.str("environment.weather") === "true",
    hasSea: attrs.str("environment.sea") === "true",
    models,
    nightModels,
    back: attrs.str("models.back")?.replace(/\\/g, "/") ?? null,
    setups,
    locators: attrs.str("models.always.locators"),
    patch: attrs.str("models.day.charactersPatch") ?? attrs.str("models.always.charactersPatch"),
    nightPatch: attrs.str("models.night.charactersPatch"),
    grass: attrs.str("models.always.grassPatch"),
    reloads,
  };
}

export function parseLocations(files: { name: string; source: string }[]): Map<string, LocationDef> {
  const out = new Map<string, LocationDef>();
  for (const { name, source } of files) {
    const script = parseScript(source, name);
    for (const fn of script.functions) {
      if (!/^LocationInit/i.test(fn.name) || !fn.body) continue;
      const table: Attr[] = [];
      collect(fn, table);
      for (const attrs of table) {
        const def = toDefinition(attrs);
        if (def) out.set(def.id.toLowerCase(), def);
      }
    }
  }
  return out;
}

export async function loadLocationTable(): Promise<Map<string, LocationDef>> {
  const index = await gameText("PROGRAM/Locations/locations_init.c");
  if (!index) throw new Error("PROGRAM/Locations/locations_init.c not found: is the game folder set?");
  const includes = parseScript(index, "locations_init.c").includes.filter((i) => /init[\\/]/i.test(i));
  const files = await Promise.all(
    includes.map(async (name) => ({ name, source: (await gameText(`PROGRAM/${name}`)) ?? "" })),
  );
  return parseLocations(files);
}

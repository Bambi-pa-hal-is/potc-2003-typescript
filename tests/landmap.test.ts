import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DialogSession } from "../src/engine/dialog";
import { islandKey, landing, nextDoors, onPicture, WORLD, type MapDoor, type MapIndex } from "../src/engine/landmap";
import { currentObjective, OBJECTIVE_TARGETS } from "../src/engine/objectives";
import { restoreObj, type SavedObj } from "../src/engine/savegame";
import { bootStory, location } from "../src/engine/story";
import { Obj } from "../src/script/vm";
import { Shops } from "../src/ui/shop";
import { STEPS } from "../tools/sbs/plan";

const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const ROOT = path.resolve(import.meta.dirname, "..");
const MAPS = path.join(ROOT, "maps", "index.json");
const CHECKPOINTS = path.join(ROOT, "sbs-checkpoints");

function find(root: string, file: string): string | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

describe("the map on M", () => {
  it("puts north at the top and east on the right", () => {
    const picture = { file: "", minX: -10, minZ: 20, width: 40, depth: 80, doors: {} };
    expect(onPicture(picture, -10, 100)).toEqual({ u: 0, v: 0 });
    expect(onPicture(picture, 30, 20)).toEqual({ u: 1, v: 1 });
  });

  const door = (go: string, open = true, sea = false): MapDoor => ({ name: `to_${go}`, go, label: go, open, sea });
  const world: Record<string, MapDoor[]> = {
    tavern: [door("Town")],
    town: [door("Tavern"), door("Port"), door("Shop", false)],
    port: [door("Town"), door("Oxbay", true, true)],
    shop: [door("Town")],
  };
  const way = (from: string, to: string) => nextDoors((id) => world[id.toLowerCase()] ?? [], from, to).map((d) => d.go);

  it("points to the first door on the way", () => {
    expect(way("Tavern", "Port")).toEqual(["Town"]);
    expect(way("Town", "Tavern")).toEqual(["Tavern"]);
    expect(way("Town", "Town")).toEqual([]);
  });

  it("knows the coast a place lies behind", () => {
    const doorsOf = (id: string) => world[id] ?? [];
    expect(landing(doorsOf, "Shop")).toEqual({ island: "Oxbay", at: "port" });
    expect(landing(doorsOf, "nowhere")).toBeNull();
  });

  it("goes to sea for another island or its own waters", () => {
    expect(way("Town", "Redmond_port")).toEqual(["Port"]);
    expect(way("Port", "sea|oxbay")).toEqual(["Oxbay"]);
    expect(way("Port", "sea|")).toEqual(["Oxbay"]);
  });
});

describe("the next task", () => {
  let session: DialogSession;

  beforeAll(async () => {
    session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
    await session.init();
    const shops = new Shops(session, async (p) => find(GAME, p));
    await shops.init();
    await bootStory(session, shops.ui);
  }, 60000);

  it("names only places and people the game has", () => {
    const wrong = OBJECTIVE_TARGETS.filter(({ to, who }) => (!to.startsWith("sea|") && !location(session, to)) || (who && session.indexOf(who) < 0));
    expect(wrong).toEqual([]);
  });

  it("stays short", () => {
    for (const { text } of OBJECTIVE_TARGETS) expect(text.length, text).toBeLessThanOrEqual(110);
  });

  it.skipIf(!existsSync(MAPS))("has a picture of every location", () => {
    const index = JSON.parse(readFileSync(MAPS, "utf8")) as MapIndex;
    const table = (session.vm.globals.get("locations") as unknown as Obj[]).filter((l) => l instanceof Obj && !["", "none"].includes(l.get("id")));
    expect(table.length).toBeGreaterThan(250);
    const missing = table.map((l) => l.get("id")).filter((id) => {
      const picture = index.pictures[index.locations[id.toLowerCase()]];
      return !picture || !existsSync(path.join(ROOT, "maps", picture.file));
    });
    expect(missing).toEqual([]);
    const islands = (session.vm.globals.get("islands") as unknown as Obj[]).filter((i) => i.get("model"));
    expect(islands.length).toBe(8);
    const world = index.pictures[index.locations[WORLD]];
    for (const island of islands) {
      const picture = index.pictures[index.locations[islandKey(island.get("id")).toLowerCase()]];
      expect(world.doors[island.get("id").toLowerCase()], island.get("id")).toBeTruthy();
      for (const r of island.path("reload")!.children.values()) expect(picture.doors[r.get("name").toLowerCase()], r.get("label")).toBeTruthy();
    }
  });

  /** Where the way of a step leads first, when the side-by-side run goes there at once or takes another way round. */
  const DETOURS: Record<number, string> = {
    1: "sea|Oxbay",
    2: "sea|Oxbay", // the tutorial's end
    14: "sea|Oxbay", // the bay is reached by sea
    20: "sea|Redmond",
    25: "QC_town", // the run asks in Isla Muelle instead
    27: "Conceicao_town", // the messenger brings you to Machado
    33: "Pirate_Fort", // the way to his house
    45: "sea|", // he may be off either island
    48: "Oxbay_Lighthouse", // through the canyon
    51: "sea|Redmond",
    57: "sea|", // the storm takes the ship to Douwesen
    62: "Oxbay_Lighthouse", // her plan comes before the sea
    64: "Fake_Greenford_town",
    70: "Labirint_1", // through the temple
  };

  it.skipIf(!existsSync(CHECKPOINTS))("is the step the side-by-side run stood before", () => {
    const wrong: string[] = [];
    let seen = 0;
    STEPS.forEach((step, i) => {
      const file = path.join(CHECKPOINTS, `step-${String(i + 1).padStart(2, "0")}`, "port.json");
      if (!existsSync(file)) return;
      seen++;
      const saved = JSON.parse(readFileSync(file, "utf8")) as { world: { location: string }; script: Record<string, SavedObj[]> };
      const table = (name: string) =>
        Object.values(saved.script[name]).map((s) => {
          const o = new Obj();
          restoreObj(o, s);
          return o;
        });
      const people = table("characters");
      const places = table("locations");
      const byId = (list: Obj[], id: string) => list.find((o) => o.get("id").toLowerCase() === id.toLowerCase());
      const { to } = currentObjective({
        player: people.find((c) => c.has("QuestInfo"))!,
        here: saved.world.location,
        locationOf: (id) => byId(people, id)?.get("location") ?? "",
        dead: (id) => Number(byId(people, id)?.get("chr_ai.hp") || 1) <= 0,
        door: (from, go) =>
          [...(byId(places, from)?.path("reload", false)?.children.values() ?? [])].some((d) => d.get("go").toLowerCase() === go.toLowerCase() && !(Number(d.get("disable")) > 0)),
      });
      // The talk of a step may have been the last thing played before its checkpoint: then the next step's place is right.
      const right = [step.location, STEPS[i + 1]?.location, DETOURS[i + 1]].map((l) => l?.toLowerCase());
      if (!right.includes(to.toLowerCase())) wrong.push(`step ${i + 1} (${step.location}): ${to}`);
    });
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(0);
  });
});

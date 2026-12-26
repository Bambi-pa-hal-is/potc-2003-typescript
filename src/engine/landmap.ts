import type { Objective } from "./objectives";

/** The map on M: which part of a location its picture shows, and the way to go next. Pictures: tools/render-maps.ts. */

export interface MapPicture {
  file: string;
  /** The corner with the lowest game x and z, and how many metres the picture covers. z runs up the picture. */
  minX: number;
  minZ: number;
  width: number;
  depth: number;
  /** The reload locators by lower case name, or on the world the islands by id: x and z. */
  doors: Record<string, [number, number]>;
}

export interface MapIndex {
  /** Location id in lower case, `island|oxbay` or `world` to its picture's name. */
  locations: Record<string, string>;
  pictures: Record<string, MapPicture>;
}

/** The map of the whole world, and of one island. Every other map is a location's, by its id. */
export const WORLD = "world";
export const islandKey = (island: string) => `island|${island}`;

/** Rooms, caves and decks have something overhead. A few houses are marked as outdoors, so the folder decides. */
export const indoors = (modelsPath: string) => /inside|decks|labirint|alcove/i.test(modelsPath);

/** Where a point of the game lies on a picture, from the top left, as parts of its size. */
export function onPicture(p: MapPicture, x: number, z: number): { u: number; v: number } {
  return { u: (x - p.minX) / p.width, v: 1 - (z - p.minZ) / p.depth };
}

export interface MapDoor {
  /** Reload locator. */
  name: string;
  /** A location id, or an island's for the door to its sea. */
  go: string;
  label: string;
  open: boolean;
  sea: boolean;
  /** On the world map: how much of it counts as this island, in the map's units. */
  radius?: number;
}

/** What the map shows of the game right now. */
export interface LandMapState {
  id: string;
  x: number;
  z: number;
  yaw: number;
  objective: Objective;
  /** Where the person to see stands, when they are here. */
  goal: { x: number; z: number } | null;
}

/** Another player, for the maps. With neither a spot nor a door they are somewhere this map does not show. */
export interface MapFriend {
  name: string;
  colour: string;
  /** In a word or two, for the list. */
  where: string;
  spot?: { x: number; z: number; yaw: number };
  /** The reload locator they are behind. */
  door?: string;
}

/** The nearest place, starting with `from` itself, that `found` says yes to. Shut doors count: this is where things lie. */
export function nearest<T>(doorsOf: (id: string) => MapDoor[], from: string, found: (id: string, doors: MapDoor[]) => T | null): T | null {
  const queue = [from.toLowerCase()];
  const seen = new Set(queue);
  for (const id of queue) {
    const doors = doorsOf(id);
    const hit = found(id, doors);
    if (hit !== null) return hit;
    for (const { sea, go } of doors) {
      if (sea || seen.has(go.toLowerCase())) continue;
      seen.add(go.toLowerCase());
      queue.push(go.toLowerCase());
    }
  }
  return null;
}

/** The island a place is on, and the place on its coast nearest to it. */
export function landing(doorsOf: (id: string) => MapDoor[], from: string): { island: string; at: string } | null {
  return nearest(doorsOf, from, (at, doors) => {
    const sea = doors.find((d) => d.sea);
    return sea ? { island: sea.go, at } : null;
  });
}

/**
 * The doors to take first from `from` towards `to`: a location, or `sea|Island` (`sea|` for any). By land
 * when there is a way, else by the nearest door to the sea. Doors that are shut now are used only if there is no other way, as many open by day.
 */
export function nextDoors(doorsOf: (id: string) => MapDoor[], from: string, to: string): MapDoor[] {
  const goal = to.toLowerCase();
  const start = from.toLowerCase();
  if (start === goal) return [];
  const search = (arrived: (door: MapDoor) => boolean, shut: boolean): string | null => {
    const seen = new Set([start]);
    let edge: { at: string; first: string | null }[] = [{ at: start, first: null }];
    while (edge.length) {
      const next: typeof edge = [];
      for (const { at, first } of edge) {
        for (const door of doorsOf(at)) {
          if (!door.open && !shut) continue;
          const go = door.go.toLowerCase();
          if (arrived(door)) return first ?? go;
          if (door.sea || seen.has(go)) continue;
          seen.add(go);
          next.push({ at: go, first: first ?? go });
        }
      }
      edge = next;
    }
    return null;
  };
  const there = (door: MapDoor) => (door.sea ? goal === "sea|" || `sea|${door.go}`.toLowerCase() === goal : door.go.toLowerCase() === goal);
  const sea = (door: MapDoor) => door.sea;
  const first = search(there, false) ?? search(sea, false) ?? search(there, true) ?? search(sea, true);
  return first === null ? [] : doorsOf(start).filter((d) => d.go.toLowerCase() === first);
}

/**
 * What captains know of an island, from ISLAND.dll: the depth map and the points of RESOURCE/foam/islands/*.ini,
 * which AIFlowGraph.h joins into routes round the land.
 */

export interface SeaPoint {
  x: number;
  z: number;
}

/** The land's own model, as island_trace asks it: how much of the line is clear, 1 for all of it. */
export type LandTrace = (from: SeaPoint, to: SeaPoint) => number;

export interface DepthMap {
  data: Uint8Array;
  width: number;
  /** Middle and full size of the water it covers. */
  x: number;
  z: number;
  sizeX: number;
  sizeZ: number;
}

export interface LandBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface GraphPoint extends SeaPoint {
  links: number[];
}

const OFF_THE_MAP = -50;
/** GetMovePoint looks at this many of the points nearest each end. */
const NEAREST = 8;
/** A point nearer than this counts as reached. */
const REACHED = 80;

/** [GraphPoints]: pntN = x,z,count, then count edges, each the numbers of its two ends. */
export function parseGraph(ini: string): GraphPoint[] {
  const points: GraphPoint[] = [];
  const edges: [number, number][] = [];
  for (let i = 0; ; i++) {
    const line = ini.match(new RegExp(`^\\s*pnt${i}\\s*=\\s*(.+)$`, "mi"))?.[1];
    if (!line) break;
    const [x, z, count, ...ends] = line.split(",").map(Number);
    points.push({ x, z, links: [] });
    for (let e = 0; e < count; e++) edges.push([ends[e * 2], ends[e * 2 + 1]]);
  }
  for (const [a, b] of edges) {
    if (!points[a] || !points[b] || a === b) continue;
    if (!points[a].links.includes(b)) points[a].links.push(b);
    if (!points[b].links.includes(a)) points[b].links.push(a);
  }
  return points;
}

/** AIGroup's first Execute: how far from where the other group logged in a pursuing group starts, at a random angle. */
const PURSUIT_DISTANCE = 100;

export function pursuitStart(near: SeaPoint, random = Math.random): SeaPoint {
  const angle = random() * Math.PI * 2;
  return { x: near.x + Math.sin(angle) * PURSUIT_DISTANCE, z: near.z + Math.cos(angle) * PURSUIT_DISTANCE };
}

/** AIShip::CheckStartPosition's margin to a ship's box, and the depth it wants under all of it. */
const BERTH_MARGIN = 30;
const BERTH_DEPTH = -14;

/**
 * Where a ship meant for this spot is put: there, or on the first free place of rings round it, sixteen to a ring and
 * each a ship's length farther out. Free is clear of the others by half of both lengths, and deep enough under her.
 */
export function startBerth(
  at: SeaPoint,
  ship: { length: number; width: number },
  others: readonly (SeaPoint & { length: number })[],
  depth: (x: number, z: number) => number,
): SeaPoint {
  const free = (p: SeaPoint): boolean => {
    if (others.some((o) => apart(p, o) < (ship.length + BERTH_MARGIN + o.length) / 2)) return false;
    const x = (ship.width + BERTH_MARGIN) / 2;
    const z = (ship.length + BERTH_MARGIN) / 2;
    for (let i = -1; i <= 1; i += 0.25) {
      for (let j = -1; j <= 1; j += 0.25) if (depth(p.x + x * i, p.z + z * j) > BERTH_DEPTH) return false;
    }
    return true;
  };
  if (free(at)) return at;
  for (let ring = 1; ring <= 200; ring++) {
    for (let step = 0; step < 16; step++) {
      const angle = (step * Math.PI) / 8;
      const p = { x: at.x + Math.sin(angle) * ring * ship.length, z: at.z + Math.cos(angle) * ring * ship.length };
      if (free(p)) return p;
    }
  }
  return at;
}

const apart = (a: SeaPoint, b: SeaPoint) => Math.hypot(a.x - b.x, a.z - b.z);

export class SeaChart {
  /** The way by the graph from every point to every other, in metres. */
  private readonly ways: Float64Array;

  constructor(
    readonly points: GraphPoint[],
    readonly box: LandBox,
    private readonly depths: DepthMap | null,
    readonly trace: LandTrace,
  ) {
    const n = points.length;
    this.ways = new Float64Array(n * n).fill(Infinity);
    points.forEach((p, i) => {
      this.ways[i * n + i] = 0;
      for (const j of p.links) this.ways[i * n + j] = apart(p, points[j]);
    });
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < n; i++) {
        const first = this.ways[i * n + k];
        if (first === Infinity) continue;
        for (let j = 0; j < n; j++) {
          const way = first + this.ways[k * n + j];
          if (way < this.ways[i * n + j]) this.ways[i * n + j] = way;
        }
      }
    }
  }

  /** Whether the island has a depth map. */
  get mapped(): boolean {
    return !!this.depths;
  }

  /** ISLAND::GetDepth: the sea bed's height, -50 off the map. */
  depth(x: number, z: number): number {
    const map = this.depths;
    if (!map) return OFF_THE_MAP;
    const u = Math.round(((x - map.x) / map.sizeX + 0.5) * map.width);
    const v = Math.round(((z - map.z) / map.sizeZ + 0.5) * map.width);
    if (u < 0 || v < 0 || u >= map.width || v >= map.width) return OFF_THE_MAP;
    const encoded = map.data[v * map.width + u];
    return encoded === 0 ? -20 : (2 - encoded) * (20 / 253);
  }

  /** ISLAND::GetMovePoint: straight there while no land is in the way, or else the first point of the shortest way round. */
  route(from: SeaPoint, to: SeaPoint): SeaPoint {
    const { box, points } = this;
    const past =
      (from.x <= box.minX && to.x <= box.minX) || (from.x >= box.maxX && to.x >= box.maxX) ||
      (from.z <= box.minZ && to.z <= box.minZ) || (from.z >= box.maxZ && to.z >= box.maxZ);
    if (past || this.trace(from, to) >= 1) return to;
    const nearest = (p: SeaPoint) =>
      points.map((point, i) => ({ i, far: apart(p, point) })).sort((a, b) => a.far - b.far).slice(0, NEAREST);
    const ends = nearest(to).filter((e) => this.trace(to, points[e.i]) >= 1);
    let best = Infinity;
    let found = to;
    for (const start of nearest(from)) {
      if (start.far < REACHED || this.trace(from, points[start.i]) < 1) continue;
      for (const end of ends) {
        const way = start.far + this.ways[start.i * points.length + end.i] + end.far;
        if (way >= best) continue;
        best = way;
        found = points[start.i];
      }
    }
    return found;
  }
}

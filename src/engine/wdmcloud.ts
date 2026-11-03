/**
 * WorldMap.dll's WdmStorm clouds (constructor at 0x10002490) and WdmCloud (0x10001a40, puffs built at 0x10002190,
 * moved at 0x10001b80): a storm floats 60 to 80 up and carries three clouds on cells of an 8 by 8 grid 160 across.
 * Each cloud is four to seven puffs of clouds.tga (one of its 2 by 2 pictures, 32 to 48 in size, turning slowly)
 * held loosely round their own centres: a puff close in is pushed out, one far out is pulled back and slowed,
 * and puffs next to each other push apart. One puff a frame takes its forces, for the time since its last turn.
 */

export const STORM_CLOUDS = 3;
const GRID = 8;
const GRID_SPAN = 160;

export interface CloudPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Where the puff is held, 0.8 to 1.2 times where it started. */
  cx: number;
  cy: number;
  cz: number;
  size: number;
  angle: number;
  spin: number;
  /** How hard it is pushed and pulled. */
  k: number;
  driftX: number;
  driftZ: number;
  /** Time gathered since the puff last took its forces. */
  time: number;
  /** clouds.tga's picture, 0 to 3. */
  frame: number;
}

const signed = (v: number, random: () => number) => (random() < 0.5 ? -v : v);

export class WdmCloud {
  readonly puffs: CloudPuff[] = [];
  private turn = 0;

  constructor(
    /** The cloud's place in its storm. */
    readonly ox: number,
    readonly oy: number,
    readonly oz: number,
    private readonly random: () => number = Math.random,
  ) {
    const count = 4 + Math.floor(random() * 4);
    for (let i = 0; i < count; i++) {
      const x = signed(random(), random) * 20;
      const y = signed(random(), random) * 5;
      const z = signed(random(), random) * 20;
      const size = (8 + random() * 4) * 4;
      const frame = Math.floor(random() * 4);
      const spin = signed(random(), random) * 0.8;
      const k = (random() * 0.4 + 0.01) * 5;
      const driftX = signed((random() + 0.1) * 0.0001, random);
      const driftZ = signed((random() + 0.1) * 0.0001, random);
      const hold = 0.8 + random() * 0.4;
      this.puffs.push({ x, y, z, vx: 0, vy: 0, vz: 0, cx: x * hold, cy: y * hold, cz: z * hold, size, angle: 0, spin, k, driftX, driftZ, time: 0, frame });
    }
  }

  /** 0x10001b80, dt in seconds, capped at one as the engine caps it; time runs at a tenth of it. */
  update(dt: number): void {
    const t = Math.min(dt, 1) * 0.1;
    const n = this.puffs.length;
    for (const p of this.puffs) {
      p.angle += t * p.spin;
      if (p.angle > Math.PI * 2) p.angle -= Math.PI * 2;
      if (p.angle < -Math.PI * 2) p.angle += Math.PI * 2;
      p.time += t;
      p.x += t * p.vx;
      p.y += t * p.vy;
      p.z += t * p.vz;
    }
    if (this.turn >= n) this.turn = 0;
    const i = this.turn++;
    const p = this.puffs[i];
    const time = p.time;
    p.time = 0;
    const r2 = p.x * p.x + p.y * p.y + p.z * p.z;
    if (r2 < 100) {
      const f = time * p.k;
      p.vx += (p.x - p.cx) * f + p.driftX;
      p.vy += (p.y - p.cy) * f;
      p.vz += (p.z - p.cz) * f + p.driftZ;
    } else {
      if (r2 > 250) {
        const f = time * p.k * 0.5;
        p.vx -= (p.x - p.cx) * f;
        p.vy -= (p.y - p.cy) * f;
        p.vz -= (p.z - p.cz) * f;
      }
      const damp = Math.min(1, time * 0.01);
      p.vx -= damp * p.vx;
      p.vy -= damp * p.vy;
      p.vz -= damp * p.vz;
    }
    for (const j of [(i - 1 + n) % n, (i + 1) % n]) {
      const o = this.puffs[j];
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1e-7 && d2 < 40) {
        const f = (0.8 / d2) * p.k * time;
        p.vx += dx * f;
        p.vz += dz * f;
      }
    }
  }
}

/** WdmStorm's clouds: three on distinct cells of the grid, each a little up or down. */
export function stormClouds(random: () => number = Math.random): WdmCloud[] {
  const taken = new Set<number>();
  const clouds: WdmCloud[] = [];
  for (let c = 0; c < STORM_CLOUDS; c++) {
    let gx: number;
    let gz: number;
    do {
      gx = Math.floor(random() * GRID);
      gz = Math.floor(random() * GRID);
    } while (taken.has(gz * GRID + gx));
    taken.add(gz * GRID + gx);
    const y = (0.5 - random()) * 10;
    clouds.push(new WdmCloud((0.5 - gx / (GRID - 1)) * GRID_SPAN, y, (0.5 - gz / (GRID - 1)) * GRID_SPAN, random));
  }
  return clouds;
}

/** WdmStorm's height over the sea: 60 to 80. */
export function stormHeight(random: () => number = Math.random): number {
  return 60 + random() * 20;
}

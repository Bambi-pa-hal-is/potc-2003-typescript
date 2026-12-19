/**
 * WorldMap.dll's WdmCloud (0x10001a40, puffs built at 0x10002190 and moved at 0x10001b80).
 * Each cloud is four to seven puffs of clouds.tga (one of its 2 by 2 pictures, 32 to 48 in size, turning slowly)
 * held loosely round their own centres: a puff close in is pushed out, one far out is pulled back and slowed,
 * and puffs next to each other push apart. One puff a frame takes its forces, for the time since its last turn.
 */

const GRID = 8;
const STORM_GRID_SPAN = 60;
export const STORM_CLOUD_HEIGHT = 30;
export const STORM_VIEW_MIN = 90;
export const STORM_VIEW_MAX = 180;
export const STORM_KILL_DISTANCE = 190;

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
  opacity: number;
  color: number;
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
    public ox: number,
    readonly oy: number,
    public oz: number,
    private readonly random: () => number = Math.random,
    private readonly opacityScale = 0.5,
    private readonly orbitSpeed = 0,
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
      this.puffs.push({ x, y, z, vx: 0, vy: 0, vz: 0, cx: x * hold, cy: y * hold, cz: z * hold, size, angle: 0, opacity: 1, color: 0xffffff, spin, k, driftX, driftZ, time: 0, frame });
    }
  }

  /** 0x10001b80, dt in seconds, capped at one as the engine caps it; time runs at a tenth of it. */
  update(dt: number, globalAlpha = 1): void {
    if (this.orbitSpeed) {
      const angle = this.orbitSpeed * dt;
      const x = this.ox;
      this.ox = x * Math.cos(angle) + this.oz * Math.sin(angle);
      this.oz = this.oz * Math.cos(angle) - x * Math.sin(angle);
    }
    const t = Math.min(dt, 1) * 0.1;
    const n = this.puffs.length;
    for (const p of this.puffs) {
      // 0x10001c52: the squared radius sets the diffuse alpha byte before the puff moves.
      const radiusSquared = p.x * p.x + p.y * p.y + p.z * p.z;
      p.opacity = Math.trunc(Math.max(40, Math.min(255, radiusSquared * 1.8)) * this.opacityScale * globalAlpha) / 255;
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

/** The storm subclass flashes a single puff rather than drawing a separate bolt. */
export class WdmStormCloud extends WdmCloud {
  private lightningWait = 0;
  private flashIndex = -1;
  private flashLife = 0;
  private flickerTime = 0;
  private darkColor = 0;

  constructor(x: number, y: number, z: number, orbitSpeed: number, private readonly roll = Math.random) {
    super(x, y, z, roll, 1, orbitSpeed);
    for (const puff of this.puffs) puff.color = stormCloudColor(roll);
  }

  override update(dt: number, globalAlpha = 1): void {
    super.update(dt, globalAlpha);
    // WdmStormCloud::Update at 0x1000fb90.
    if (this.flashIndex < 0) {
      this.lightningWait += dt * 0.001;
      if (this.roll() + 0.001 >= this.lightningWait) return;
      this.flashIndex = Math.floor(this.roll() * this.puffs.length);
      const puff = this.puffs[this.flashIndex];
      this.darkColor = puff.color;
      puff.color = 0xa0cfff;
      this.flashLife = 0.3;
      this.flickerTime = 0;
    }
    const puff = this.puffs[this.flashIndex];
    this.flickerTime += dt;
    if (this.flickerTime > 0.05) {
      puff.color = this.roll() < 0.5 ? this.darkColor : 0xa0cfff;
      this.flickerTime = 0;
    }
    this.flashLife -= dt;
    if (this.flashLife < 0) {
      puff.color = this.darkColor;
      this.flashIndex = -1;
      this.lightningWait = 0;
    }
  }
}

/** WdmStorm at 0x1000ec80: three to six dark clouds on distinct cells, rotating around the storm. */
export function stormClouds(random: () => number = Math.random): WdmCloud[] {
  const taken = new Set<number>();
  const clouds: WdmCloud[] = [];
  const count = 3 + Math.floor(random() * 4);
  const direction = signed(1, random);
  for (let c = 0; c < count; c++) {
    let gx: number;
    let gz: number;
    do {
      gx = Math.floor(random() * GRID);
      gz = Math.floor(random() * GRID);
    } while (taken.has(gz * GRID + gx));
    taken.add(gz * GRID + gx);
    const x = (0.5 - gx / (GRID - 1)) * STORM_GRID_SPAN;
    const z = (0.5 - gz / (GRID - 1)) * STORM_GRID_SPAN;
    const y = (0.5 - random()) * 5;
    const speed = direction * (0.2 + random() * 0.1) * (1.1 - Math.min(1, (x * x + z * z) / 1125));
    clouds.push(new WdmStormCloud(x, y, z, speed, random));
  }
  return clouds;
}

/** WdmStorm's camera-height and ship-distance visibility, independent of its lifetime fade. */
export function stormOpacity(cameraHeight: number, distance: number, lifeAlpha: number): number {
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return clamp((cameraHeight - STORM_CLOUD_HEIGHT - 10) * 0.01) *
    clamp((STORM_VIEW_MAX - distance) / (STORM_VIEW_MAX - STORM_VIEW_MIN)) * lifeAlpha;
}

/** 0x1000f9c0 varies each dark diffuse channel independently. */
export function stormCloudColor(random: () => number = Math.random): number {
  const channel = (base: number) => Math.trunc(base * (0.9 + 0.1 * random()));
  return (channel(80) << 16) | (channel(80) << 8) | channel(85);
}

/** The eight ordinary cloud groups built at 0x10002890 and moved at 0x10002a00. */
export class AmbientCloudField {
  readonly groups: { x: number; y: number; z: number; vx: number; vz: number; clouds: WdmCloud[] }[] = [];

  constructor(private readonly random = Math.random) {
    const cells = Array.from({ length: GRID * GRID }, (_, i) => i);
    for (let i = 0; i < 8; i++) {
      const cell = cells.splice(Math.floor(random() * cells.length), 1)[0];
      const localCells = Array.from({ length: GRID * GRID }, (_, i) => i);
      const clouds: WdmCloud[] = [];
      for (let j = 0; j < 3; j++) {
        const localCell = localCells.splice(Math.floor(random() * localCells.length), 1)[0];
        clouds.push(new WdmCloud((0.5 - (localCell % GRID) / 7) * 160, (0.5 - random()) * 10,
          (0.5 - Math.floor(localCell / GRID) / 7) * 160, random));
      }
      this.groups.push({
        x: (0.5 - (cell % GRID) / 7) * 2000, y: 60 + random() * 20,
        z: (0.5 - Math.floor(cell / GRID) / 7) * 2000,
        vx: signed(this.drift(), random), vz: signed(this.drift(), random), clouds,
      });
    }
  }

  private drift(): number { return 1.1 + this.random() * 2.7; }

  update(dt: number, cameraHeight: number): void {
    const push = this.groups.map(() => ({ x: 0, z: 0 }));
    for (const [i, group] of this.groups.entries()) {
      for (let j = i + 1; j < this.groups.length; j++) {
        const other = this.groups[j];
        const dx = group.x - other.x;
        const dz = group.z - other.z;
        const distanceSquared = dx * dx + dz * dz;
        if (distanceSquared <= 0 || distanceSquared >= 22500) continue;
        const force = 22500 / distanceSquared;
        push[i].x += dx * force;
        push[i].z += dz * force;
        push[j].x -= dx * force;
        push[j].z -= dz * force;
      }
    }
    for (const [i, group] of this.groups.entries()) {
      const { x, z } = push[i];
      const scale = 3.8 / Math.max(3.8, Math.hypot(x, z));
      group.x += (group.vx + x * scale) * dt;
      group.z += (group.vz + z * scale) * dt;
      if (Math.abs(group.x) > 1000) group.vx = -Math.sign(group.x) * this.drift();
      if (Math.abs(group.z) > 1000) group.vz = -Math.sign(group.z) * this.drift();
      const alpha = Math.max(0, Math.min(1, (cameraHeight - group.y - 10) * 0.01));
      for (const cloud of group.clouds) cloud.update(dt, alpha);
    }
  }
}

import * as THREE from "three";

/**
 * animals.dll's TButterflies and TButterfly (storm-engine's t_butterfly.cpp), with animals.ini's 30: in the jungle,
 * butterflies rest on the ground, take off and flutter about near the eye for up to twenty seconds, turning back
 * from walls, and settle again. Each is two wings of butter.tga, one of its 4 by 4 pictures, flapping about the body.
 */

const MAX_ACTIVITY_TIME = 20; // seconds, from MAX_ACTIVITY_TIME's 20000 ms
const MAX_WAIT_TIME = 20;
const VELOCITY = 1.1; // m/s
const MIN_Y_DELTA = 0.05;
const MIN_ACTIVITY = 0.4;
const RISE_IMPROBABILITY = 6;
const FALL_IMPROBABILITY = 10;
const MAX_DISPLACE_TIME = 0.3;
const DISPLACE_SPEED = 10;
const MAX_REMOTE_DISTANCE = 10;
const MAX_HEIGHT = 4;
const MODEL_SIDE = 0.05;
const WINGS_TIME_K = 30;
const SINGLE_SIZE = 0.25;
export const BUTTERFLY_COUNT = 30; // animals.ini's [butterflies] count

const randCentered = (r: number, random: () => number) => r * (random() - 0.5) * 2;
const randUpper = (r: number, random: () => number) => r * (0.5 + random() * 0.5);
const flat = (x: number, z: number) => {
  const l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
};

export interface Butterfly {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  dx: number;
  dz: number;
  nextDisplace: number;
  active: boolean;
  activeTime: number;
  fullActiveTime: number;
  waitTime: number;
  /** The wings' beat, 0 to pi. */
  wings: number;
  minY: number;
  tu: number;
  tv: number;
}

export class ButterflyFlight {
  readonly flock: Butterfly[] = [];

  constructor(
    centerX: number,
    centerY: number,
    centerZ: number,
    count = BUTTERFLY_COUNT,
    radius = 100,
    private readonly random: () => number = Math.random,
  ) {
    for (let i = 0; i < count; i++) {
      const v = flat(randCentered(1, random), randCentered(1, random));
      const d = flat(randCentered(1, random), randCentered(1, random));
      const active = random() < 0.5;
      const full = randUpper(MAX_ACTIVITY_TIME, random);
      this.flock.push({
        x: centerX + randCentered(radius, random),
        y: centerY + randCentered(radius, random),
        z: centerZ + randCentered(radius, random),
        vx: v.x,
        vz: v.z,
        dx: d.x,
        dz: d.z,
        nextDisplace: random() * MAX_DISPLACE_TIME,
        active,
        activeTime: active ? random() * full : 0,
        fullActiveTime: full,
        waitTime: active ? 0 : random() * MAX_WAIT_TIME,
        wings: 0,
        minY: centerY,
        tu: SINGLE_SIZE * Math.floor(random() * 4),
        tv: SINGLE_SIZE * Math.floor(random() * 4),
      });
    }
  }

  /**
   * TButterfly::Calculate for each, with dt in seconds. ground gives the height under a point, or null; blocked
   * says whether a flight from one point to another runs into anything.
   */
  update(
    dt: number,
    eye: { x: number; y: number; z: number },
    ground: (x: number, z: number) => number | null,
    blocked: (x: number, y: number, z: number, tx: number, tz: number) => boolean,
  ): void {
    const { random } = this;
    for (const b of this.flock) {
      b.minY = ground(b.x, b.z) ?? b.minY;
      if (!b.active) {
        b.waitTime -= dt;
        if (b.waitTime < 0) {
          b.fullActiveTime = randUpper(MAX_ACTIVITY_TIME, random);
          b.activeTime = 0;
          b.waitTime = 0;
          b.active = true;
        }
        continue;
      }
      b.activeTime += dt;
      if (b.activeTime > b.fullActiveTime) {
        if (Math.abs(b.y - b.minY) < MIN_Y_DELTA) {
          b.y = b.minY;
          b.waitTime = random() * MAX_WAIT_TIME;
          b.active = false;
          continue;
        }
        if (b.y < b.minY) {
          b.activeTime = 0;
          b.y = b.minY;
        }
      }
      b.nextDisplace -= dt;
      if (b.nextDisplace < 0) {
        const d = flat(randCentered(1, random), randCentered(1, random));
        b.dx = d.x;
        b.dz = d.z;
        b.nextDisplace = random() * MAX_DISPLACE_TIME;
      }
      const push = random() * DISPLACE_SPEED * dt;
      const v = flat(b.vx + push * b.dx, b.vz + push * b.dz);
      b.vx = v.x;
      b.vz = v.z;
      const activity = Math.max(MIN_ACTIVITY, 1 - b.activeTime / b.fullActiveTime);
      const step = VELOCITY * dt;
      b.wings = (b.wings + activity * dt * WINGS_TIME_K) % Math.PI;
      const rise = Math.abs(step);
      if (b.activeTime < b.fullActiveTime || Math.abs(b.y - b.minY) > rise + MIN_Y_DELTA) {
        if (blocked(b.x, b.y, b.z, b.x + step * b.vx, b.z + step * b.vz)) {
          b.vx = -b.vx;
          b.vz = -b.vz;
        }
      }
      b.x += step * b.vx;
      b.z += step * b.vz;
      const up = activity > 0.5 ? Math.floor(random() * RISE_IMPROBABILITY) !== 1 : Math.floor(random() * FALL_IMPROBABILITY) === 1;
      b.y += up ? rise : -rise;
      // MAX_HEIGHT is over the ground here: the engine's fixed 4 m would keep them grounded on any hill.
      if (b.y > b.minY + MAX_HEIGHT) b.activeTime = b.fullActiveTime;
      if (b.y < b.minY) b.activeTime = 0;
      // Too far from the eye: back near it, as the engine moves them.
      if (Math.abs(b.x - eye.x) + Math.abs(b.z - eye.z) > 1.7 * MAX_REMOTE_DISTANCE) {
        b.x = eye.x + randCentered(MAX_REMOTE_DISTANCE, random);
        b.y = eye.y + randUpper(MAX_REMOTE_DISTANCE / 10, random);
        b.z = eye.z + randCentered(MAX_REMOTE_DISTANCE, random);
      }
    }
  }
}

/** TButterfly::Draw: each a body line and two wings of 0.1 m, the wings turned up and down by the beat. */
export class ButterflyMeshes {
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;

  constructor(
    private readonly flight: ButterflyFlight,
    texture: THREE.Texture,
  ) {
    const n = flight.flock.length;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(n * 6 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(n * 6 * 2);
    const index: number[] = [];
    flight.flock.forEach((b, i) => {
      const o = i * 6;
      const s = SINGLE_SIZE;
      uv.set([b.tu, b.tv + s, b.tu, b.tv, b.tu + s, b.tv + s, b.tu + s, b.tv, b.tu, b.tv + s, b.tu, b.tv], o * 2);
      index.push(o, o + 1, o + 3, o, o + 3, o + 2, o + 2, o + 3, o + 5, o + 2, o + 5, o + 4);
    });
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.5, fog: false }));
    this.mesh.frustumCulled = false;
  }

  update(): void {
    const p = this.position.array as Float32Array;
    const corners = [
      [-MODEL_SIDE, -MODEL_SIDE, -1],
      [-MODEL_SIDE, MODEL_SIDE, -1],
      [0, -MODEL_SIDE, 0],
      [0, MODEL_SIDE, 0],
      [MODEL_SIDE, -MODEL_SIDE, 1],
      [MODEL_SIDE, MODEL_SIDE, 1],
    ];
    this.flight.flock.forEach((b, i) => {
      // Vz is the heading, Vx across it; each wing turns about the heading by the beat.
      const zx = b.vx;
      const zz = b.vz;
      const xx = zz;
      const xz = -zx;
      corners.forEach(([cx, cz, wing], k) => {
        const a = wing * b.wings;
        const across = cx * Math.cos(a);
        const up = cx * Math.sin(a) * (wing ? 1 : 0);
        p.set([b.x + xx * across + zx * cz, b.y + Math.abs(up), b.z + xz * across + zz * cz], (i * 6 + k) * 3);
      });
    });
    this.position.needsUpdate = true;
  }
}

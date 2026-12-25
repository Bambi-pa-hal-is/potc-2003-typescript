import * as THREE from "three";
import { getTexture, loadStaticModel, type Lighting } from "./assets";
import { Character } from "./character";
import type { AfterSeaDepth } from "./shipfire";
import { depthCheck } from "./splash";

/** SeaCreatures.dll's sharks and periscope, and the fish schools of animals.dll. Places are the game's own: x east, z north. */

type Random = () => number;
interface V3 {
  x: number;
  y: number;
  z: number;
}

const zero = (): V3 => ({ x: 0, y: 0, z: 0 });
const clip = (v: V3, most: number) => {
  const l = Math.hypot(v.x, v.y, v.z);
  if (l > most) {
    v.x *= most / l;
    v.y *= most / l;
    v.z *= most / l;
  }
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** What a shark keeps clear of. */
export interface SharkShip {
  x: number;
  z: number;
  width: number;
  length: number;
}

const DEEP = -20;
/** Rings of rays round a shark: how many, how far out, and how hard land there pushes it off. */
const FEELERS = [
  { rays: 32, away: 5, push: 100 },
  { rays: 16, away: 30, push: 50 },
  { rays: 8, away: 50, push: 20 },
];
const FEEL_EVERY = 0.1; // the original feels every frame; ten times a second steers the same at 8 m/s

/**
 * Sharks.cpp: a point that wanders about the viewer as a flock does, and a body that swims after it no faster than it
 * can turn.
 */
export class Shark {
  /** The point it follows. */
  readonly pos = zero();
  private readonly vel = zero();
  readonly force = zero();
  private depth = 0;
  private depthTimer = 0;
  private readonly ease: number;
  private readonly wander = zero();
  private wanderTimer = 0;
  readonly steer = zero();
  readonly body = zero();
  yaw = 0;
  pitch = 0;
  roll = 0;
  private turn = 0;
  private rise = 0;
  speed = 6.5;
  /** No higher than this: a ship's hull is over it. */
  ceiling = 0.01;
  /** Where it is drawn: the body, kept under the waves and the hulls. */
  y = 0;
  /** Swimming the way it wants to go. */
  onCourse = false;
  phase = 0;
  clip = "stand";
  private clipTimer = 0;
  private jumpTimer: number;
  private feelTimer = 0;
  private readonly land = zero();

  constructor(x: number, z: number, private readonly random: Random = Math.random) {
    this.ease = 0.007 + random() * 0.008;
    this.jumpTimer = 10 + random() * 30;
    this.place(x, z);
  }

  /** 40 to 200 m off, at any depth. */
  place(x: number, z: number): void {
    const { random, pos } = this;
    const r = (random() * 1.6 + 0.4) * 100;
    const a = random() * Math.PI * 2;
    pos.x = x + Math.cos(a) * r;
    pos.z = z + Math.sin(a) * r;
    pos.y = random() * 20 + DEEP;
    Object.assign(this.body, pos);
    this.yaw = random() * Math.PI * 2;
  }

  update(dt: number, eye: { x: number; z: number }, surface: (x: number, z: number) => number, land: ((x: number, z: number) => boolean) | null): void {
    const { random, pos, vel, force, wander, steer, body } = this;
    clip(force, 40);
    this.wanderTimer -= dt;
    if (this.wanderTimer < 0) {
      const r = random() * 10;
      const a = random() * Math.PI * 2;
      wander.x = Math.sin(a) * r;
      wander.z = Math.cos(a) * r;
      this.wanderTimer = random() * 10 + 1;
    }
    force.x += wander.x;
    force.z += wander.z;
    // Toward the viewer, but not nearer than ten metres.
    const dx = eye.x - pos.x;
    const dz = eye.z - pos.z;
    const side = dx * dx + dz * dz < 100 ? -0.1 : 0.1;
    force.x += dx * side;
    force.z += dz * side;
    force.y += (this.depth - pos.y) * 0.4;

    vel.x += this.ease * force.x * dt;
    vel.y += this.ease * force.y * dt;
    vel.z += this.ease * force.z * dt;
    clip(vel, 8.1);
    pos.x += vel.x * dt;
    pos.y = clamp(pos.y + vel.y * dt, DEEP, 0.1);
    pos.z += vel.z * dt;
    this.depthTimer -= dt;
    if (this.depthTimer <= 0) {
      this.depth = (1 - random() * random()) * 20.01 + DEEP;
      this.depthTimer = random() * 10 + 5;
    }

    const to = { x: pos.x - body.x, y: pos.y - body.y, z: pos.z - body.z };
    clip(to, 1);
    clip(steer, 10);
    steer.x += to.x;
    steer.y += to.y;
    steer.z += to.z;
    if (land) this.feel(dt, land);

    this.swim(dt);
    this.y = Math.min(body.y, surface(body.x, body.z), this.ceiling);
    if (this.y > -3) {
      const k = 1 - (Math.min(0, this.y) + 3) / 3;
      this.pitch *= k * k;
    }
    this.clipTimer -= dt;
    this.jumpTimer -= dt;
    this.phase = (this.phase + dt * this.speed * 0.2) % 1;
  }

  private feel(dt: number, land: (x: number, z: number) => boolean): void {
    this.feelTimer -= dt;
    if (this.feelTimer <= 0) {
      this.feelTimer = FEEL_EVERY;
      this.land.x = this.land.z = 0;
      for (const { rays, away, push } of FEELERS) {
        const off = zero();
        for (let i = 0; i < rays; i++) {
          const s = Math.sin((i * Math.PI * 2) / rays);
          const c = Math.cos((i * Math.PI * 2) / rays);
          if (!land(this.body.x + s * away, this.body.z + c * away)) continue;
          off.x -= s;
          off.z -= c;
        }
        clip(off, 1);
        this.land.x += off.x * push;
        this.land.z += off.z * push;
      }
    }
    this.steer.x += this.land.x;
    this.steer.z += this.land.z;
  }

  private swim(dt: number): void {
    const { steer, body } = this;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const l = Math.hypot(steer.x, steer.z);
    const fx = l > 0 ? steer.x / l : s;
    const fz = l > 0 ? steer.z / l : c;
    const along = s * fx + c * fz;
    this.turn = clamp(this.turn - (s * fz - c * fx) * dt * 0.4, -0.2, 0.2);
    this.yaw += this.turn * dt;
    this.roll = this.turn * -2;
    this.speed = clamp(this.speed + along * dt * 0.3, 5, 8);
    this.onCourse = along > 0;
    if (steer.y >= 0 || body.y <= DEEP) this.rise = Math.min(1, this.rise + dt * 0.1);
    else this.rise = Math.max(-1, this.rise - dt * 0.1);
    this.pitch = this.rise * -0.3;
    body.x += Math.sin(this.yaw) * this.speed * dt;
    body.y += this.rise * dt;
    body.z += Math.cos(this.yaw) * this.speed * dt;
  }

  /** Its point is on its way from the ship. */
  leaving(ship: { x: number; z: number }): boolean {
    return (ship.x - this.body.x) * this.vel.x + (ship.z - this.body.z) * this.vel.z < 0;
  }

  /** 0x100015d0, at the end of each round of its clip: swim on, glide, or once in a while leap. */
  clipEnded(): void {
    if (this.clipTimer > 0) return;
    const { random } = this;
    const odd = random() < 0.5;
    if ((this.pitch > 0 && odd) || this.onCourse) {
      this.clip = "Shark_Swim";
      this.clipTimer = 3 + random() * 3;
    }
    if (this.clip !== "Shark_Swim" || odd) {
      this.clip = "stand";
      this.clipTimer = 3 + random() * 3;
    } else if (this.jumpTimer <= 0 && this.body.y > -0.1) {
      this.clip = "Shark_Jump";
      this.clipTimer = -0.1;
      this.jumpTimer = 60 + random() * 100;
    } else this.clipTimer = 2 + random() * 3;
  }
}

/** The whole pack's step (0x100027e0): apart from each other, down under the ships, and round again if left behind. */
export function updateSharks(
  sharks: Shark[],
  dt: number,
  eye: { x: number; z: number },
  ships: SharkShip[],
  surface: (x: number, z: number) => number,
  land: ((x: number, z: number) => boolean) | null,
): void {
  for (const s of sharks) {
    Object.assign(s.force, zero());
    Object.assign(s.steer, zero());
    if ((eye.x - s.pos.x) ** 2 + (eye.z - s.pos.z) ** 2 > 160000) {
      s.place(eye.x, eye.z);
      s.pos.y = -80;
    }
    s.ceiling = 0.01;
  }
  const part = (a: V3, b: V3, fa: V3, fb: V3, reach: number, strength: number) => {
    const d = { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
    const l = d.x * d.x + d.y * d.y + d.z * d.z;
    if (l <= 0 || l >= reach * reach) return;
    for (const k of ["x", "y", "z"] as const) {
      fa[k] += (d[k] * strength) / l;
      fb[k] -= (d[k] * strength) / l;
    }
  };
  sharks.forEach((a, i) => {
    for (const b of sharks.slice(i + 1)) {
      part(a.pos, b.pos, a.force, b.force, 90, 80);
      part(a.body, b.body, a.steer, b.steer, 15, 5);
    }
  });
  for (const ship of ships) {
    const reach = 3 * (ship.width ** 2 + ship.length ** 2);
    for (const s of sharks) {
      const d = (ship.x - s.body.x) ** 2 + (ship.z - s.body.z) ** 2;
      if (d >= reach) continue;
      const k = Math.sqrt(d / reach);
      s.ceiling = k * 20.01 - 20;
      let dive = (1 - k) * -100;
      if (s.leaving(ship)) dive *= 0.5;
      s.force.y += dive;
      s.steer.y += dive;
    }
  }
  for (const s of sharks) s.update(dt, eye, surface, land);
}

const SCHOOLS = 30;
const SCHOOL_RANGE = 800;

/** TFishSchools: small fish a hand's breadth under the surface that make for the viewer and keep off one another. */
export class Fish {
  readonly pos = zero();
  readonly dir = zero();
  private ms = 0;
  private readonly period: number;
  private readonly wag: number;

  constructor(eye: V3, private readonly random: Random = Math.random) {
    this.period = 50 + random() * 50;
    this.wag = random() * 0.01;
    this.start(eye);
  }

  private start(eye: V3): void {
    const spread = (r: number) => (this.random() * 2 - 1) * r;
    Object.assign(this.pos, { x: eye.x + spread(SCHOOL_RANGE), y: 0, z: eye.z + spread(SCHOOL_RANGE) });
    const a = this.random() * Math.PI * 2;
    Object.assign(this.dir, { x: Math.sin(a), y: 0, z: Math.cos(a) });
  }

  update(dt: number, eye: V3, others: readonly Fish[]): void {
    const { pos, dir } = this;
    // Only east and west count here, in the original too.
    const off = Math.abs(pos.x - eye.x);
    if (off + Math.trunc(off) > 70) this.start(eye);
    const f = { x: (eye.x - pos.x) * 0.9, y: (eye.y - pos.y) * 0.9, z: (eye.z - pos.z) * 0.9 };
    for (const o of others) {
      if (o === this) continue;
      const dx = o.pos.x - pos.x;
      const dy = o.pos.y - pos.y;
      const dz = o.pos.z - pos.z;
      const l = Math.max(1e-10, dx * dx + dy * dy + dz * dz);
      f.x -= (dx * 10.5) / l;
      f.y -= (dy * 10.5) / l;
      f.z -= (dz * 10.5) / l;
    }
    const pull = 0.012 / (Math.hypot(f.x, f.y, f.z) || 1);
    dir.x += f.x * pull;
    dir.y += f.y * pull;
    dir.z += f.z * pull;
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    for (const k of ["x", "y", "z"] as const) {
      dir[k] /= l;
      pos[k] += dir[k] * dt;
    }
    this.ms += dt * 1000;
  }

  get yaw(): number {
    return Math.atan2(this.dir.x, this.dir.z) - this.wag * (Math.PI / 2) * Math.cos(this.ms / this.period);
  }
}

/** The day SeaCreatures.dll waits for: by daylight on the seventh of an odd month from 1633, one time in eight. */
export function periscopeDay(year: number, month: number, day: number, hour: number, random: Random = Math.random): boolean {
  return hour > 9 && hour < 20 && year >= 1633 && month % 2 === 1 && day === 7 && random() < 1 / 8;
}

/** Someone's joke from 2003: far from land a submarine puts up its periscope, looks about and goes down again. */
export class Periscope {
  readonly pos = zero();
  yaw = 0;
  private wait: number;
  private left = -1;

  constructor(private readonly random: Random = Math.random) {
    this.wait = 60 + random() * 500;
  }

  get up(): boolean {
    return this.left >= 0;
  }

  update(dt: number, eye: V3): void {
    const { pos } = this;
    if (this.left >= 0) {
      this.left -= dt;
      if (this.left < 10) pos.y -= dt;
      else pos.y = Math.min(0, pos.y + dt * 2);
      pos.x += Math.sin(this.yaw) * 5 * dt;
      pos.z += Math.cos(this.yaw) * 5 * dt;
      return;
    }
    if (this.wait <= 0) return;
    this.wait -= dt;
    if (this.wait > 0) return;
    this.left = 30 + this.random() * 20;
    this.yaw = this.random() * Math.PI * 2;
    Object.assign(pos, { x: eye.x, y: -10, z: eye.z });
  }
}

const WAKE_INDEX = [0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 5, 2, 5, 6, 2, 6, 3, 4, 7, 8, 4, 8, 5, 5, 8, 6, 6, 8, 9];
const WAKE_ALPHA = 0x4f / 255;
const WAKE_DEPTH = 1.2;

/** 0x10001790: the V a fin draws on the water, ten corners, wider and longer the higher the shark swims. */
export function wakeCorners(y: number): { x: number; z: number; u: number; v: number; alpha: number }[] | null {
  if (y <= -WAKE_DEPTH) return null;
  const k = (Math.min(0, y) + WAKE_DEPTH) / WAKE_DEPTH;
  const corners = [{ x: 0, z: 0.75, u: 0.5, v: 0, alpha: WAKE_ALPHA }];
  for (const row of [0.333, 0.666, 1])
    for (const side of [-1, 0, 1]) corners.push({ x: side * 1.5 * k * row, z: 0.75 - 6 * k * row, u: 0.5 + side * 0.5, v: row, alpha: row === 1 ? 0 : WAKE_ALPHA });
  return corners;
}

class Wakes {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly position: THREE.BufferAttribute;
  private readonly look: THREE.BufferAttribute;

  constructor(count: number, texture: THREE.Texture, depth: AfterSeaDepth) {
    this.position = new THREE.BufferAttribute(new Float32Array(count * 10 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.BufferAttribute(new Float32Array(count * 10 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("look", this.look);
    geometry.setIndex(Array.from({ length: count }, (_, i) => WAKE_INDEX.map((v) => v + i * 10)).flat());
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    const material = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute vec3 look; // u, v, alpha
        varying vec3 vLook;
        void main() {
          vLook = look;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${depthCheck}
        uniform sampler2D map;
        varying vec3 vLook;
        void main() {
          hideBehindWorld();
          gl_FragColor = vec4(texture2D(map, vLook.xy).rgb, vLook.z);
        }
      `,
      uniforms: { map: { value: texture }, sceneDepth: depth.sceneDepth, viewport: depth.viewport },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = "sharkwakes";
  }

  update(sharks: Shark[], surface: (x: number, z: number) => number): void {
    let shown = 0;
    for (const s of sharks) {
      const corners = wakeCorners(s.y);
      if (!corners) continue;
      const sin = Math.sin(s.yaw);
      const cos = Math.cos(s.yaw);
      corners.forEach((c, i) => {
        const x = s.body.x + c.x * cos + c.z * sin;
        const z = s.body.z - c.x * sin + c.z * cos;
        this.position.setXYZ(shown * 10 + i, x, surface(x, z) + 0.001, z);
        this.look.setXYZ(shown * 10 + i, c.u, c.v - s.phase, c.alpha);
      });
      shown++;
    }
    this.mesh.geometry.setDrawRange(0, shown * WAKE_INDEX.length);
    this.mesh.visible = shown > 0;
    this.position.needsUpdate = this.look.needsUpdate = shown > 0;
  }
}

export interface SeaCreatureScene {
  /** The world under the water. */
  parent: THREE.Object3D;
  /** What is drawn over the sea. */
  above: THREE.Object3D;
  depth: AfterSeaDepth;
  lighting: Lighting;
}

/** All that swims round the player's ship, drawn. */
export class SeaCreatures {
  readonly sharks: Shark[] = [];
  readonly fish: Fish[] = [];
  private readonly bodies: Character[] = [];
  private readonly fishModels: THREE.Object3D[] = [];
  private wakes: Wakes | null = null;
  scope: { logic: Periscope; model: THREE.Object3D } | null = null;

  static async load(scene: SeaCreatureScene, eye: V3, periscope: boolean, random: Random = Math.random): Promise<SeaCreatures> {
    const all = new SeaCreatures();
    const { parent, above, depth, lighting } = scene;
    const count = 3 + Math.floor(random() * 4);
    const [sharks, track, fish, scope] = await Promise.all([
      Promise.all(Array.from({ length: count }, () => Character.load("shark", "shark", lighting, "Animals"))),
      getTexture("Animals/SharkTrack.tga"),
      loadStaticModel("RESOURCE/MODELS/fish01", "", "", lighting, "lit"),
      periscope ? loadStaticModel("RESOURCE/MODELS/Animals/periscope", "", "Animals", lighting, "lit") : null,
    ]);
    for (const body of sharks) {
      if (!body) continue;
      body.group.name = "shark";
      body.group.rotation.order = "YXZ";
      body.animator.play("stand", { loop: false });
      parent.add(body.group);
      all.bodies.push(body);
      all.sharks.push(new Shark(0, 0, random));
    }
    if (track && all.sharks.length) {
      all.wakes = new Wakes(all.sharks.length, track, depth);
      above.add(all.wakes.mesh);
    }
    if (fish) {
      for (let i = 0; i < SCHOOLS; i++) {
        const model = fish.group.clone();
        model.name = "fish";
        parent.add(model);
        all.fishModels.push(model);
        all.fish.push(new Fish(eye, random));
      }
    }
    if (scope) {
      scope.group.visible = false;
      parent.add(scope.group);
      all.scope = { logic: new Periscope(random), model: scope.group };
    }
    return all;
  }

  update(dt: number, eye: V3, ships: SharkShip[], surface: (x: number, z: number) => number, land: ((x: number, z: number) => boolean) | null): void {
    updateSharks(this.sharks, dt, eye, ships, surface, land);
    this.sharks.forEach((s, i) => {
      const { group, animator } = this.bodies[i];
      if (animator.finished) {
        s.clipEnded();
        animator.play(s.clip, { loop: false, restart: true });
      }
      this.bodies[i].update(dt);
      group.position.set(s.body.x, s.y, s.body.z);
      group.rotation.set(s.pitch, s.yaw, s.roll);
    });
    this.wakes?.update(this.sharks, surface);
    this.fish.forEach((f, i) => {
      f.update(dt, eye, this.fish);
      this.fishModels[i].position.set(f.pos.x, surface(f.pos.x, f.pos.z) - 0.05, f.pos.z);
      this.fishModels[i].rotation.y = f.yaw;
    });
    if (this.scope) {
      const { logic, model } = this.scope;
      logic.update(dt, eye);
      model.visible = logic.up;
      model.position.set(logic.pos.x, logic.pos.y + 1, logic.pos.z);
      model.rotation.y = logic.yaw;
    }
  }

  /** The bodies go with the level; the wakes are drawn over the sea and do not. */
  dispose(): void {
    for (const body of this.bodies) {
      body.group.removeFromParent();
      body.dispose();
    }
    this.wakes?.mesh.removeFromParent();
    this.wakes?.mesh.geometry.dispose();
    this.wakes?.mesh.material.dispose();
    for (const model of this.fishModels) model.removeFromParent();
  }
}

import { config as defaults, type Config } from "./config";
import type { Vec3, WalkMesh } from "./walkmesh";

/**
 * The player controller from POTC_PATCH.dll. Function names follow potc_patch.c, where the reasoning
 * behind each behaviour is documented. The DLL had to steer the engine through impulse fields; here
 * velocity is set directly, which gives the same result without the measuring loop.
 */

const PI = Math.PI;
const TWO_PI = Math.PI * 2;

// Quake/GoldSrc air movement, scaled from Half-Life units.
const AIR_WISH_CAP = 0.76;
const AIR_ACCEL = 10.0;
const AIR_MAX = 9.0;

const STEP_AHEAD = 0.5;
const STEP_UP = 0.45;
const STEP_DOWN = 1.2;

/** CameraFollow::ChangeRadius: the camera eases to its distance, a little slower going back out. */
export function followRadius(current: number, wanted: number, dt: number): number {
  let k = Math.min(0.99, dt * 10);
  if (wanted > current) k *= 0.7;
  return current + (wanted - current) * k;
}

/** The nearest the wheel brings the follow camera before it goes into first person, and the furthest it takes it out. */
export const ZOOM_MIN = 1.2;
export const ZOOM_MAX = 8;
/** One notch of the wheel (100 pixels of scrolling) changes the distance by this much. */
const ZOOM_NOTCH = 1.2;

/** The camera distance after scrolling, down being out. Past the nearest is 0, first person; out of that starts at the nearest. */
export function zoomBy(zoom: number, pixels: number): number {
  if (!pixels) return zoom;
  if (zoom === 0) return pixels > 0 ? ZOOM_MIN : 0;
  const next = zoom * ZOOM_NOTCH ** (Math.max(-300, Math.min(300, pixels)) / 100);
  if (next < ZOOM_MIN) return zoom > ZOOM_MIN * 1.001 ? ZOOM_MIN : 0; // it stops at the nearest once on the way in
  return Math.min(ZOOM_MAX, next);
}

/**
 * How far behind the character the camera can go with a wall at `hit`: short of it by the clearance. Backed right up to a
 * wall it comes in closer still, never through it (the door of Silehard's bedroom, 0.2 m behind the player).
 */
export function cameraReach(hit: number, clearance: number): number {
  return Math.max(hit - clearance, Math.min(0.4, hit * 0.5));
}

/** How far down the camera looks when a place is entered. */
export const START_PITCH = 0.4;
export const PITCH_MIN = -1.0;
export const PITCH_MAX = 0.75;
export const FP_PITCH_LIMIT = 1.5;

/** The walk of someone a script moves, measured on the original (ERRAND_WALK_SPEED in game.ts). */
export const SCENE_WALK_SPEED = 1.52;

export interface PlayerInput {
  /** Mouse movement since the last frame, in pixels. */
  lookX: number;
  lookY: number;
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  /** A scene walks the player: the original's walk, never set by the controls. */
  walk?: boolean;
}

export const emptyInput = (): PlayerInput => ({
  lookX: 0,
  lookY: 0,
  forward: false,
  backward: false,
  left: false,
  right: false,
  sprint: false,
  jumpHeld: false,
  jumpPressed: false,
});

export type Locomotion = "idle" | "walk" | "run" | "back" | "air" | "swim";

/** Anything the player can stand in. SeaWaves is the real one. */
export interface WaterSurface {
  sample(x: number, z: number): { y: number; nx: number; nz: number };
}

// Character::UpdateWater in the engine, as shares of body height.
const CHARACTER_HEIGHT = 1.8;
const SEA_MOVE = 0.6;
const SEA_SWIM = 0.8;
const SWIM_MARGIN = 0.03;
const SWIM_CHANGE_TIME = 0.8;

export function wrap(a: number): number {
  while (a > PI) a -= TWO_PI;
  while (a < -PI) a += TWO_PI;
  return a;
}

export class Player {
  pos: Vec3 = { x: 0, y: 0, z: 0 };
  node = -1;
  viewYaw = 0;
  pitch = START_PITCH;
  bodyYaw = 0;
  vy = 0;
  firstPerson = false;
  fighting = false;
  /** An attack, block or similar is holding the character to combat speed. */
  acting = false;
  isSwim = false;
  water: WaterSurface | null = null;
  private swimChange = 0;

  air = false;
  slide = false;
  airX = 0;
  airZ = 0;
  /** Horizontal speed actually travelled last frame. */
  speed = 0;
  gvX = 0;
  gvZ = 0;
  locomotion: Locomotion = "idle";
  private onEdge = false;
  private airTime = 0;
  private sinceJump = 1;

  constructor(private readonly cfg: Config = defaults) {}

  place(mesh: WalkMesh, p: Vec3, yaw: number): void {
    let found = mesh.findNode(p);
    if (found.node < 0) found = mesh.findNode({ x: p.x, y: p.y + 1, z: p.z });
    if (found.node < 0) found = mesh.findNearest(p);
    this.pos = { x: p.x, y: found.y, z: p.z };
    this.node = found.node;
    this.viewYaw = this.bodyYaw = wrap(yaw);
    this.vy = 0;
    this.air = this.slide = false;
    this.airX = this.airZ = this.gvX = this.gvZ = 0;
  }

  private airAccelerate(yaw: number, groundSpeed: number, dt: number): void {
    const wx = Math.sin(yaw);
    const wz = Math.cos(yaw);
    const add = AIR_WISH_CAP - (this.airX * wx + this.airZ * wz);
    if (add <= 0) return;
    const a = Math.min(AIR_ACCEL * dt * groundSpeed, add);
    this.airX += a * wx;
    this.airZ += a * wz;
    const sq = this.airX * this.airX + this.airZ * this.airZ;
    if (sq > AIR_MAX * AIR_MAX) {
      const k = AIR_MAX / Math.sqrt(sq);
      this.airX *= k;
      this.airZ *= k;
    }
  }

  private groundSpeed(input: PlayerInput): number {
    if (this.isSwim) return this.cfg.runSpeed * this.cfg.swimSpeed;
    if (this.fighting && this.acting) return this.cfg.combatMoveSpeed;
    return this.cfg.runSpeed * (input.sprint ? this.cfg.sprintMultiplier : 1);
  }

  private updateLook(input: PlayerInput): void {
    const sensitivity = 0.01 * this.cfg.mouseSensitivity;
    const yawStep = Math.max(-0.3, Math.min(0.3, input.lookX * sensitivity));
    this.viewYaw = wrap(this.viewYaw + yawStep);
    const lo = this.firstPerson ? -FP_PITCH_LIMIT : PITCH_MIN;
    const hi = this.firstPerson ? FP_PITCH_LIMIT : PITCH_MAX;
    const pitch = this.pitch + input.lookY * sensitivity * this.cfg.pitchSensitivity;
    this.pitch = Math.max(lo, Math.min(hi, pitch));
  }

  private face(dt: number): void {
    const step = this.cfg.turnRate * dt;
    const diff = Math.max(-step, Math.min(step, wrap(this.viewYaw - this.bodyYaw)));
    this.bodyYaw = wrap(this.bodyYaw + diff);
  }

  private tryJump(input: PlayerInput): void {
    if (this.air || this.sinceJump < 0.1 || this.isSwim) return;
    if (!input.jumpPressed && !(this.slide && input.jumpHeld)) return;
    if (this.acting) return;
    if (!this.slide) {
      this.airX = this.gvX;
      this.airZ = this.gvZ;
    }
    this.slide = false;
    this.vy = this.cfg.jumpVelocity;
    this.air = true;
    this.airTime = 0;
    this.sinceJump = 0;
  }

  /** Stops at disconnected mesh edges are hopped when another surface sits just beyond them. */
  private updateLedge(mesh: WalkMesh, moving: boolean, travelYaw: number): void {
    if (!moving || !this.onEdge || this.isSwim) return;
    const pos = this.pos;
    const p = { x: 0, y: 0, z: 0 };
    let y = 0;
    let node = -1;
    for (let i = 1; i <= 5 && node < 0; i++) {
      const d = (STEP_AHEAD * i) / 5;
      p.x = pos.x + Math.sin(travelYaw) * d;
      p.y = pos.y + 0.3;
      p.z = pos.z + Math.cos(travelYaw) * d;
      const found = mesh.findNode(p);
      y = found.y;
      node = found.node === this.node ? -1 : found.node;
    }
    if (node < 0) return;

    const dy = y - pos.y;
    if (dy > (this.air ? 3 : STEP_UP) || dy < (this.air ? -3 : -STEP_DOWN)) return;

    const from = { x: pos.x, y: pos.y + 0.7, z: pos.z };
    const to = { x: p.x, y: Math.max(y, pos.y) + 0.7, z: p.z };
    if (mesh.trace(from, to) < 1) return;

    if (dy > 0.05) {
      if (!this.air && this.vy <= 0) this.vy = Math.sqrt(2 * this.cfg.gravity * (dy + 0.08));
      return;
    }
    pos.x = p.x;
    pos.z = p.z;
    this.node = node;
  }

  update(mesh: WalkMesh, input: PlayerInput, dt: number): void {
    this.sinceJump += dt;
    this.updateLook(input);
    this.face(dt);

    const fwd = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
    const side = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const moving = fwd !== 0 || side !== 0;
    const travelYaw = moving ? wrap(this.viewYaw + Math.atan2(side, fwd)) : this.viewYaw;

    let vx: number;
    let vz: number;
    const target = input.walk ? SCENE_WALK_SPEED : this.groundSpeed(input);

    this.tryJump(input);
    if (this.air) {
      this.airTime += dt;
      if (moving) this.airAccelerate(travelYaw, this.cfg.clipRunSpeed, dt);
      vx = this.airX;
      vz = this.airZ;
    } else if (this.slide) {
      // Landed with no input: a short, firm stop.
      const k = Math.max(0, 1 - 16 * dt);
      this.airX *= k;
      this.airZ *= k;
      vx = this.airX;
      vz = this.airZ;
      if (moving || this.isSwim || this.airX * this.airX + this.airZ * this.airZ < 0.04) this.slide = false;
    } else if (moving) {
      vx = Math.sin(travelYaw) * target;
      vz = Math.cos(travelYaw) * target;
    } else {
      vx = vz = 0;
    }

    const startX = this.pos.x;
    const startY = this.pos.y;
    const startZ = this.pos.z;
    this.vy -= this.cfg.gravity * dt;
    const to: Vec3 = { x: startX + vx * dt, y: startY + this.vy * dt, z: startZ + vz * dt };
    this.node = mesh.move(this.node, to, this.pos);
    this.onEdge = mesh.isSlide;

    // A blocked move leaves y alone in the mesh code, so falling still has to happen.
    const floor = mesh.height(this.node, this.pos.x, this.pos.z);
    if (this.pos.y === startY) this.pos.y = Math.max(to.y, floor);
    const grounded = this.pos.y <= floor + 0.001;

    if (grounded && this.vy < 0) {
      if (this.air && this.airTime > 0.05) this.land(input, moving);
      this.vy = 0;
    } else if (!this.air && this.vy <= 0 && this.pos.y - floor < 0.35 && !grounded) {
      // Keep contact walking down slopes and steps.
      this.pos.y = floor;
      this.vy = 0;
    }
    if (this.air && this.airTime > 2.5) this.land(input, moving);

    this.updateLedge(mesh, moving, travelYaw);

    this.updateWater(mesh, input, moving, dt);

    if (dt > 0) {
      const mx = (this.pos.x - startX) / dt;
      const mz = (this.pos.z - startZ) / dt;
      if (!this.air && !this.slide && mx * mx + mz * mz < 100) {
        this.gvX += (mx - this.gvX) * 0.5;
        this.gvZ += (mz - this.gvZ) * 0.5;
      }
      this.speed = Math.hypot(mx, mz);
    }

    if (this.isSwim) this.locomotion = "swim";
    else if (this.air) this.locomotion = "air";
    else if (!moving) this.locomotion = "idle";
    else this.locomotion = fwd < 0 ? "back" : input.walk ? "walk" : "run";
  }

  /** Wading, being pushed by waves and swimming, with the engine's thresholds. */
  private updateWater(mesh: WalkMesh, input: PlayerInput, moving: boolean, dt: number): void {
    if (!this.water) {
      this.isSwim = false;
      return;
    }
    const surface = this.water.sample(this.pos.x, this.pos.z);
    let seaY = surface.y;
    if (this.swimChange > 0) {
      this.swimChange -= dt;
      if (this.isSwim) seaY -= SEA_SWIM * CHARACTER_HEIGHT;
    } else {
      const old = this.isSwim;
      this.isSwim = false;
      if (seaY > this.pos.y + SEA_MOVE * CHARACTER_HEIGHT) {
        const margin = old ? -SWIM_MARGIN : SWIM_MARGIN;
        if (seaY > this.pos.y + SEA_SWIM * CHARACTER_HEIGHT + margin) {
          seaY -= SEA_SWIM * CHARACTER_HEIGHT;
          this.isSwim = true;
        }
        // Waves push the character along their slope.
        const k = Math.min(2, 5 * (seaY - this.pos.y - SEA_MOVE * CHARACTER_HEIGHT) * dt);
        const to: Vec3 = { x: this.pos.x + surface.nx * k, y: this.pos.y, z: this.pos.z + surface.nz * k };
        this.node = mesh.move(this.node, to, this.pos);
      }
      if (this.isSwim !== old) this.swimChange = SWIM_CHANGE_TIME;
    }
    if (this.isSwim) {
      this.pos.y = Math.max(seaY, mesh.height(this.node, this.pos.x, this.pos.z));
      this.vy = 0;
      if (this.air) this.land(input, moving);
    }
  }

  private land(input: PlayerInput, moving: boolean): void {
    this.air = false;
    // Holding jump rehops on the next frame, keeping speed; no input settles with a short stop.
    if (input.jumpHeld || !moving) this.slide = true;
  }
}

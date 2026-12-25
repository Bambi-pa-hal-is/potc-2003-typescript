import type { Vec3, WalkMesh } from "./walkmesh";

export const WALK_SPEED = 1.6; // "Walk speed" of the walk clip in man.ani
const ARRIVE_DISTANCE = 0.4;
const TURN_RATE = 6;

/** Non-citizen wandering and downtime after explicit errands. */
export interface Pace {
  waitMin: number;
  waitRange: number;
}

export const CITIZEN_PACE: Pace = { waitMin: 5, waitRange: 30 };

export interface CitizenContext {
  roll(max: number): number;
  occupied(point: Vec3): boolean;
  canRest(): boolean;
  lookTarget(): Vec3 | undefined;
  initialWait?: number;
}

/** Location.dll FindForvardLocator ranks horizontal directions, independent of distance. */
export function forwardLocator(points: Vec3[], pos: Vec3, yaw: number, occupied: CitizenContext["occupied"]) {
  const sx = Math.sin(yaw), sz = Math.cos(yaw);
  let best = -1, score = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], dx = p.x - pos.x, dz = p.z - pos.z;
    const length = Math.hypot(dx, dz);
    if (!length || occupied(p)) continue;
    const alignment = (dx * sx + dz * sz) / length;
    // The native comparison only protects a previous winner with index > 0.
    if (best <= 0 || alignment > score) { best = i; score = alignment; }
  }
  return points[best];
}

export class Walker {
  pos: Vec3;
  node: number;
  yaw: number;
  walking = false;
  /** How near the goal counts as there: wandering's own, or a quest errand's (LAi_tmpl_goto, 0.3 m). */
  private arrive = ARRIVE_DISTANCE;
  /** Metres per second of the current walk. */
  speed = WALK_SPEED;
  readonly home: Vec3;
  private wait: number;
  private walkLeft = 0;
  private wandering = false;
  private looking?: { at: Vec3; left: number };
  private restYaw = 0;
  private goal: { pos: Vec3 & { yaw?: number }; node: number } | null = null;
  private stuckTime = 0;
  private lastX = 0;
  private lastZ = 0;

  constructor(
    private readonly mesh: WalkMesh,
    start: Vec3,
    yaw: number,
    private readonly points: Vec3[],
    private readonly random: () => number = Math.random,
    private readonly pace: Pace = CITIZEN_PACE,
    private readonly citizen?: CitizenContext,
  ) {
    const found = mesh.findNode(start);
    const placed = found.node >= 0 ? found : mesh.findNearest(start);
    this.pos = { x: start.x, y: placed.y, z: start.z };
    this.node = placed.node;
    this.yaw = yaw;
    this.home = { ...this.pos };
    this.restYaw = yaw;
    // PostLogin reinitializes the template. An empty saved locator forces "stay".
    if (citizen) this.wait = citizen.initialWait ?? citizen.roll(5);
    else this.wait = points.length ? (random() < 0.75 ? random() : random() * 5) : Infinity;
  }

  private citizenGoal(c: CitizenContext) {
    const forward = c.roll(3) !== 2 && forwardLocator(this.points, this.pos, this.yaw, c.occupied);
    const point = forward || (this.points.length ? this.points[c.roll(this.points.length - 1)] : undefined);
    this.goal = null;
    this.walking = this.wandering = !!point && this.setGoal(point);
    this.speed = WALK_SPEED;
    this.arrive = ARRIVE_DISTANCE;
    this.stuckTime = 0;
    this.lastX = this.pos.x;
    this.lastZ = this.pos.z;
    if (!this.walking) this.wait = point ? 1 : 60;
  }

  private stay(dt: number, c: CitizenContext) {
    this.wait -= dt;
    if (this.looking) {
      const { at } = this.looking;
      this.wait -= dt; // LAi_walk advances the template timer twice during "look".
      if (this.looking.left > 0 && Math.hypot(at.x - this.pos.x, at.y - this.pos.y, at.z - this.pos.z) <= 4) {
        this.looking.left -= dt;
        this.faceToward(at, dt);
      } else this.looking = undefined;
    } else if (this.wait < 0) {
      this.walkLeft = 8 + c.roll(50);
      this.citizenGoal(c);
    } else {
      this.turnTo(this.restYaw, dt);
      if (c.roll(5) === 3) {
        const at = c.lookTarget();
        if (at) this.looking = { at, left: 3 + c.roll(3) };
      }
    }
  }

  private pickGoal(): void {
    this.goal = null;
    this.arrive = ARRIVE_DISTANCE;
    this.speed = WALK_SPEED;
    // Patrols and other non-citizen wanderers retain their own selection policy.
    const near = [...this.points]
      .filter((p) => Math.hypot(p.x - this.pos.x, p.z - this.pos.z) >= 2)
      .sort((a, b) => Math.hypot(a.x - this.pos.x, a.z - this.pos.z) - Math.hypot(b.x - this.pos.x, b.z - this.pos.z));
    const pool = this.random() < 0.25 ? near : near.slice(0, 4);
    for (let tries = 0; tries < 6 && pool.length; tries++) {
      if (this.setGoal(pool[Math.floor(this.random() * pool.length)])) break;
    }
    this.walking = !!this.goal;
    this.stuckTime = 0;
  }

  /** LAi_tmpl_walk_InitTemplate, after a chat or a fright: off again three times in four, else a moment's rest first. */
  stroll(): void {
    this.looking = undefined;
    this.walking = false;
    if (!this.citizen) return void (this.wait = this.points.length ? 1 : Infinity);
    this.restYaw = this.yaw;
    this.walkLeft = this.citizen.roll(5);
    if (this.citizen.roll(3) !== 0) this.citizenGoal(this.citizen);
    else this.wait = this.walkLeft;
  }

  private setGoal(p: Vec3): boolean {
    const found = this.mesh.findNode(p);
    if (found.node < 0 || !this.mesh.findPath(this.node, this.pos, found.node, p)) return false;
    this.goal = { pos: p, node: found.node };
    return true;
  }

  private rest(): void {
    if (this.citizen && this.wandering) {
      if (this.walkLeft >= 0 || !this.citizen.canRest()) {
        this.citizenGoal(this.citizen);
        return;
      }
      this.restYaw = this.goal?.pos.yaw ?? this.yaw;
      this.wait = 5 + this.citizen.roll(30);
    } else this.wait = this.points.length ? this.pace.waitMin + this.random() * this.pace.waitRange : Infinity;
    this.wandering = false;
    this.walking = false;
  }

  /** Sets off for a point at a given speed, as fleeing and returning to a post do. */
  goTo(p: Vec3, speed: number, arrive = ARRIVE_DISTANCE): boolean {
    if (!this.setGoal(p)) return false;
    this.wandering = false;
    this.looking = undefined;
    this.speed = speed;
    this.arrive = arrive;
    this.walking = true;
    this.stuckTime = 0;
    return true;
  }

  /** Pushes aside along the walk mesh, so a crowd does not stand inside itself. */
  nudge(dx: number, dz: number): void {
    const to: Vec3 = { x: this.pos.x + dx, y: this.pos.y, z: this.pos.z + dz };
    this.node = this.mesh.move(this.node, to, this.pos);
    this.pos.y = this.mesh.height(this.node, this.pos.x, this.pos.z);
  }

  /** Straight there, through anything: a quest moved them. */
  teleport(p: Vec3): void {
    const found = this.mesh.findNode(p);
    const placed = found.node >= 0 ? found : this.mesh.findNearest(p);
    this.pos = { x: p.x, y: placed.y, z: p.z };
    this.node = placed.node;
    this.walking = false;
    this.goal = null;
  }

  /** One frame straight away from someone. True when something is in the way of it. */
  flee(from: Vec3, speed: number, dt: number): boolean {
    this.walking = false;
    const { x, z } = this.pos;
    const d = Math.hypot(x - from.x, z - from.z) || 1;
    this.stepToward({ x: x + ((x - from.x) / d) * 5, y: this.pos.y, z: z + ((z - from.z) / d) * 5 }, speed, dt);
    return Math.hypot(this.pos.x - x, this.pos.z - z) < speed * dt * 0.5;
  }

  /** One frame toward a moving target, for a fight. */
  chase(target: Vec3, speed: number, dt: number): void {
    this.walking = false;
    const found = this.mesh.findNode(target);
    let next = (found.node >= 0 ? this.mesh.findPath(this.node, this.pos, found.node, target) : null) ?? target;
    // Standing on the path point itself (it sits on an edge) there is no direction to it: they would walk on the spot for
    // good, as Machado did on his way to the player. Go for the target, as update does for its goal.
    if (Math.hypot(next.x - this.pos.x, next.z - this.pos.z) < 1e-3) next = target;
    this.stepToward(next, speed, dt);
  }

  faceYaw(yaw: number, dt: number): void {
    this.turnTo(yaw, dt);
  }

  faceToward(target: Vec3, dt: number): void {
    this.turnTo(Math.atan2(target.x - this.pos.x, target.z - this.pos.z), dt);
  }

  private stepToward(next: Vec3, speed: number, dt: number): void {
    const dx = next.x - this.pos.x;
    const dz = next.z - this.pos.z;
    const length = Math.hypot(dx, dz);
    if (length <= 1e-4) return;
    // A full stride, not one that lands on the path point: path points sit on triangle edges, and
    // stopping exactly on an edge never crosses it.
    const step = next === this.goal?.pos ? Math.min(speed * dt, length) : speed * dt;
    const to: Vec3 = {
      x: this.pos.x + (dx / length) * step,
      y: this.pos.y,
      z: this.pos.z + (dz / length) * step,
    };
    this.node = this.mesh.move(this.node, to, this.pos);
    this.pos.y = this.mesh.height(this.node, this.pos.x, this.pos.z);
    this.turnTo(Math.atan2(dx, dz), dt);
  }

  /** blocked pauses the walk, used when the player stands in the way. */
  update(dt: number, blocked: boolean, busy?: (point: Vec3) => boolean): void {
    if (!this.walking) {
      if (this.citizen) return this.stay(dt, this.citizen);
      this.wait -= dt;
      if (this.wait <= 0) this.pickGoal();
      return;
    }
    if (this.wandering) this.walkLeft -= dt;
    if (blocked) return;
    const goal = this.goal!;
    const remaining = Math.hypot(goal.pos.x - this.pos.x, goal.pos.z - this.pos.z);
    if (remaining < this.arrive || (this.wandering && remaining < 2 && busy?.(goal.pos))) {
      this.rest();
      return;
    }
    let next = this.mesh.findPath(this.node, this.pos, goal.node, goal.pos) ?? goal.pos;
    if (Math.hypot(next.x - this.pos.x, next.z - this.pos.z) < 1e-3) next = goal.pos;
    this.stepToward(next, this.speed, dt);

    // Give up on a goal that cannot be reached rather than walking into a wall forever.
    this.stuckTime += dt;
    if (this.stuckTime > 1.5) {
      if (Math.hypot(this.pos.x - this.lastX, this.pos.z - this.lastZ) < 0.3) this.rest();
      this.lastX = this.pos.x;
      this.lastZ = this.pos.z;
      this.stuckTime = 0;
    }
  }

  private turnTo(target: number, dt: number): void {
    let diff = target - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const step = TURN_RATE * dt;
    this.yaw += Math.max(-step, Math.min(step, diff));
  }
}

/**
 * Location.dll's character collision between two people on the same floor: each gives way by half. Quests put several on
 * one locator at once (PlaceCharacter: Leborio Drago and the slaves in Oxbay's canyon) and leave it to this to part them;
 * `turn` tells such a pair which way to go, as they have no direction of their own.
 */
export function partBodies(a: Walker, b: Walker, gap: number, turn: number): boolean {
  let dx = b.pos.x - a.pos.x;
  let dz = b.pos.z - a.pos.z;
  let d = Math.hypot(dx, dz);
  if (d >= gap || Math.abs(a.pos.y - b.pos.y) > 1.5) return false;
  if (d < 1e-3) {
    dx = Math.sin(turn * 2.4);
    dz = Math.cos(turn * 2.4);
    d = 0;
  } else {
    dx /= d;
    dz /= d;
  }
  const push = (gap - d) / 2;
  a.nudge(-dx * push, -dz * push);
  b.nudge(dx * push, dz * push);
  return true;
}

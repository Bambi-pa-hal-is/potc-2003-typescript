import type { Vec3, WalkMesh } from "./walkmesh";

export const WALK_SPEED = 1.6; // "Walk speed" of the walk clip in man.ani
const ARRIVE_DISTANCE = 0.4;
const TURN_RATE = 6;

/**
 * A person moving between goto locators over the walk mesh. Timing comes from the scripts: citizens
 * (LAi_walk.c) stand 8 to 57 seconds, patrols (LAi_patrol.c) 2 to 21.
 */
export interface Pace {
  waitMin: number;
  waitRange: number;
}

export const CITIZEN_PACE: Pace = { waitMin: 8, waitRange: 50 };
export const PATROL_PACE: Pace = { waitMin: 2, waitRange: 20 };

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
  private goal: { pos: Vec3; node: number } | null = null;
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
  ) {
    const found = mesh.findNode(start);
    const placed = found.node >= 0 ? found : mesh.findNearest(start);
    this.pos = { x: start.x, y: placed.y, z: start.z };
    this.node = placed.node;
    this.yaw = yaw;
    this.home = { ...this.pos };
    // Most set off at once: rand(3) != 0 in LAi_tmpl_walk_InitTemplate.
    this.wait = random() < 0.75 ? random() : random() * 5;
  }

  private pickGoal(): void {
    this.goal = null;
    this.arrive = ARRIVE_DISTANCE;
    this.speed = WALK_SPEED;
    // FindCharacterOptLocator picks somewhere near, and one walk in four is anywhere at all.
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

  private setGoal(p: Vec3): boolean {
    const found = this.mesh.findNode(p);
    if (found.node < 0 || !this.mesh.findPath(this.node, this.pos, found.node, p)) return false;
    this.goal = { pos: p, node: found.node };
    return true;
  }

  private rest(): void {
    this.walking = false;
    this.wait = this.pace.waitMin + this.random() * this.pace.waitRange;
  }

  /** Sets off for a point at a given speed, as fleeing and returning to a post do. */
  goTo(p: Vec3, speed: number, arrive = ARRIVE_DISTANCE): boolean {
    if (!this.setGoal(p)) return false;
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

  /** One frame toward a moving target, for a fight. */
  chase(target: Vec3, speed: number, dt: number): void {
    this.walking = false;
    const found = this.mesh.findNode(target);
    const next = (found.node >= 0 ? this.mesh.findPath(this.node, this.pos, found.node, target) : null) ?? target;
    this.stepToward(next, speed, dt);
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
  update(dt: number, blocked: boolean): void {
    if (!this.walking) {
      this.wait -= dt;
      if (this.wait <= 0) this.pickGoal();
      return;
    }
    if (blocked) return;
    const goal = this.goal!;
    if (Math.hypot(goal.pos.x - this.pos.x, goal.pos.z - this.pos.z) < this.arrive) {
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

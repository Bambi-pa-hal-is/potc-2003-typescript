import { KNOTS_TO_METRES, MASS_INERTIA } from "./sailing";
import { BATTERIES, maxRange, SIDES, wrap, type Side, type Warship } from "./seabattle";
import type { SeaChart, SeaPoint } from "./seachart";

/**
 * How a captain who is not the player handles a ship: AIShip::Execute in sea_ai.dll. The task gives a point to make
 * for, AIShipMoveController steers there, AIShipTouchController turns off what is in the way, the rotate and speed
 * controllers smooth what they ask, and AIShip::Fire lays every gun that bears. Which task a ship has is the scripts'
 * business: AIAttack.c, AIRunAway.c and AIShip.c.
 */

export type Task =
  /** AITASK_DRIFT, or none at all: sails furled. */
  | { kind: "none" }
  /** AITASK_ATTACK, AITASK_FOLLOW and AITASK_DEFEND, AITASK_ABORDAGE, AITASK_BRANDER, and AITASK_MOVE to a ship. */
  | { kind: "attack" | "follow" | "close" | "chase"; target: Warship }
  | { kind: "runaway" }
  | { kind: "move"; x: number; z: number };

export interface Waters {
  /** Every ship afloat, the one asking among them. */
  ships: Warship[];
  isEnemy: (a: Warship, b: Warship) => boolean;
  chart: SeaChart | null;
  random: () => number;
  /** The forts here that can still fire: whose they are, and their cannons. */
  forts?: { owner: Warship; cannons: { x: number; y: number; z: number; damage: number }[] }[];
}

export interface Shot {
  side: Side;
  /** How far the battery trains off its line, and the distance it is laid for. */
  turn: number;
  distance: number;
  /** How high the mark stands, if it is a cannon on a fort's wall. */
  height?: number;
}

const RING_POINTS = 16;
const RING_STEP = 0.418879; // 24 degrees, so the sixteen points go round a little more than once
const RING_RADIUS = 150;
const RING_DEPTH = -4;
const FOLLOW_DISTANCE = 200;
const CLOSE_DISTANCE = 40;
const FAR_AWAY = 10000;
const COURSE_SECONDS = 2;
const RUDDER_SECONDS = 1;
const SAIL_SECONDS = 2;
const FEELERS = 15;
/** How far ahead in time the feelers look. */
const TOUCH_SECONDS = 10;
const LINE_SPREAD = 0.1396; // 8 degrees: a friend this near the line of fire holds it

const forward = (yaw: number): SeaPoint => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
const far = (a: SeaPoint, b: SeaPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** SHIP::GetBrakingDistance: how far she runs on with her sails furled. */
export function brakingDistance(knots: number, brake: number): number {
  if (knots < 0.01) return 0;
  const keep = Math.max(0, 1 - MASS_INERTIA * brake);
  let metres = 0;
  for (let v = knots, i = 0; v >= 0.001 && i < 1000; v *= keep, i++) metres += v * KNOTS_TO_METRES;
  return metres;
}

/** SHIP::GetRotationAngle: how far she swings on with the rudder amidships. */
export function swingAngle(rate: number, brake: number): number {
  const keep = Math.max(0, 1 - MASS_INERTIA * brake);
  let angle = 0;
  for (let w = Math.abs(rate), i = 0; w >= 0.001 && i < 1000; w *= keep, i++) angle += w;
  return angle;
}

/** A hull seen from above, five-sided with the bow to a point, with the ship moved on by some seconds. */
function outline({ helm, type }: Warship, seconds: number): SeaPoint[] {
  const f = forward(helm.yaw);
  const run = helm.speed * KNOTS_TO_METRES * seconds;
  const at = (across: number, along: number) => ({
    x: helm.x + f.x * (along + run) + f.z * across,
    z: helm.z + f.z * (along + run) - f.x * across,
  });
  const { length, beam } = type;
  return [at(-beam, -length), at(-beam, (length * 2) / 3), at(0, length), at(beam, (length * 2) / 3), at(beam, -length)];
}

/** Where a line first meets an outline, as a share of the line's length, or 1 if it does not. */
export function hitShare(from: SeaPoint, to: SeaPoint, shape: SeaPoint[]): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  let nearest = 1;
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const cross = dx * ez - dz * ex;
    if (Math.abs(cross) < 1e-9) return;
    const t = ((a.x - from.x) * ez - (a.z - from.z) * ex) / cross;
    const u = ((a.x - from.x) * dz - (a.z - from.z) * dx) / cross;
    if (t >= 0 && u >= 0 && u <= 1 && t < nearest) nearest = t;
  });
  return nearest;
}

/** AIShipTouchController's choice from its feelers' clear shares, the first dead ahead and the rest going round. */
export function clearWay(clear: number[]): { rudder: number; sail: number } {
  const n = clear.length;
  const open = (i: number) => (clear[(i + n - 1) % n] + clear[i % n] + clear[(i + 1) % n]) / 3;
  let way = 0;
  let best = open(0);
  for (let i = 1; i <= n >> 1; i++) {
    for (const k of [i, n - i]) {
      if (open(k) <= best + 0.001) continue;
      best = open(k);
      way = k;
    }
  }
  let blocked = clear[0] < 1 ? n * 0.25 : 0;
  for (let i = 1; i < n / 4 - 1; i++) {
    if (clear[i] < 1) blocked += 0.38;
    if (clear[n - i] < 1) blocked += 0.38;
  }
  return {
    rudder: way === 0 ? 0 : way < n / 2 ? 2.5 : -2.5,
    sail: Math.max(0, Math.min(1, 1 - (blocked * 1.6) / (n * 0.5))),
  };
}

export class Captain {
  private course: SeaPoint | null = null;
  private courseLeft = 0;
  private courseFor = "";
  private touch = { rudder: 0, sail: 1 };
  private touchLeft = 0;
  private asked = 0;
  private askedFor = 0;
  private rudder = 0;
  private sail = 1;
  private sailLeft = 0;
  private fireLeft: number;

  constructor(
    readonly ship: Warship,
    private readonly random: () => number = Math.random,
  ) {
    this.fireLeft = random() * 3;
  }

  /** One frame at the wheel: the rudder, -1 to 1, and the sails, 0 to 1. */
  steer(task: Task, waters: Waters, dt: number): { rudder: number; sail: number } {
    if (task.kind === "none") {
      this.course = null;
      return { rudder: 0, sail: 0 };
    }
    let rudder = 0;
    let sail = 0;
    if (task.kind === "attack") {
      sail += 0.5;
      const side = this.presentGuns(task.target);
      if (side) {
        rudder += side;
        sail += 0.5;
      }
    }
    // AIShipMoveController takes a new course every two seconds; a new task has one at once.
    this.courseLeft -= dt;
    if (!this.course || this.courseLeft <= 0 || this.courseFor !== task.kind) {
      const to = this.destination(task, waters);
      this.course = waters.chart?.route(this.ship.helm, to) ?? to;
      this.courseLeft = COURSE_SECONDS;
      this.courseFor = task.kind;
    }
    const move = this.makeFor(this.course);
    rudder += move.rudder;
    sail = (sail + move.sail) * move.ease;

    this.touchLeft -= dt;
    if (this.touchLeft <= 0) {
      this.touchLeft = 1 + this.random() * 0.2;
      this.touch = clearWay(this.feel(waters));
    }
    rudder += this.touch.rudder;

    this.asked += Math.max(-1, Math.min(1, rudder)) * dt;
    this.askedFor += dt;
    if (this.askedFor >= RUDDER_SECONDS) {
      this.rudder = this.asked / this.askedFor;
      this.asked = this.askedFor = 0;
    }
    this.sailLeft -= dt;
    if (this.sailLeft <= 0) {
      this.sailLeft = SAIL_SECONDS;
      this.sail = Math.max(0, Math.min(1, sail * this.touch.sail));
    }
    return { rudder: this.rudder, sail: this.sail };
  }

  /** AIShipTaskController: where the task wants her. */
  private destination(task: Exclude<Task, { kind: "none" }>, { ships, isEnemy, chart }: Waters): SeaPoint {
    const { ship, random } = this;
    const { helm } = ship;
    if (task.kind === "move") return { x: task.x, z: task.z };
    if (task.kind === "runaway") {
      let x = 0;
      let z = 0;
      let count = 0;
      for (const other of ships) {
        if (other === ship || other.sinking || !isEnemy(ship, other)) continue;
        const d = far(helm, other.helm) || 1;
        x += (helm.x - other.helm.x) / d;
        z += (helm.z - other.helm.z) / d;
        count++;
      }
      // The DLL takes the scaled direction for the point itself, measured from the middle of the sea.
      return count ? { x: (x / count) * FAR_AWAY, z: (z / count) * FAR_AWAY } : { x: helm.x, z: helm.z };
    }
    const to = task.target.helm;
    if (task.kind === "chase") return { x: to.x, z: to.z };
    if (task.kind !== "attack") {
      const d = far(helm, to) || 1;
      const off = (task.kind === "follow" ? FOLLOW_DISTANCE : CLOSE_DISTANCE) / d;
      return { x: to.x + (helm.x - to.x) * off, z: to.z + (helm.z - to.z) * off };
    }
    let best: SeaPoint = { x: to.x, z: to.z };
    let nearest = Infinity;
    for (let i = 0; i < RING_POINTS; i++) {
      const dir = forward(i * RING_STEP + random() * 0.1);
      const p = { x: to.x + dir.x * RING_RADIUS, z: to.z + dir.z * RING_RADIUS };
      const d = far(helm, p);
      if (d >= nearest || (chart && chart.depth(p.x, p.z) >= RING_DEPTH)) continue;
      nearest = d;
      best = p;
    }
    return best;
  }

  /**
   * DoAttackRotate: with a loaded battery in range she puts the wheel over hard and keeps it there, whichever way her
   * target lies, until the guns bear. Side and stern guns all count as a right angle off, so the port side comes first.
   */
  private presentGuns(target: Warship): number {
    const { ship } = this;
    const reach = maxRange(ship.gun, ship.shot) - far(ship.helm, target.helm);
    if (reach < 20 + this.random() * 50) return 0;
    let best: Side | null = null;
    let least = Infinity;
    for (const side of SIDES) {
      if (!ship.ready(side)) continue;
      const off = Math.acos(Math.max(0, Math.min(1, Math.cos(BATTERIES[side].dir))));
      if (off >= least - 1e-6) continue;
      least = off;
      best = side;
    }
    if (best === null) return 0;
    return Math.cos(BATTERIES[best].dir) > 1e-6 ? 1.2 : -1.2;
  }

  /** AIShipMoveController: round towards the point, easing as she comes on to it, and in time to stop there. */
  private makeFor(to: SeaPoint): { rudder: number; sail: number; ease: number } {
    const { helm } = this.ship;
    const d = far(helm, to);
    const run = brakingDistance(helm.speed, helm.stats.brakeZ);
    let sail = 1;
    if (run > d + 20) sail = Math.max(0, 1 - (run - (d + 20)) * 0.05);
    if (Math.abs(run - d) < 10) sail = 0;
    const off = wrap(Math.atan2(to.x - helm.x, to.z - helm.z) - helm.yaw);
    const ahead = Math.cos(off);
    const amount = ahead <= 0 ? 1 : 1 - ahead * 0.9;
    const angle = Math.min(Math.abs(off), Math.PI / 2);
    const swinging = swingAngle(helm.rotate, helm.stats.brakeY) >= angle;
    return { rudder: swinging ? 0 : Math.sign(off) * amount, sail, ease: amount > 0.3 ? 0.5 : 1 };
  }

  /** The feelers: how far each of fifteen lines round her is clear of land, and of where the others will be. */
  private feel({ ships, chart }: Waters): number[] {
    const { ship } = this;
    const { helm, type } = ship;
    const length = Math.abs(helm.speed) * KNOTS_TO_METRES * TOUCH_SECONDS + 5 * type.length * 2;
    const hulls = Math.abs(helm.speed) < 0.1 ? [] : ships.filter((s) => s !== ship && !s.sinking).map((s) => outline(s, TOUCH_SECONDS));
    return Array.from({ length: FEELERS }, (_, i) => {
      const dir = forward(helm.yaw + (i / FEELERS) * Math.PI * 2);
      const to = { x: helm.x + dir.x * length, z: helm.z + dir.z * length };
      let clear = 1;
      for (const hull of hulls) clear = Math.min(clear, hitShare(helm, to, hull));
      const land = chart?.trace(helm, to) ?? 1;
      return land < 1 ? clear * land : clear;
    });
  }

  /** The timer on AIShip::Fire: every two to three seconds she looks for something to shoot at. */
  aim(waters: Waters, dt: number): Shot[] {
    this.fireLeft -= dt;
    if (this.fireLeft > 0) return [];
    this.fireLeft = 2 + this.random();
    return this.lay(waters);
  }

  /**
   * AIShip::Fire: at the nearest enemy each loaded battery bears on, ahead of her by the balls' flight. Every cannon
   * left on an enemy fort is a mark too, aimed at a metre low.
   */
  lay({ ships, isEnemy, forts = [] }: Waters): Shot[] {
    const { ship, random } = this;
    const { helm } = ship;
    const range = maxRange(ship.gun, ship.shot);
    const marks: { x: number; z: number; yaw: number; speed: number; height?: number }[] = [
      ...ships.filter((s) => s !== ship && !s.sinking && isEnemy(ship, s)).map(({ helm: { x, z, yaw, speed } }) => ({ x, z, yaw, speed })),
      ...forts
        .filter((f) => isEnemy(ship, f.owner))
        .flatMap((f) => f.cannons.filter((c) => c.damage < 100).map((c) => ({ x: c.x, z: c.z, yaw: 0, speed: 0, height: c.y - 1 }))),
    ];
    const targets = marks.filter((m) => far(helm, m) <= range).sort((a, b) => far(helm, a) - far(helm, b));
    const shots: Shot[] = [];
    for (const target of targets) {
      const d = far(helm, target);
      const bearing = Math.atan2(target.x - helm.x, target.z - helm.z);
      const side = ship.bears(bearing)?.side;
      if (side === undefined || !ship.ready(side) || shots.some((s) => s.side === side)) continue;
      if (this.friendInTheWay(ships, isEnemy, bearing, d)) continue;
      const flight = d / (ship.gun.speed * ship.shot.speedV0);
      const lead = forward(target.yaw);
      const run = target.speed * KNOTS_TO_METRES * flight;
      // Ship_GetBortFireDelta: a poor gun layer is out by up to 140 metres at 800.
      const wide = Math.max(0, 1 - ship.accuracy / 10) * 140 * Math.min(1, d / 800);
      const astray = forward(random() * Math.PI * 2);
      const at = { x: target.x + lead.x * run + astray.x * wide, z: target.z + lead.z * run + astray.z * wide };
      shots.push({ side, turn: wrap(Math.atan2(at.x - helm.x, at.z - helm.z) - helm.yaw - BATTERIES[side].dir), distance: far(helm, at), ...(target.height !== undefined && { height: target.height }) });
    }
    return shots;
  }

  /** A ship she is not at war with, on the line of fire or eight degrees to either side of it. */
  private friendInTheWay(ships: Warship[], isEnemy: Waters["isEnemy"], bearing: number, distance: number): boolean {
    const { ship } = this;
    const { helm } = ship;
    const others = ships.filter((s) => s !== ship && !s.sinking && !isEnemy(ship, s)).map((s) => outline(s, 0));
    return [0, LINE_SPREAD, -LINE_SPREAD].some((turn) => {
      const dir = forward(bearing + turn);
      const to = { x: helm.x + dir.x * distance, z: helm.z + dir.z * distance };
      return others.some((hull) => hitShare(helm, to, hull) < 1);
    });
  }
}

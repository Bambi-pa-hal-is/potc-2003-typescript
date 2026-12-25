import * as THREE from "three";
import type { Lighting } from "./assets";
import { Character } from "./character";

/**
 * PEOPLES_ON_SHIP.dll: the sailors on every deck at sea. shipWalk.c hands it a walk map for each kind of ship, points
 * joined by paths, and each sailor goes from point to point on it, runs, works, serves a gun or climbs the shrouds.
 */

/** seaPeople.h: what the ship is about, which decides how many hands are on deck and what they do. */
export const SHIP_SAIL = 0;
export const SHIP_WAR = 1;
export const SHIP_STORM = 2;

/** What a point of the walk map is, from the last array of the *_walk.c files. */
export const DECK = 0;
export const GUN = 1;
export const HATCH = 3;
export const SHROUD_TOP = 4;
export const SHROUD_FOOT = 5;
export const YARD = 6;

export interface WalkMap {
  points: { x: number; y: number; z: number; type: number }[];
  paths: [number, number][];
}

/** AI_MESSAGE_ADD_SHIP's arrays. A path is from * 256 + to; those that are not above nought, or lead nowhere, are left out. */
export function walkMap(count: number, verts: number[], graph: number[], types: number[]): WalkMap {
  const points = Array.from({ length: count }, (_, i) => ({ x: verts[i * 3], y: verts[i * 3 + 1], z: verts[i * 3 + 2], type: types[i] }));
  const paths = graph.filter((p) => p > 0 && p >> 8 < count && (p & 255) < count).map((p): [number, number] => [p >> 8, p & 255]);
  return { points, paths: paths.slice(0, MAX_PATHS) };
}

const MAX_PATHS = 300;
const MAX_CREW = 100;
/** The share of the hands on deck, by what the ship is about. */
const SHARE = [0.3, 0.5, 0.1];
/** The chance of each thing to do next: walk, two unused, run, four kinds of work, serve a gun. */
const CHANCES = [
  [0.7, 0, 0, 0.1, 0.05, 0.05, 0.05, 0.05, 0],
  [0, 0, 0, 0.5, 0, 0, 0, 0, 0.99],
  [0.1, 0, 0, 0.9, 0, 0, 0, 0, 0],
];
/** The chance of going up the shrouds, for a sailor beside them. */
const CLIMB = [0.3, 0.1, 0.05];

/** Lo_Man.ani's own "Walk speed" and "Turn speed", in metres and radians a second. */
const WALK_SPEED = 1.3;
const TURN_SPEED = 5.5;
const SPREAD = 0.35;
const FACING = 0.35;

const enum Do { Walk, TurnRight, TurnLeft, Run, Work1, Work2, Work3, Work4, Reload, ToShroud, Climb, ToYard, AtYard, FromYard, ClimbDown, OffShroud }

const WORK = new Map<Do, string>([[Do.Work1, "action1"], [Do.Work2, "action2"], [Do.Work3, "action3"], [Do.Work4, "action4"], [Do.AtYard, "action1"], [Do.Reload, "reload"]]);
const NEXT_ALOFT = new Map<Do, Do>([[Do.ToShroud, Do.Climb], [Do.Climb, Do.ToYard], [Do.ToYard, Do.AtYard], [Do.AtYard, Do.FromYard], [Do.FromYard, Do.ClimbDown], [Do.ClimbDown, Do.OffShroud]]);

/** One sailor's place and work. The clip is played by whoever draws them, who says when it is over. */
export class Sailor {
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  /** The clip to play, and a count that goes up each time it is to start. */
  clip = "walk";
  starts = 0;
  doing: Do = Do.Run;
  from = 0;
  to = 0;
  private dir = [0, 0, 0];
  private speed = 0;
  private wanted = 0;

  constructor(private readonly crew: Crew, at: number) {
    this.from = this.to = at;
    Object.assign(this, crew.place(at));
    this.head(crew.neighbour(at, () => true));
    this.next();
  }

  /** PeopleOnShip::Execute for one sailor. */
  step(dt: number, clipOver: boolean): void {
    if (!this.goOn(dt, clipOver)) this.next();
  }

  private goOn(dt: number, clipOver: boolean): boolean {
    switch (this.doing) {
      case Do.TurnRight:
      case Do.TurnLeft:
        if (Math.abs(this.yaw - this.wanted) < FACING) return false;
        // The way round is chosen once; past the back of the circle it comes round again.
        this.yaw += dt * this.speed;
        if (this.yaw > Math.PI) this.yaw -= 2 * Math.PI;
        if (this.yaw < -Math.PI) this.yaw += 2 * Math.PI;
        return true;
      case Do.Work1:
      case Do.Work2:
      case Do.Work3:
      case Do.Work4:
      case Do.AtYard:
        return !clipOver;
      case Do.Reload:
        if (clipOver) this.crew.manned.delete(this.from);
        return !clipOver;
      default:
        return this.go(dt);
    }
  }

  /** A step along the path, until it would lead away from its end. */
  private go(dt: number): boolean {
    const end = this.crew.place(this.to);
    const step = dt * this.speed;
    const x = this.x + this.dir[0] * step;
    const y = this.y + this.dir[1] * step;
    const z = this.z + this.dir[2] * step;
    const now = (this.x - end.x) ** 2 + (this.y - end.y) ** 2 + (this.z - end.z) ** 2;
    const then = (x - end.x) ** 2 + (y - end.y) ** 2 + (z - end.z) ** 2;
    if (then < now) {
      Object.assign(this, { x, y, z });
      return true;
    }
    this.from = this.to;
    return false;
  }

  private next(): void {
    const { crew } = this;
    const aloft = NEXT_ALOFT.get(this.doing);
    if (this.doing === Do.Walk || this.doing === Do.Run) this.doing = Do.TurnRight;
    else if (aloft !== undefined) this.doing = aloft;
    else this.choose();

    const clip = WORK.get(this.doing);
    if (clip) return this.play(clip);
    switch (this.doing) {
      case Do.Walk:
        this.head(this.to);
        this.speed = crew.pace();
        return this.play("walk");
      case Do.TurnRight:
      case Do.TurnLeft: {
        this.from = this.to;
        this.to = crew.neighbour(this.from, (type) => type !== SHROUD_FOOT);
        this.wanted = this.bearing(this.to);
        const right = this.wanted - this.yaw >= 0;
        this.doing = right ? Do.TurnRight : Do.TurnLeft;
        this.speed = right ? TURN_SPEED : -TURN_SPEED;
        return this.play(right ? "turn_right" : "turn_left");
      }
      case Do.ToShroud:
        this.to = crew.neighbour(this.from, (type) => type === SHROUD_FOOT);
        break;
      case Do.Climb:
        this.to = crew.neighbour(this.from, (type) => type === SHROUD_TOP);
        this.head(this.to);
        this.yaw = this.x >= 0 ? 1.5 * Math.PI : 0.5 * Math.PI; // facing inboard, up the ratlines
        this.speed = crew.pace() / 2;
        return this.play("crawl");
      case Do.ToYard:
        this.to = crew.neighbour(this.from, (type) => type === YARD);
        this.head(this.to);
        return this.play("crawl");
      case Do.FromYard:
        this.to = crew.neighbour(this.from, (type) => type === SHROUD_TOP);
        this.head(this.to);
        this.yaw = Math.trunc(this.yaw / (Math.PI / 2)) * (Math.PI / 2) + Math.PI;
        return this.play("crawl_down");
      case Do.ClimbDown:
        this.to = crew.neighbour(this.from, (type) => type === SHROUD_FOOT);
        this.head(this.to);
        this.yaw += Math.PI;
        return this.play("crawl_down");
      case Do.OffShroud:
        this.to = crew.neighbour(this.from, (type) => type === DECK);
        if (this.to === this.from) this.to = crew.neighbour(this.from, (type) => type === GUN);
        break;
    }
    this.head(this.to);
    this.speed = 2 * crew.pace();
    this.play("run");
  }

  private choose(): void {
    const { crew } = this;
    if (this.doing !== Do.Reload) {
      const beside = crew.neighbour(this.from, () => true);
      this.doing = crew.choose(crew.map.points[beside].type === SHROUD_FOOT);
    }
    if (this.doing === Do.Reload && crew.map.points[this.from].type === GUN && !crew.manned.has(this.from)) {
      crew.manned.add(this.from);
      this.yaw = this.x >= 0 ? Math.PI / 2 : -Math.PI / 2; // facing out, over the gun
      return;
    }
    while (this.doing === Do.Reload) this.doing = crew.choose(false);
  }

  private bearing(point: number): number {
    const end = this.crew.place(point);
    return Math.atan2(end.x - this.x, end.z - this.z);
  }

  private head(point: number): void {
    const end = this.crew.place(point);
    const way = [end.x - this.x, end.y - this.y, end.z - this.z];
    const length = Math.hypot(...way);
    this.dir = length > 0 ? way.map((v) => v / length) : [0, 0, 0];
    this.yaw = Math.atan2(this.dir[0], this.dir[2]);
  }

  private play(clip: string): void {
    this.clip = clip;
    this.starts++;
  }
}

/** One ship's hands. */
export class Crew {
  readonly sailors: Sailor[] = [];
  /** Guns somebody is loading. */
  readonly manned = new Set<number>();
  /** ceil(5 ln(crew)), to a hundred: how many there would be with all hands on deck. */
  readonly hands: number;
  private mode = -1;

  constructor(readonly map: WalkMap, quantity: number, readonly random: () => number = Math.random) {
    this.hands = quantity >= 1 ? Math.min(MAX_CREW, Math.ceil(5 * Math.log(quantity))) : 0;
  }

  /** More come up when the ship clears for action. They never go below again. */
  setMode(mode: number): void {
    if (mode === this.mode || !this.map.points.length) return;
    this.mode = mode;
    const wanted = Math.trunc(this.hands * Math.fround(SHARE[mode]));
    const { points, paths } = this.map;
    const first = points.findIndex((p) => p.type === HATCH);
    const last = points.map((p) => p.type).lastIndexOf(HATCH);
    const starting = this.sailors.length === 0;
    while (this.sailors.length < wanted) {
      let at = this.random() < 0.5 ? first : last;
      if (starting || at < 0) {
        const deck = paths.flat().filter((i) => points[i].type === DECK);
        at = deck.length ? this.pick(deck) : 0;
      }
      this.sailors.push(new Sailor(this, at));
    }
  }

  place(point: number): { x: number; y: number; z: number } {
    const { x, y, z } = this.map.points[point];
    return { x, y, z };
  }

  /** A point next to this one, of the kind asked for, or the point itself if there is none. */
  neighbour(point: number, wanted: (type: number) => boolean): number {
    const found: number[] = [];
    for (const [a, b] of this.map.paths) {
      if (a === b) continue;
      if (a === point && wanted(this.map.points[b].type)) found.push(b);
      if (b === point && wanted(this.map.points[a].type)) found.push(a);
    }
    return found.length ? this.pick(found) : point;
  }

  choose(besideShrouds: boolean): Do {
    const roll = Math.floor(this.random() * 100);
    if (besideShrouds) return roll < Math.trunc(CLIMB[this.mode] * 100) ? Do.ToShroud : Do.Run;
    let sum = 0;
    for (let i = 0; i < CHANCES[this.mode].length; i++) {
      sum += Math.round(CHANCES[this.mode][i] * 100);
      if (roll < sum) return i;
    }
    return Do.Walk;
  }

  pace(): number {
    return WALK_SPEED * (1 + SPREAD * (this.random() - 0.5));
  }

  private pick(list: number[]): number {
    return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))];
  }
}

const MODELS = ["Lo_Man_1", "Lo_Man_2", "Lo_Man_3", "Lo_Man_Kamzol_1", "Lo_Man_Kamzol_2", "Lo_Man_Kamzol_3"];
/** Realize leaves out a sailor for whom distance squared * tan(half the field of view) is over this. */
const SIGHT = 22500;

/** One ship's hands, drawn. Kept out of the ship's own group, as her flags are, so she can go down without them. */
export class ShipCrew {
  readonly group = new THREE.Group();
  private readonly figures: { body: Character | null; starts: number }[] = [];
  private gone = false;

  constructor(readonly crew: Crew, private readonly lighting: Lighting, private readonly skeletons: boolean) {
    this.group.matrixAutoUpdate = false;
  }

  /** ship is her matrix and eye the camera, both in the level's frame. */
  update(dt: number, mode: number, ship: THREE.Matrix4, eye: THREE.Vector3, fov: number, seen: boolean): void {
    this.crew.setMode(mode);
    this.group.visible = seen;
    this.group.matrix.copy(ship);
    this.group.matrixWorldNeedsUpdate = true;
    const near = eye.clone().applyMatrix4(ship.clone().invert());
    const reach = SIGHT / Math.tan(fov / 2);
    this.crew.sailors.forEach((sailor, i) => {
      const figure = (this.figures[i] ??= this.enlist());
      const { body } = figure;
      // Until the model is in, a sailor stands where they are.
      if (!body) return;
      sailor.step(dt, body.animator.finished && figure.starts === sailor.starts);
      if (figure.starts !== sailor.starts) {
        figure.starts = sailor.starts;
        const loop = body.animator.ani.actions.get(sailor.clip)?.loop ?? true;
        body.animator.play(sailor.clip, { loop, restart: !loop, blend: 0 });
      }
      const { group } = body;
      group.visible = seen && (sailor.x - near.x) ** 2 + (sailor.y - near.y) ** 2 + (sailor.z - near.z) ** 2 <= reach;
      if (!group.visible) return body.animator.pass(dt);
      group.position.set(sailor.x, sailor.y, sailor.z);
      group.rotation.y = sailor.yaw;
      body.update(dt);
    });
  }

  private enlist(): { body: Character | null; starts: number } {
    const figure: { body: Character | null; starts: number } = { body: null, starts: -1 };
    const model = this.skeletons ? "Lo_Skeleton" : MODELS[Math.floor(Math.random() * MODELS.length)];
    void Character.load(model, "Lo_Man", this.lighting, "LowCharacters").then((body) => {
      if (!body) return;
      if (this.gone) return body.dispose();
      body.group.visible = false;
      this.group.add(body.group);
      figure.body = body;
    });
    return figure;
  }

  dispose(): void {
    this.gone = true;
    for (const { body } of this.figures) body?.dispose();
    this.group.removeFromParent();
  }
}

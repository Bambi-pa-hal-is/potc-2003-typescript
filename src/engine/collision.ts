/**
 * Ships touching ships and land, from touch.dll, with SHIP's contour and keel (ship_utils.cpp) and the blows of
 * Ship_Ship2ShipCollision, Ship_Ship2IslandCollision and Ship_OnStrandNext in AIShip.c.
 */
import * as THREE from "three";
import { KNOTS_TO_METRES, type Helm } from "./sailing";
import type { Warship } from "./seabattle";

/** A point of the hull from above: across to starboard's side of x, along towards the bow. */
export interface HullPoint {
  across: number;
  along: number;
}

export interface KeelPoint {
  y: number;
  along: number;
}

/** Touch.CollisionDepth in sea.c: land is where the depth map says the bed is no deeper than this. */
export const COLLISION_DEPTH = -10;
/** SHIP's strand check: the bed, raised this much, against the keel. */
const STRAND_RISE = 10;
const CONTOUR_STEP = 2;
const CONTOUR_WIDER = 1.1;
/** The most steps the hulls are moved apart by at once, and their length in metres and turn in radians. */
const PART_STEPS = 1024;
const PART_METRES = 0.02;
const PART_TURN = 0.001;

/** SHIP::BuildContour's own stand-in when the hull cannot be traced. The last two corners are read as mirrored. */
export function boxContour(length: number, beam: number): HullPoint[] {
  const side = [[0.8, 0.6], [1, -0.6], [0.8, -1]].map(([x, z]) => ({ across: x * beam, along: z * length }));
  return [{ across: 0, along: length }, ...side, ...side.map((p) => ({ across: -p.across, along: p.along })).reverse()];
}

/** The waterline every two metres, a tenth wider than it is, and five points under the keel. Null if a trace misses. */
export function traceHull(hull: THREE.Object3D): { contour: HullPoint[]; keel: KeelPoint[] } | null {
  const meshes: THREE.Mesh[] = [];
  const box = new THREE.Box3();
  hull.updateWorldMatrix(true, true);
  hull.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.parent !== hull) return;
    mesh.geometry.computeBoundingBox();
    box.union(mesh.geometry.boundingBox!);
    meshes.push(mesh);
  });
  if (!meshes.length) return null;
  const ray = new THREE.Raycaster();
  const hit = (from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 | null => {
    const origin = from.clone().applyMatrix4(hull.matrixWorld);
    const way = to.clone().applyMatrix4(hull.matrixWorld).sub(origin);
    ray.far = way.length();
    ray.set(origin, way.normalize());
    const [first] = ray.intersectObjects(meshes, false);
    return first ? hull.worldToLocal(first.point.clone()) : null;
  };
  const far = box.max.z - box.min.z + 5;
  const wide = box.max.x - box.min.x + 5;
  const stem = hit(new THREE.Vector3(0.05, 0, far), new THREE.Vector3(0, 0, 0));
  const stern = hit(new THREE.Vector3(0.01, 0, -far), new THREE.Vector3(0, 0, 0));
  if (!stem || !stern) return null;
  const length = stem.z - stern.z;
  const parts = Math.max(1, Math.trunc(length / CONTOUR_STEP));
  const step = length / parts;
  const side: HullPoint[] = [];
  for (let i = 1; i < parts; i++) {
    const z = stem.z - i * step;
    const p = hit(new THREE.Vector3(wide, 0, z), new THREE.Vector3(0, 0, z));
    if (p) side.push({ across: p.x * CONTOUR_WIDER, along: z });
  }
  if (!side.length) return null;
  const contour = [{ across: 0, along: stem.z }, ...side, { across: 0, along: stern.z }, ...side.map((p) => ({ across: -p.across, along: p.along })).reverse()];
  const keel: KeelPoint[] = [];
  for (const z of [(stem.z * 2) / 3, stem.z / 3, 0, stern.z / 3, (stern.z * 2) / 3]) {
    const p = hit(new THREE.Vector3(0, -100, z), new THREE.Vector3(0.001, 10, z));
    if (p) keel.push({ y: p.y, along: z });
  }
  return { contour, keel };
}

interface Placed {
  x: number;
  z: number;
  /** Metres a second. */
  vx: number;
  vz: number;
}

/** TOUCH's contour in the world, with how fast each point of it is going. */
function place(helm: Helm, contour: HullPoint[]): Placed[] {
  const s = Math.sin(helm.yaw);
  const c = Math.cos(helm.yaw);
  const run = helm.speed * KNOTS_TO_METRES;
  return contour.map(({ across, along }) => {
    const dx = across * c + along * s;
    const dz = along * c - across * s;
    return { x: helm.x + dx, z: helm.z + dz, vx: run * s + helm.rotate * dz, vz: run * c - helm.rotate * dx };
  });
}

function inside(p: { x: number; z: number }, shape: Placed[]): boolean {
  let odd = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const a = shape[i];
    const b = shape[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) odd = !odd;
  }
  return odd;
}

interface Blow {
  x: number;
  z: number;
  /** Knots, below nothing when the struck ship is running from the point faster than it follows. */
  power: number;
  /** The cosine between the point's way and the edge it struck. */
  slide: number;
  /** The way the point was going, and the way out of the edge it struck. */
  way: { x: number; z: number };
  out: { x: number; z: number };
}

/** TOUCH's test of one contour against another: the first moving point of a inside b. */
function strikes(a: Placed[], b: Placed[]): Blow | null {
  for (const p of a) {
    const speed = Math.hypot(p.vx, p.vz);
    if (speed < 1e-9 || !inside(p, b)) continue;
    const way = { x: p.vx / speed, z: p.vz / speed };
    let nearest = Infinity;
    let at = -1;
    let x = p.x;
    let z = p.z;
    for (let i = 0; i < b.length; i++) {
      const from = b[i];
      const to = b[(i + 1) % b.length];
      const ex = to.x - from.x;
      const ez = to.z - from.z;
      const cross = way.x * ez - way.z * ex;
      if (Math.abs(cross) < 1e-9) continue;
      const t = ((from.x - p.x) * ez - (from.z - p.z) * ex) / cross;
      if (Math.abs(t) >= nearest) continue;
      nearest = Math.abs(t);
      at = i;
      x = p.x + way.x * t;
      z = p.z + way.z * t;
    }
    if (at < 0) continue;
    const from = b[at];
    const to = b[(at + 1) % b.length];
    const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    const edge = { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    const middle = b.reduce((m, q) => ({ x: m.x + q.x / b.length, z: m.z + q.z / b.length }), { x: 0, z: 0 });
    let out = { x: -edge.z, z: edge.x };
    if (out.x * (from.x - middle.x) + out.z * (from.z - middle.z) < 0) out = { x: -out.x, z: -out.z };
    const power = (speed - (way.x * from.vx + way.z * from.vz)) / KNOTS_TO_METRES;
    return { x, z, power, slide: Math.abs(edge.x * way.x + edge.z * way.z), way, out };
  }
  return null;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** TOUCH::Impulse: what a push at a point does to a ship's way and her swing. */
function push(ship: Warship, at: { x: number; z: number }, way: { x: number; z: number }, power: number): void {
  const h = ship.helm;
  const s = Math.sin(h.yaw);
  const c = Math.cos(h.yaw);
  const dx = at.x - h.x;
  const dz = at.z - h.z;
  const across = dx * c - dz * s;
  const along = dx * s + dz * c;
  h.speed += (way.x * s + way.z * c) * clamp(1.1 - Math.abs(across / ship.type.beam)) * power;
  const from = Math.hypot(dx, dz);
  const towards = from ? -(dx * way.x + dz * way.z) / from : 0;
  h.rotate += (across * along < 0 ? 1 : -1) * clamp(1.1 - Math.abs(towards)) * power * 0.02;
}

/** Ship_ApplyHullHitpoints, with the perks of whoever struck her. */
function hurt(ship: Warship, hull: number, by?: Warship): void {
  ship.strain(hull, by?.perks.CannonProfessional ? 0.3 : by?.perks.HullDamageUp ? 0.15 : 0);
}

export interface ShipTouch {
  /** Knots of the harder blow, before it is shared. */
  power: number;
  slide: number;
  x: number;
  z: number;
}

/**
 * TOUCH::Collide and Ship_Ship2ShipCollision: (1 - slide) x power x 20 of hull, shared by weight so that the lighter
 * ship takes more; the push, along the striker's way for the one struck and back off her side for the striker; and
 * the hulls set apart. Masts are untouched: no module sends ShpMastDamage.
 */
export function ramShips(a: Warship, b: Warship): ShipTouch | null {
  const ha = a.helm;
  const hb = b.helm;
  const reach = a.type.length ** 2 + b.type.length ** 2;
  if ((ha.x - hb.x) ** 2 + (ha.z - hb.z) ** 2 > 4 * reach + 2.5) return null;
  const weightA = a.type.weight ?? 1;
  const weightB = b.type.weight ?? 1;
  const shareA = (weightB - weightA) / (2 * Math.max(weightA, weightB, 1)) + 0.5;
  const shareB = 1 - shareA;
  const A = place(ha, a.contour);
  const B = place(hb, b.contour);
  let touch: ShipTouch | null = null;
  for (const [blow, striker, struck, own, other] of [[strikes(A, B), a, b, shareA, shareB], [strikes(B, A), b, a, shareB, shareA]] as const) {
    if (!blow) continue;
    const { power, slide, x, z } = blow;
    for (const [ship, by, share] of [[struck, striker, other], [striker, struck, own]] as const) hurt(ship, (1 - slide) * Math.abs(power) * share * 20, by);
    push(struck, blow, blow.way, power * other);
    push(striker, blow, blow.out, power * own);
    if (!touch || Math.abs(power) > touch.power) touch = { power: Math.abs(power), slide, x, z };
  }
  const overlap = () => {
    const pa = place(ha, a.contour);
    const pb = place(hb, b.contour);
    return pa.some((p) => inside(p, pb)) || pb.some((p) => inside(p, pa));
  };
  for (let i = 0; i < PART_STEPS && overlap(); i++) {
    touch ??= { power: 0, slide: 1, x: (ha.x + hb.x) / 2, z: (ha.z + hb.z) / 2 };
    const apart = Math.hypot(hb.x - ha.x, hb.z - ha.z);
    const x = apart ? (hb.x - ha.x) / apart : 1;
    const z = apart ? (hb.z - ha.z) / apart : 0;
    ha.x -= x * PART_METRES * shareA;
    ha.z -= z * PART_METRES * shareA;
    hb.x += x * PART_METRES * shareB;
    hb.z += z * PART_METRES * shareB;
  }
  return touch;
}

/**
 * Ship_Ship2IslandCollision: power x 3 of hull. TOUCH gives land no slide, so a scrape hurts as much as a blow head
 * on; the push is from the point that touched towards her middle, so a scrape along her side leaves her way on.
 */
export function strikeLand(ship: Warship, land: (x: number, z: number) => boolean): ShipTouch | null {
  const h = ship.helm;
  let touch: ShipTouch | null = null;
  for (let i = 0; i <= PART_STEPS; i++) {
    const p = place(h, ship.contour).find((q) => land(q.x, q.z));
    if (!p) break;
    const dx = p.x - h.x;
    const dz = p.z - h.z;
    const from = Math.hypot(dx, dz) || 1;
    if (!touch) {
      const power = Math.hypot(p.vx, p.vz) / KNOTS_TO_METRES;
      touch = { power, slide: 0, x: p.x, z: p.z };
      hurt(ship, power * 3);
      push(ship, p, { x: -dx / from, z: -dz / from }, power);
    }
    const across = dx * Math.cos(h.yaw) - dz * Math.sin(h.yaw);
    const along = dx * Math.sin(h.yaw) + dz * Math.cos(h.yaw);
    h.x -= (dx / from) * PART_METRES;
    h.z -= (dz / from) * PART_METRES;
    h.yaw += across * along < 0 ? PART_TURN : -PART_TURN;
  }
  return touch;
}

/** SHIP's strand check: over ground too deep to stop her, but not deep enough for her keel. */
export function onStrand(ship: Warship, y: number, depth: (x: number, z: number) => number): boolean {
  const h = ship.helm;
  return ship.keel.some((k) => {
    const bed = depth(h.x + Math.sin(h.yaw) * k.along, h.z + Math.cos(h.yaw) * k.along);
    return bed < COLLISION_DEPTH && bed + STRAND_RISE >= y + k.y;
  });
}

/** Ship_OnStrandNext, every 100 to 200 ms while she is on it: 4 x speed / 7 of hull, unless SandbankManeuver is on. */
export function grind(ship: Warship): void {
  if (!ship.perks.SandbankManeuver) hurt(ship, Math.max(0, (4 * ship.helm.speed) / 7));
}

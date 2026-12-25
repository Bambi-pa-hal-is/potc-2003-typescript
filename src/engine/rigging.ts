import * as THREE from "three";

/**
 * rigging.dll's ROPE and VANT (storm-engine's rope.cpp and vant.cpp) with rigging.ini: the ship's running rigging,
 * a rope from each "ropeb" locator to its "ropee", and her shrouds, a ladder of ratlines from a beam between the
 * hull's "vantNl" and "vantNr" up to a deadeye triangle under the mast's "vantNu", with five ropes down each side.
 * The shrouds are built once in ship space, as no mast falls in the shipped game. The ropes are hung again each
 * frame: they sag and swing, and their ends follow the yards.
 */

const ROPE_WIDTH = 0.025; // [ROPES] fWIDTH
const ROPE_TEX_HEIGHT = 0.2; // fTexHeight: rope length to one repeat of the texture
const ROPE_SEGMENT = 2; // fSEG_LENGTH
const ROPE_CONE = 0.01; // fEND_LENGTH: the point at each end
const ROPE_SAG = 0.1; // fWAVE
const ROPE_SHORT_SAG = 0.2; // of fWAVE, for a rope of one or two segments
const ROPE_CLOCK = 0.02 * 1000; // ROPE::Execute's 0.02 a millisecond, a second
const ROPE_DEEP_SPEED = 0.15 * ROPE_CLOCK; // fDeepChangeSpeed, radians a second
const ROPE_ROTATE_SPEED = 0.08 * ROPE_CLOCK; // fRotateSpeed
const ROPE_DEEP_MIN = 1; // fMinDeepMul
const ROPE_DEEP_VAR = 0.7; // fVarDeepMul
const ROPE_ROTATE_ANGLE = 0.5; // fRotateAng
const ROPE_SIDES = 5;
const VANT_WIDTH = 0.07; // [VANTS] fWidth
const VANT_ROPES = 5; // fRopeQuant
const H_ROPE_X: [number, number] = [0.5, 1]; // fHRopeXbeg, fHRopeXend: the ratlines' part of vant.tga
const TREANG_X: [number, number] = [0.125, 0.5];
const TREANG_Y: [number, number] = [0, 0.9];
const BALK_Y: [number, number] = [0.9, 1];
const V_ROPE_X: [number, number] = [0, 0.125];
const TREANG_WIDTH = 1.2; // fTreangWidth: upWidth
const TREANG_HEIGHT = 1; // fTreangHeight: upHeight
const H_ROPE_HEIGHT = 1; // fHRopeHeight
const V_ROPE_HEIGHT = 1;
const BALK_HEIGHT = 0.05; // fBalkHeight

/** An end of a rope: a place on one of the ship's nodes, and the node's place in ship space. */
export interface RopeEnd {
  at: THREE.Vector3;
  toShip: THREE.Matrix4;
  /** The locator's group: "saild_1" when the rope is a sail's sheet. */
  group: string;
}

/** One model's rigging: ropes by number, each end on its node, and shrouds by number, in ship space. */
export interface RiggingPoints {
  ropes: Map<number, { b?: RopeEnd; e?: RopeEnd }>;
  vants: Map<number, { l?: THREE.Vector3; r?: THREE.Vector3; u?: THREE.Vector3 }>;
}

export function emptyRigging(): RiggingPoints {
  return { ropes: new Map(), vants: new Map() };
}

/** Sorts a locator, placed on its node, into the rigging: ropebN, ropeeN, vantNl, vantNr, vantNu. */
export function addRiggingLabel(points: RiggingPoints, name: string, at: THREE.Vector3, toShip = new THREE.Matrix4(), group = ""): void {
  const rope = /^rope([be])(\d+)$/i.exec(name);
  if (rope) {
    const n = Number(rope[2]);
    const r = points.ropes.get(n) ?? {};
    r[rope[1].toLowerCase() as "b" | "e"] = { at, toShip, group: group.toLowerCase() };
    points.ropes.set(n, r);
    return;
  }
  const vant = /^vant(\d+)([lru])$/i.exec(name);
  if (vant) {
    const n = Number(vant[1]);
    const v = points.vants.get(n) ?? {};
    v[vant[2].toLowerCase() as "l" | "r" | "u"] = at.clone().applyMatrix4(toShip);
    points.vants.set(n, v);
  }
}

/** A four-sided strand from a to b, its texture repeating every so many metres along it. */
function strand(out: { pos: number[]; uv: number[]; index: number[] }, a: THREE.Vector3, b: THREE.Vector3, radius: number, u: [number, number], repeat: number): void {
  const along = b.clone().sub(a);
  const length = along.length();
  if (length < 1e-4) return;
  along.normalize();
  const side = Math.abs(along.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(along).normalize() : new THREE.Vector3(1, 0, 0);
  const up = along.clone().cross(side).normalize();
  const first = out.pos.length / 3;
  const v = length / repeat;
  for (let k = 0; k <= 4; k++) {
    const t = (k / 4) * Math.PI * 2;
    const off = side.clone().multiplyScalar(Math.cos(t) * radius).add(up.clone().multiplyScalar(Math.sin(t) * radius));
    const uu = u[0] + ((u[1] - u[0]) * k) / 4;
    out.pos.push(a.x + off.x, a.y + off.y, a.z + off.z, b.x + off.x, b.y + off.y, b.z + off.z);
    out.uv.push(uu, 0, uu, v);
  }
  for (let k = 0; k < 4; k++) {
    const i = first + k * 2;
    out.index.push(i, i + 1, i + 3, i, i + 3, i + 2);
  }
}

interface Rope {
  b: RopeEnd;
  e: RopeEnd;
  segments: number;
  /** The five corners round the rope, and the point at its end, set for the way it runs when built (0x10013d40). */
  ring: Float32Array;
  cone: THREE.Vector3;
  sag: number;
  /** Where the sag's depth and its swing from side to side are in their turns. */
  deep: number;
  rotate: number;
  first: number;
}

/** ROPE: every numbered rope with both its ends, from 0.1 to 200 m long. */
export class Ropes {
  readonly geometry = new THREE.BufferGeometry();
  readonly ropes: Rope[] = [];
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(points: RiggingPoints) {
    const uv: number[] = [];
    const index: number[] = [];
    let first = 0;
    for (const { b, e } of points.ropes.values()) {
      if (!b || !e) continue;
      const along = this.to.copy(e.at).applyMatrix4(e.toShip).sub(this.from.copy(b.at).applyMatrix4(b.toShip)).clone();
      const length = along.length();
      if (length < 0.1 || length > 200) continue;
      const segments = Math.floor(length / ROPE_SEGMENT) + 1;
      const flat = Math.hypot(along.x, along.z);
      const [x, y, z] = [along.x / (flat || 1), along.y / length, along.z / (flat || 1)];
      const ring = new Float32Array(ROPE_SIDES * 3);
      for (let k = 0; k < ROPE_SIDES; k++) {
        const c = Math.cos((k * Math.PI * 2) / ROPE_SIDES) * ROPE_WIDTH * 0.5;
        const s = Math.sin((k * Math.PI * 2) / ROPE_SIDES) * ROPE_WIDTH * 0.5;
        // Across the rope and up from it. The DLL's own sum leaves the ring a little askew on a sloping rope.
        ring.set(flat < 1e-4 ? [s, 0, c] : [s * z - c * x * y, (c * flat) / length, -s * x - c * z * y], k * 3);
      }
      this.ropes.push({
        b, e, segments, ring, first,
        cone: along.clone().multiplyScalar(ROPE_CONE / length),
        sag: -ROPE_SAG * (segments < 3 ? ROPE_SHORT_SAG : 1),
        deep: 0,
        rotate: 0,
      });
      // The point, a ring at each segment's end, and the other point.
      const last = first + 1 + (segments + 1) * ROPE_SIDES;
      const v = length / ROPE_TEX_HEIGHT;
      const v0 = ROPE_CONE / ROPE_TEX_HEIGHT;
      uv.push(0, 0);
      for (let r = 0; r <= segments; r++)
        for (let k = 0; k < ROPE_SIDES; k++) uv.push(k < 3 ? k * 0.5 : 1 - (k - 2) / 3, v0 + ((v - v0) * r) / segments);
      uv.push(1, v);
      for (let k = 0; k < ROPE_SIDES; k++) {
        const next = (k + 1) % ROPE_SIDES;
        index.push(first, first + 1 + k, first + 1 + next);
        for (let r = 0; r < segments; r++) {
          const i = first + 1 + r * ROPE_SIDES;
          index.push(i + k, i + k + ROPE_SIDES, i + next, i + next, i + k + ROPE_SIDES, i + next + ROPE_SIDES);
        }
        index.push(last, last - ROPE_SIDES + k, last - ROPE_SIDES + next);
      }
      first = last + 1;
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(first * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    this.geometry.setIndex(index);
    this.update(0);
    this.geometry.computeBoundingBox();
  }

  /** 0x10013960: hangs every rope between where its ends are now, and swings it on. */
  update(dt: number): void {
    const position = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const out = position.array as Float32Array;
    const { from, to } = this;
    for (const r of this.ropes) {
      const depth = (Math.sin(r.deep) * ROPE_DEEP_VAR + ROPE_DEEP_MIN) * r.sag;
      const aside = Math.sin(Math.sin(r.rotate) * ROPE_ROTATE_ANGLE) * depth;
      r.deep += dt * ROPE_DEEP_SPEED;
      if (r.deep > Math.PI * 2) r.deep = 0;
      r.rotate += dt * ROPE_ROTATE_SPEED;
      if (r.rotate > Math.PI * 2) r.rotate = 0;
      from.copy(r.b.at).applyMatrix4(r.b.toShip);
      to.copy(r.e.at).applyMatrix4(r.e.toShip);
      const n = r.segments;
      let o = r.first * 3;
      out[o++] = from.x;
      out[o++] = from.y;
      out[o++] = from.z;
      from.add(r.cone);
      const sx = (to.x - r.cone.x - from.x) / n;
      const sy = (to.y - r.cone.y - from.y) / n;
      const sz = (to.z - r.cone.z - from.z) / n;
      for (let i = 0; i <= n; i++) {
        const hang = (4 * i * (n - i)) / (n * n);
        const x = from.x + sx * i + aside * hang;
        const y = from.y + sy * i + depth * hang;
        const z = from.z + sz * i;
        for (let k = 0; k < ROPE_SIDES * 3; k += 3) {
          out[o++] = x + r.ring[k];
          out[o++] = y + r.ring[k + 1];
          out[o++] = z + r.ring[k + 2];
        }
      }
      out[o++] = to.x;
      out[o++] = to.y;
      out[o++] = to.z;
    }
    position.needsUpdate = true;
  }
}

/** VANT_BASE::SetVertexes: the deadeye triangle, the ratlines, the beam, and the five ropes down each side. */
export function vantGeometry(points: RiggingPoints): THREE.BufferGeometry | null {
  const out = { pos: [] as number[], uv: [] as number[], index: [] as number[] };
  for (const v of points.vants.values()) {
    if (!v.l || !v.r || !v.u) continue;
    const { l, r, u } = v;
    const horz = r.clone().sub(l).normalize();
    const vert = l.clone().add(r).multiplyScalar(0.5).sub(u).normalize();
    const tl = u.clone().addScaledVector(horz, -TREANG_WIDTH / 2).addScaledVector(vert, TREANG_HEIGHT * (1 - BALK_HEIGHT));
    const tr = u.clone().addScaledVector(horz, TREANG_WIDTH / 2).addScaledVector(vert, TREANG_HEIGHT * (1 - BALK_HEIGHT));
    const fh = l.clone().add(r).multiplyScalar(0.5).distanceTo(u);
    const rungs = Math.round(fh / H_ROPE_HEIGHT);
    let i = out.pos.length / 3;
    // The triangle under the mast's deadeye.
    out.pos.push(u.x, u.y, u.z, tl.x, tl.y, tl.z, tr.x, tr.y, tr.z);
    out.uv.push((TREANG_X[0] + TREANG_X[1]) / 2, TREANG_Y[0], TREANG_X[0], TREANG_Y[1], TREANG_X[1], TREANG_Y[1]);
    out.index.push(i, i + 2, i + 1);
    i += 3;
    // The ratlines, from under the triangle down to the beam on the hull.
    out.pos.push(tl.x, tl.y, tl.z, tr.x, tr.y, tr.z, l.x, l.y, l.z, r.x, r.y, r.z);
    out.uv.push(H_ROPE_X[0], 0, H_ROPE_X[1], 0, H_ROPE_X[0], rungs, H_ROPE_X[1], rungs);
    out.index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    // The beam across the top of the ratlines.
    const bl = tl.clone().addScaledVector(vert, TREANG_HEIGHT * BALK_HEIGHT);
    const br = tr.clone().addScaledVector(vert, TREANG_HEIGHT * BALK_HEIGHT);
    i = out.pos.length / 3;
    out.pos.push(tl.x, tl.y, tl.z, tr.x, tr.y, tr.z, bl.x, bl.y, bl.z, br.x, br.y, br.z);
    out.uv.push(TREANG_X[0], BALK_Y[0], TREANG_X[1], BALK_Y[0], TREANG_X[0], BALK_Y[1], TREANG_X[1], BALK_Y[1]);
    out.index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    // Five ropes from the beam to the hull, spread across both.
    for (let k = 0; k < VANT_ROPES; k++) {
      const top = bl.clone().lerp(br, k / (VANT_ROPES - 1));
      const bottom = l.clone().lerp(r, k / (VANT_ROPES - 1));
      strand(out, top, bottom, VANT_WIDTH / 2, V_ROPE_X, V_ROPE_HEIGHT);
    }
  }
  return build(out);
}

function build(out: { pos: number[]; uv: number[]; index: number[] }): THREE.BufferGeometry | null {
  if (!out.index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(out.uv, 2));
  g.setIndex(out.index);
  g.computeVertexNormals();
  return g;
}

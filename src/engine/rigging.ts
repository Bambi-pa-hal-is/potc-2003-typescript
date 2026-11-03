import * as THREE from "three";

/**
 * rigging.dll's ROPE and VANT (storm-engine's rope.cpp and vant.cpp) with rigging.ini: the ship's running rigging,
 * a rope from each "ropeb" locator to its "ropee", and her shrouds, a ladder of ratlines from a beam between the
 * hull's "vantNl" and "vantNr" up to a deadeye triangle under the mast's "vantNu", with five ropes down each side.
 * Built once in ship space: nothing in the port brings a mast down yet.
 */

const ROPE_WIDTH = 0.025; // [ROPES] fWIDTH
const ROPE_TEX_HEIGHT = 0.2; // fTexHeight: rope length to one repeat of the texture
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

/** Ship-space points for one model's rigging: ropes by number and shrouds by number. */
export interface RiggingPoints {
  ropes: Map<number, { b?: THREE.Vector3; e?: THREE.Vector3 }>;
  vants: Map<number, { l?: THREE.Vector3; r?: THREE.Vector3; u?: THREE.Vector3 }>;
}

export function emptyRigging(): RiggingPoints {
  return { ropes: new Map(), vants: new Map() };
}

/** Sorts a locator into the rigging: ropebN, ropeeN, vantNl, vantNr, vantNu. */
export function addRiggingLabel(points: RiggingPoints, name: string, at: THREE.Vector3): void {
  const rope = /^rope([be])(\d+)$/i.exec(name);
  if (rope) {
    const n = Number(rope[2]);
    const r = points.ropes.get(n) ?? {};
    r[rope[1].toLowerCase() as "b" | "e"] = at;
    points.ropes.set(n, r);
    return;
  }
  const vant = /^vant(\d+)([lru])$/i.exec(name);
  if (vant) {
    const n = Number(vant[1]);
    const v = points.vants.get(n) ?? {};
    v[vant[2].toLowerCase() as "l" | "r" | "u"] = at;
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

/** ROPE: every numbered rope with both its ends. */
export function ropeGeometry(points: RiggingPoints): THREE.BufferGeometry | null {
  const out = { pos: [] as number[], uv: [] as number[], index: [] as number[] };
  for (const r of points.ropes.values()) if (r.b && r.e) strand(out, r.b, r.e, ROPE_WIDTH / 2, [0, 1], ROPE_TEX_HEIGHT);
  return build(out);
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

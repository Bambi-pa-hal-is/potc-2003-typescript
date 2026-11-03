import * as THREE from "three";

/**
 * Blot.dll's BLOTS (Blots.cpp; AddBlot at 0x10001880): where a ball strikes a hull, the hull's own triangles within a
 * box 0.6 either way of the hit, in the model's frame, are cut out and drawn again with blot.tga laid on along the
 * ball's line, 1.2 across: u and v are the offset across that line over 1.2, plus a half, clamped. blot.tga holds
 * four pictures, 2 by 2; each blot takes one at random and may be mirrored either way. A ship holds 256 of them
 * (BLOTS_MAX, the size of the blot table), the oldest giving way. The scripts' DeleteBlots takes them off as the
 * hull is mended.
 */

export const BLOT_HALF = 0.6;
export const MAX_BLOTS = 256;
const UV_SCALE = 1 / 1.2; // 0.8333333

type V3 = [number, number, number];

/** Sutherland-Hodgman against the box's six faces. */
export function clipToBox(poly: V3[], centre: V3, half: number): V3[] {
  let out = poly;
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [1, -1]) {
      const limit = centre[axis] + side * half;
      const inside = (p: V3) => side * (limit - p[axis]) >= 0;
      const next: V3[] = [];
      for (let i = 0; i < out.length; i++) {
        const a = out[i];
        const b = out[(i + 1) % out.length];
        const ina = inside(a);
        const inb = inside(b);
        if (ina) next.push(a);
        if (ina !== inb) {
          const t = (limit - a[axis]) / (b[axis] - a[axis]);
          next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
        }
      }
      out = next;
      if (out.length < 3) return [];
    }
  }
  return out;
}

/** The blot's frame: two unit vectors across the ball's line. */
export function blotAxes(dir: V3): { u: V3; v: V3 } {
  const d = new THREE.Vector3(...dir).normalize();
  const up = Math.abs(d.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(up, d).normalize();
  const v = new THREE.Vector3().crossVectors(d, u).normalize();
  return { u: [u.x, u.y, u.z], v: [v.x, v.y, v.z] };
}

/** One picture of the four, and whether it is mirrored, from the blot's random bits as AddBlot reads them. */
export function blotUv(du: number, dv: number, bits: number): [number, number] {
  let u = Math.min(1, Math.max(0, du * UV_SCALE + 0.5));
  let v = Math.min(1, Math.max(0, dv * UV_SCALE + 0.5));
  if (bits & 4) u = 1 - u;
  if (bits & 8) v = 1 - v;
  return [u * 0.5 + (bits & 1 ? 0.5 : 0), v * 0.5 + (bits & 2 ? 0.5 : 0)];
}

/** The triangles of one blot, in the hull's frame: positions and uvs, three vertices a triangle. */
export function makeBlot(triangles: Float32Array, at: V3, dir: V3, bits: number): { pos: number[]; uv: number[] } {
  const pos: number[] = [];
  const uv: number[] = [];
  const { u, v } = blotAxes(dir);
  const lo = [at[0] - BLOT_HALF, at[1] - BLOT_HALF, at[2] - BLOT_HALF];
  const hi = [at[0] + BLOT_HALF, at[1] + BLOT_HALF, at[2] + BLOT_HALF];
  for (let t = 0; t + 8 < triangles.length; t += 9) {
    let skip = false;
    for (let axis = 0; axis < 3 && !skip; axis++) {
      const a = triangles[t + axis];
      const b = triangles[t + 3 + axis];
      const c = triangles[t + 6 + axis];
      if (Math.max(a, b, c) < lo[axis] || Math.min(a, b, c) > hi[axis]) skip = true;
    }
    if (skip) continue;
    const poly = clipToBox(
      [
        [triangles[t], triangles[t + 1], triangles[t + 2]],
        [triangles[t + 3], triangles[t + 4], triangles[t + 5]],
        [triangles[t + 6], triangles[t + 7], triangles[t + 8]],
      ],
      at,
      BLOT_HALF,
    );
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const p of [poly[0], poly[k], poly[k + 1]]) {
        const d: V3 = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
        pos.push(p[0], p[1], p[2]);
        uv.push(...blotUv(d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2], bits));
      }
    }
  }
  return { pos, uv };
}

/** A ship's blots, as one mesh in the hull's frame, rebuilt when one is added or taken off. */
export class ShipBlots {
  readonly mesh: THREE.Mesh;
  private readonly blots: { pos: number[]; uv: number[] }[] = [];

  constructor(
    /** The hull's triangles in its own frame, nine numbers a triangle. */
    readonly triangles: Float32Array,
    texture: THREE.Texture,
    color: THREE.Color,
    private readonly random: () => number = Math.random,
  ) {
    const material = new THREE.MeshBasicMaterial({ map: texture, color, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.name = "blots";
    this.mesh.frustumCulled = false;
  }

  get count(): number {
    return this.blots.length;
  }

  /** Blots::Hit: at and dir in the hull's frame. */
  add(at: V3, dir: V3): boolean {
    const blot = makeBlot(this.triangles, at, dir, Math.floor(this.random() * 16));
    if (!blot.pos.length) return false;
    this.blots.push(blot);
    if (this.blots.length > MAX_BLOTS) this.blots.shift();
    this.rebuild();
    return true;
  }

  /** DeleteBlots: the newest go first. */
  remove(count: number): void {
    if (count <= 0 || !this.blots.length) return;
    this.blots.splice(Math.max(0, this.blots.length - count));
    this.rebuild();
  }

  private rebuild(): void {
    const pos = this.blots.flatMap((b) => b.pos);
    const uv = this.blots.flatMap((b) => b.uv);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** The hull's triangles in its own frame, from every mesh under it. */
export function hullTriangles(hull: THREE.Object3D): Float32Array {
  const out: number[] = [];
  hull.updateMatrixWorld(true);
  const toHull = new THREE.Matrix4().copy(hull.matrixWorld).invert();
  const p = new THREE.Vector3();
  hull.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.name === "rigging" || mesh.name === "blots") return;
    const g = mesh.geometry;
    const position = g.getAttribute("position");
    if (!position) return;
    const m = toHull.clone().multiply(mesh.matrixWorld);
    const index = g.index;
    const n = index ? index.count : position.count;
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(m);
      out.push(p.x, p.y, p.z);
    }
  });
  return new Float32Array(out);
}

/** Where a ray first meets the hull's triangles, or nothing: Möller-Trumbore over the lot. */
export function rayToHull(triangles: Float32Array, o: V3, d: V3, far: number): V3 | null {
  let best = far;
  for (let t = 0; t + 8 < triangles.length; t += 9) {
    const e1 = [triangles[t + 3] - triangles[t], triangles[t + 4] - triangles[t + 1], triangles[t + 5] - triangles[t + 2]];
    const e2 = [triangles[t + 6] - triangles[t], triangles[t + 7] - triangles[t + 1], triangles[t + 8] - triangles[t + 2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-9) continue;
    const inv = 1 / det;
    const s = [o[0] - triangles[t], o[1] - triangles[t + 1], o[2] - triangles[t + 2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
    if (v < 0 || u + v > 1) continue;
    const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
    if (dist > 0 && dist < best) best = dist;
  }
  return best < far ? [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best] : null;
}

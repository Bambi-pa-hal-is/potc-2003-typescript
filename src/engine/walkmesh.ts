import type { PtcFile } from "../formats/ptc";

export type Vec3 = { x: number; y: number; z: number };

/**
 * Character movement over a walk mesh, translated from Storm Engine's PtcData (GPL-3.0).
 * Characters move across connected triangles and slide along boundary edges.
 */
export class WalkMesh {
  private readonly ws: number;
  private readonly ls: number;
  /** Set by move when the character met a boundary edge. */
  isSlide = false;
  isBearing = false;

  constructor(readonly ptc: PtcFile) {
    this.ls = (ptc.max[2] - ptc.min[2]) / ptc.mapLength;
    this.ws = (ptc.max[0] - ptc.min[0]) / ptc.mapWidth;
  }

  private vx(i: number) {
    return this.ptc.vertices[i * 3];
  }
  private vy(i: number) {
    return this.ptc.vertices[i * 3 + 1];
  }
  private vz(i: number) {
    return this.ptc.vertices[i * 3 + 2];
  }

  height(node: number, x: number, z: number): number {
    const p = this.ptc;
    const n = p.normalIndex[node] * 3;
    const nx = p.normals[n];
    const ny = p.normals[n + 1];
    const nz = p.normals[n + 2];
    const v = p.indices[node * 3];
    const d = nx * this.vx(v) + ny * this.vy(v) + nz * this.vz(v);
    return (d - nx * x - nz * z) / ny + 0.0001;
  }

  /** The footstep sound for a triangle: its snd_wood material becomes step_wood. */
  stepSound(node: number): string {
    const material = node >= 0 ? this.ptc.materials[this.ptc.materialIndex[node]] : undefined;
    return material?.startsWith("snd_") ? `step_${material.slice(4)}` : "step_ground";
  }

  /** The triangle under pos whose surface is nearest in height, or -1. */
  findNode(pos: Vec3): { node: number; y: number } {
    const p = this.ptc;
    const mapX = Math.trunc((pos.x - p.min[0]) / this.ws);
    const mapZ = Math.trunc((pos.z - p.min[2]) / this.ls);
    if (mapX < 0 || mapX >= p.mapWidth || mapZ < 0 || mapZ >= p.mapLength) return { node: -1, y: 0 };
    const cell = (mapZ * p.mapWidth + mapX) * 2;
    const start = p.map[cell];
    const size = p.map[cell + 1];
    let node = -1;
    let h = 0;
    let dist = -1;
    for (let i = 0; i < size; i++) {
      const t = p.mapIndices[start + i];
      if (!this.inside2D(t, pos.x, pos.z)) continue;
      const d = this.height(t, pos.x, pos.z);
      const delta = Math.abs(pos.y - d);
      if (dist < 0 || dist > delta) {
        dist = delta;
        h = d;
        node = t;
      }
    }
    return { node, y: h };
  }

  /** Closest triangle anywhere, for spawn points that sit just off the mesh. */
  findNearest(pos: Vec3): { node: number; y: number } {
    const p = this.ptc;
    let best = -1;
    let bestDist = Infinity;
    for (let t = 0; t < p.triangleCount; t++) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let j = 0; j < 3; j++) {
        const v = p.indices[t * 3 + j];
        cx += this.vx(v) / 3;
        cy += this.vy(v) / 3;
        cz += this.vz(v) / 3;
      }
      const d = (cx - pos.x) ** 2 + (cy - pos.y) ** 2 + (cz - pos.z) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    if (best < 0) return { node: -1, y: pos.y };
    return { node: best, y: this.height(best, pos.x, pos.z) };
  }

  /** The middle of the walkable triangle nearest this point: a place to stand for someone whose spot is inside furniture. */
  nearestPoint(pos: Vec3): Vec3 {
    const { node } = this.findNearest(pos);
    return node < 0 ? { ...pos } : this.centre(node);
  }

  /** The middle of a triangle. */
  centre(node: number): Vec3 {
    const p = this.ptc;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let j = 0; j < 3; j++) {
      const v = p.indices[node * 3 + j];
      x += this.vx(v) / 3;
      y += this.vy(v) / 3;
      z += this.vz(v) / 3;
    }
    return { x, y, z };
  }

  private inside2D(t: number, x: number, z: number): boolean {
    const p = this.ptc;
    for (let j = 0; j < 3; j++) {
      const a = p.indices[t * 3 + j];
      const b = p.indices[t * 3 + (j === 2 ? 0 : j + 1)];
      const nx = -(this.vz(b) - this.vz(a));
      const nz = this.vx(b) - this.vx(a);
      if (x * nx + z * nz > this.vx(a) * nx + this.vz(a) * nz) return false;
    }
    return true;
  }

  /** Moves pos toward `to`, updating pos in place. Returns the new triangle. */
  move(curNode: number, to: Vec3, pos: Vec3, depth = 0): number {
    this.isSlide = false;
    this.isBearing = false;
    if (curNode < 0) return -1;
    const p = this.ptc;
    let dirX = to.x - pos.x;
    let dirZ = to.z - pos.z;
    const ps = { ...pos };
    const firstNode = curNode;
    let dst = dirX * dirX + dirZ * dirZ;
    if (dst === 0 || depth > 32) {
      if (to.y !== pos.y) {
        const hy = this.height(curNode, pos.x, pos.z);
        pos.y = Math.max(to.y, hy);
      }
      return curNode;
    }
    dst = Math.sqrt(dst);
    dirX /= dst;
    dirZ /= dst;
    // Vertical plane through the path
    const ndX = dirZ;
    const ndZ = -dirX;
    const d = ndX * pos.x + ndZ * pos.z;
    let fromNode = -2;

    for (let loop = 0; loop < 256; loop++) {
      let insideAll = true;
      for (let j = 0; j < 3; j++) {
        const a = p.indices[curNode * 3 + j];
        const b = p.indices[curNode * 3 + (j === 2 ? 0 : j + 1)];
        let nx = -(this.vz(b) - this.vz(a));
        let nz = this.vx(b) - this.vx(a);
        const nl = Math.sqrt(nx * nx + nz * nz);
        if (!nl) continue;
        nx /= nl;
        nz /= nl;
        if (to.x * nx + to.z * nz > this.vx(a) * nx + this.vz(a) * nz) {
          insideAll = false;
          break;
        }
      }
      if (insideAll) {
        pos.x = to.x;
        pos.y = to.y;
        pos.z = to.z;
        const h = this.height(curNode, pos.x, pos.z);
        if (pos.y < h) {
          pos.y = h;
          this.isBearing = true;
        }
        return curNode;
      }

      // Find the edge the path leaves through
      let curEdge = -1;
      let pntX = 0;
      let pntZ = 0;
      for (let j = 0; j < 3; j++) {
        const nb = p.neighbours[curNode * 3 + j];
        if (nb === fromNode) continue;
        const a = p.indices[curNode * 3 + j];
        const b = p.indices[curNode * 3 + (j === 2 ? 0 : j + 1)];
        let d1 = ndX * this.vx(a) + ndZ * this.vz(a) - d;
        let d2 = ndX * this.vx(b) + ndZ * this.vz(b) - d;
        if (d1 * d2 > 0 || d1 - d2 === 0) continue;
        const k = Math.min(1, Math.max(0, d1 / (d1 - d2)));
        const px = this.vx(a) + (this.vx(b) - this.vx(a)) * k;
        const pz = this.vz(a) + (this.vz(b) - this.vz(a)) * k;
        d1 = dirX * (px - ps.x) + dirZ * (pz - ps.z);
        if (d1 < -0.00001) continue;
        d2 = dirX * (to.x - px) + dirZ * (to.z - pz);
        if (d2 < -0.00001) continue;
        curEdge = j;
        pntX = px;
        pntZ = pz;
        if (nb >= 0 || (d1 !== 0 && d2 !== 0)) break;
      }
      if (curEdge === -1) {
        this.isSlide = true;
        return firstNode;
      }

      const next = p.neighbours[curNode * 3 + curEdge];
      if (next >= 0) {
        fromNode = curNode;
        curNode = next;
        continue;
      }

      // A boundary: slide along it
      const a = p.indices[curNode * 3 + curEdge];
      const b = p.indices[curNode * 3 + (curEdge === 2 ? 0 : curEdge + 1)];
      let nx = -(this.vz(b) - this.vz(a));
      let nz = this.vx(b) - this.vx(a);
      const lengthSq = nx * nx + nz * nz;
      if (lengthSq === 0) {
        pos.x = pntX;
        pos.z = pntZ;
        return curNode;
      }
      const inv = 1 / Math.sqrt(lengthSq);
      nx *= inv;
      nz *= inv;
      let slide = nx * (to.x - pntX) + nz * (to.z - pntZ);
      if (slide > 0) slide += 0.001;
      if (slide < 0) slide -= 0.001;
      const newX = to.x - nx * slide;
      const newZ = to.z - nz * slide;
      if (newX === to.x && newZ === to.z) {
        this.isSlide = true;
        return firstNode;
      }
      const target: Vec3 = {
        x: pos.x + (newX - pos.x) * 0.99,
        y: pos.y + (to.y - pos.y) * 0.99,
        z: pos.z + (newZ - pos.z) * 0.99,
      };
      const result = this.move(firstNode, target, pos, depth + 1);
      this.isSlide = true;
      return result;
    }
    const hy = this.height(curNode, pos.x, pos.z);
    pos.y = Math.max(to.y, hy);
    return curNode;
  }

  /**
   * The next point to walk toward on the way to `to`, or null when no path exists. Follows the
   * walk mesh's precomputed path table, as the engine's characters do.
   */
  findPath(curNode: number, cur: Vec3, toNode: number, to: Vec3): Vec3 | null {
    if (curNode < 0 || toNode < 0) return null;
    return this.pathStep(0, curNode, cur, toNode, to);
  }

  private pathStep(step: number, curNode: number, cur: Vec3, toNode: number, to: Vec3): Vec3 | null {
    if (curNode === toNode || step >= 32) return to;
    const p = this.ptc;
    const line = curNode * p.lineSize;
    const edge = (p.pathTable[line + (toNode >> 2)] >> ((toNode & 3) * 2)) & 3;
    if (edge === 3) return null;
    const a = p.indices[curNode * 3 + edge];
    const b = p.indices[curNode * 3 + (edge + 1 < 3 ? edge + 1 : 0)];
    const vs: Vec3 = { x: this.vx(a), y: this.vy(a), z: this.vz(a) };
    const ve: Vec3 = { x: this.vx(b), y: this.vy(b), z: this.vz(b) };
    const next = p.neighbours[curNode * 3 + edge];
    if (next < 0) return null;
    const point = edgePoint(vs, ve, cur, to);
    const further = this.pathStep(step + 1, next, point, toNode, to);
    return further && edgePoint(vs, ve, cur, further);
  }

  /** Fraction of the segment before it crosses the mesh; above 1 when clear. */
  trace(s: Vec3, d: Vec3): number {
    const p = this.ptc;
    const mnX = Math.trunc((Math.min(s.x, d.x) - p.min[0]) / this.ws);
    const mnZ = Math.trunc((Math.min(s.z, d.z) - p.min[2]) / this.ls);
    const mxX = Math.trunc((Math.max(s.x, d.x) - p.min[0]) / this.ws);
    const mxZ = Math.trunc((Math.max(s.z, d.z) - p.min[2]) / this.ls);
    let k = 2;
    for (let zi = mnZ; zi <= mxZ; zi++) {
      if (zi < 0 || zi >= p.mapLength) continue;
      for (let xi = mnX; xi <= mxX; xi++) {
        if (xi < 0 || xi >= p.mapWidth) continue;
        const cell = (zi * p.mapWidth + xi) * 2;
        const start = p.map[cell];
        const size = p.map[cell + 1];
        for (let i = 0; i < size; i++) k = Math.min(k, this.traceTriangle(p.mapIndices[start + i], s, d));
      }
    }
    return k;
  }

  private traceTriangle(t: number, s: Vec3, d: Vec3): number {
    const p = this.ptc;
    const o = p.normalIndex[t] * 3;
    const nx = p.normals[o];
    const ny = p.normals[o + 1];
    const nz = p.normals[o + 2];
    const dot = (x: number, y: number, z: number) => nx * x + ny * y + nz * z;
    const i0 = p.indices[t * 3];
    const i1 = p.indices[t * 3 + 1];
    const i2 = p.indices[t * 3 + 2];
    const dst = dot(this.vx(i0), this.vy(i0), this.vz(i0));
    const d1 = dot(s.x, s.y, s.z) - dst;
    const d2 = dot(d.x, d.y, d.z) - dst;
    if (d1 * d2 > 0) return 2;
    const k = Math.min(1, Math.max(0, d1 - d2 !== 0 ? d1 / (d1 - d2) : 0));
    const px = s.x + (d.x - s.x) * k;
    const py = s.y + (d.y - s.y) * k;
    const pz = s.z + (d.z - s.z) * k;
    const outside = (a: number, b: number) => {
      const ex = this.vx(b) - this.vx(a);
      const ey = this.vy(b) - this.vy(a);
      const ez = this.vz(b) - this.vz(a);
      // edge cross normal
      const cx = ey * nz - ez * ny;
      const cy = ez * nx - ex * nz;
      const cz = ex * ny - ey * nx;
      return cx * (px - this.vx(a)) + cy * (py - this.vy(a)) + cz * (pz - this.vz(a)) > 0;
    };
    if (outside(i0, i1) || outside(i1, i2) || outside(i2, i0)) return 2;
    return k;
  }
}


const mix3 = (a: Vec3, b: Vec3, k: number): Vec3 => ({
  x: a.x + (b.x - a.x) * k,
  y: a.y + (b.y - a.y) * k,
  z: a.z + (b.z - a.z) * k,
});

/** The best point on edge vs-ve for a straight line from cur toward to. */
function edgePoint(vs: Vec3, ve: Vec3, cur: Vec3, to: Vec3): Vec3 {
  const ex = ve.x - vs.x;
  const ez = ve.z - vs.z;
  const length = Math.hypot(ex, ez);
  if (length === 0) return mix3(vs, ve, 0.5);
  const nx = ez / length;
  const nz = -ex / length;
  const dist = nx * vs.x + nz * vs.z;
  const dTo = to.x * nx + to.z * nz - dist;
  if (dTo > 0) {
    // Destination in front of the edge
    return mix3(vs, ve, (to.x - cur.x) * ex + (to.z - cur.z) * ez >= 0 ? 0.99 : 0.01);
  }
  const dCur = cur.x * nx + cur.z * nz - dist;
  if (dCur - dTo === 0) return mix3(vs, ve, 0.5);
  const crossing = mix3(cur, to, dCur / (dCur - dTo));
  const along = ((crossing.x - vs.x) * ex + (crossing.z - vs.z) * ez) / (length * length);
  return mix3(vs, ve, Math.min(0.999, Math.max(0.001, along)));
}

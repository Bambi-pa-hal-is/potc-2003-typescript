import * as THREE from "three";

/**
 * rigging.dll's FLAG (storm-engine's flag.cpp) with rigging.ini's [FLAGS]: each flag streams downwind from its edge on
 * the mast in 0.5 m segments, sagging 0.07 a segment, with two waves running along it, one lifting it and one
 * twisting it. A flag with four locators is a flag, with three a pennant ending in a point.
 */

const SEG_LEN = 0.5; // fSegLen
const MIN_SEGMENTS = 4;
const ALFA_DEPEND = 0.1;
const BETA_DEPEND = 0.15;
const ALFA_RAND = 0.1;
const BETA_RAND = 0.1;
const ALFA_MAX = 2.71;
const BETA_MAX = 2.95;
const ALFA_STEP = 0.2;
const BETA_STEP = 0.3;
const WIND_AM = 0.2; // fWindAm
const ROT_AM = 0.3; // fRotAm
const DOWN_VAL = 0.07; // fDownVal
const TEXTURES = 8; // TextureCount

/** procGetRiggingData's GetFlagTexNum, by nation: ENGLAND, FRANCE, SPAIN, PIRATE, HOLLAND, PORTUGAL. */
export const FLAG_PICTURE = [1, 2, 4, 5, 0, 3];

export interface FlagShape {
  /** The middle of the edge on the mast, and half that edge, in ship space. */
  start: THREE.Vector3;
  half: THREE.Vector3;
  /** Half the far edge's height; nothing for a pennant. */
  endHalf: number;
  segments: number;
  triangle: boolean;
}

/** FLAG::SetAdd: the flag's start, its length in segments and how it narrows, from its locators. */
export function flagShape(f: Record<string, THREE.Vector3>): FlagShape {
  const triangle = !f.f4;
  const startA = f.f1;
  const startB = triangle ? f.f2 : f.f4;
  const start = startA.clone().add(startB).multiplyScalar(0.5);
  const half = startA.clone().sub(start);
  const end = triangle ? f.f3 : f.f2.clone().add(f.f3).multiplyScalar(0.5);
  const endHalf = triangle ? 0 : f.f2.distanceTo(f.f3) / 2;
  const segments = Math.max(MIN_SEGMENTS, Math.floor(end.distanceTo(start) / SEG_LEN));
  return { start, half, endHalf, segments, triangle };
}

interface Flag {
  shape: FlagShape;
  alfa: number;
  beta: number;
  first: number;
  count: number;
}

export class ShipFlags {
  readonly mesh: THREE.Mesh;
  private readonly flags: Flag[] = [];
  private readonly position: THREE.BufferAttribute;

  constructor(
    locators: Record<string, THREE.Vector3>[],
    texture: THREE.Texture,
    nation: number,
    private readonly random: () => number = Math.random,
  ) {
    const positions: number[] = [];
    const uvs: number[] = [];
    const index: number[] = [];
    const picture = FLAG_PICTURE[nation] ?? 5;
    const u0 = picture / TEXTURES;
    for (const l of locators) {
      const shape = flagShape(l);
      const first = positions.length / 3;
      const n = shape.segments;
      const du = 1 / TEXTURES / (shape.triangle ? n + 1 : n);
      const dv = shape.triangle ? 0.5 / (n + 1) : 0;
      for (let i = 0; i <= n; i++) {
        positions.push(0, 0, 0, 0, 0, 0);
        uvs.push(u0 + i * du, i * dv, u0 + i * du, 1 - i * dv);
      }
      if (shape.triangle) {
        positions.push(0, 0, 0);
        uvs.push(u0 + (n + 1) * du, 0.5);
      }
      const count = positions.length / 3 - first;
      for (let i = 0; i + 2 < count; i++) index.push(first + i, first + i + 1, first + i + 2);
      this.flags.push({ shape, alfa: random() * Math.PI * 2, beta: random() * Math.PI * 2, first, count });
    }
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.Float32BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.5, fog: true }));
    this.mesh.frustumCulled = false;
  }

  get count(): number {
    return this.flags.length;
  }

  /** FLAG::Execute and DoMove. toWorld is the ship's frame; windAngle the way the wind blows, as the sails take it. */
  update(dt: number, toWorld: THREE.Matrix4, windAngle: number): void {
    const p = this.position.array as Float32Array;
    const xMul = Math.sin(windAngle);
    const zMul = Math.cos(windAngle);
    const step = dt * 20; // Delta_Time * 0.02, from milliseconds
    const rotate = new THREE.Matrix4().extractRotation(toWorld);
    for (const f of this.flags) {
      const { shape } = f;
      const n = shape.segments;
      f.alfa = (f.alfa + (ALFA_DEPEND + ALFA_RAND * this.random()) * step) % (Math.PI * 2);
      f.beta = (f.beta + (BETA_DEPEND + BETA_RAND * this.random()) * step) % (Math.PI * 2);
      let sA = Math.sin(-f.alfa);
      let cA = Math.cos(-f.alfa);
      let sB = Math.sin(-f.beta);
      let cB = Math.cos(-f.beta);
      const oldSa = sA;
      const oldCa = cA;
      const oldSb = sB;
      const tA = ALFA_STEP + ALFA_MAX / n;
      const tB = BETA_STEP + BETA_MAX / n;
      const sa = Math.sin(tA);
      const ca = Math.cos(tA);
      const sb = Math.sin(tB);
      const cb = Math.cos(tB);
      const pos = shape.start.clone().applyMatrix4(toWorld);
      const dh = shape.half.clone().applyMatrix4(rotate);
      const startHalf = shape.half.length();
      let h = startHalf;
      const shrink = (startHalf - shape.endHalf) / (shape.triangle ? n : n + 1);
      let o = f.first * 3;
      let dop = new THREE.Vector3();
      for (let i = 0; i <= n; i++) {
        const t = WIND_AM * (sA - oldSa);
        dop = new THREE.Vector3(t * zMul, WIND_AM * (cA - oldCa), t * xMul);
        p.set([pos.x + dop.x + dh.x, pos.y + dop.y + dh.y, pos.z + dop.z + dh.z, pos.x + dop.x - dh.x, pos.y + dop.y - dh.y, pos.z + dop.z - dh.z], o);
        o += 6;
        let tmp = sA;
        sA = sA * ca + sa * cA;
        cA = cA * ca - tmp * sa;
        tmp = sB;
        sB = sB * cb + sb * cB;
        cB = cB * cb - tmp * sb;
        h = Math.max(0, h - shrink);
        // The twist: the edge leans across the wind as the second wave passes.
        const lean = h * (sB - oldSb) * ROT_AM;
        if (Math.abs(lean) > h) dh.set(h * zMul, 0, h * xMul);
        else dh.set(lean * zMul, Math.sqrt(h * h - lean * lean), lean * xMul);
        pos.x += SEG_LEN * xMul;
        pos.y -= DOWN_VAL;
        pos.z += SEG_LEN * zMul;
      }
      if (shape.triangle) {
        const t = WIND_AM * (sA - oldSa);
        p.set([pos.x + t * zMul, pos.y - WIND_AM * (cA - oldCa), pos.z + t * xMul], o);
      }
    }
    this.position.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

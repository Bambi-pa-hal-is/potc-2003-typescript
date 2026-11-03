import * as THREE from "three";
import { depthCheck } from "./splash";

/**
 * WaterRings.dll (WaterRings.cpp), which Location.dll's characters call on each step in water: a ring of ring.tga
 * laid on the water where the foot came down, turned to the walker's heading with a little play (a third of pi
 * either way), growing from 0.4 to 3.4 either way over 2.8 seconds, its size activeTime * 3 / 2800 + 0.4, 0.01 above
 * the water. 25 at most; a step when all are in use leaves none. Each ring is a 3 by 3 grid over the left half of
 * ring.tga. Walking, running and swimming are told apart (the message's three flags), but the draw code that would
 * use them, and the ring's alpha, did not decompile: the port fades each ring out over its life. Drawn as
 * waterring.sha draws it: the picture's own colour, unlit, its alpha times the ring's.
 */

export const MAX_RINGS = 25;
export const RING_TIME = 2.8; // seconds: 2800 ms
const START_SIZE = 0.4;
const GROWTH = 3 / RING_TIME;

export type RingKind = "walk" | "run" | "swim";

export interface Ring {
  x: number;
  z: number;
  time: number;
  cos: number;
  sin: number;
  kind: RingKind;
}

/** The ring's half size at an age in seconds. */
export function ringSize(time: number): number {
  return START_SIZE + time * GROWTH;
}

/** The port's fade, as the original's alpha could not be read: full at the step, gone at the end. */
export function ringAlpha(time: number): number {
  return Math.max(0, 1 - time / RING_TIME);
}

const fragment = /* glsl */ `
  ${depthCheck}
  uniform sampler2D map;
  uniform vec3 ambient;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    hideBehindWorld();
    vec4 t = texture2D(map, vUv);
    gl_FragColor = vec4(t.rgb, t.a * vAlpha);
  }
`;

const vertex = /* glsl */ `
  attribute float alpha;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vUv = uv;
    vAlpha = alpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export class WaterRings {
  readonly rings: Ring[] = [];
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;
  private readonly alpha: THREE.BufferAttribute;

  constructor(
    texture: THREE.Texture,
    ambient: THREE.Color,
    sceneDepth: { value: THREE.Texture | null },
    viewport: { value: THREE.Vector2 },
    private readonly random: () => number = Math.random,
  ) {
    const verts = MAX_RINGS * 9;
    this.position = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.alpha = new THREE.BufferAttribute(new Float32Array(verts), 1).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(verts * 2);
    const index: number[] = [];
    for (let r = 0; r < MAX_RINGS; r++) {
      const base = r * 9;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) uv.set([i * 0.25, j * 0.5], (base + j * 3 + i) * 2);
      // WaterRings' own index order: two by two quads of the 3 by 3 grid.
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const a = base + j * 3 + i;
          index.push(a, a + 3, a + 4, a, a + 4, a + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("alpha", this.alpha);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { map: { value: texture }, ambient: { value: ambient }, sceneDepth, viewport },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = "waterrings";
  }

  /** The step message: where, which way the walker faces, and how they move. */
  add(x: number, z: number, yaw: number, kind: RingKind): boolean {
    if (this.rings.length >= MAX_RINGS) return false;
    const a = yaw + Math.PI + (this.random() - 0.5) * (Math.PI / 3) * 2;
    this.rings.push({ x, z, time: 0, cos: Math.cos(a), sin: Math.sin(a), kind });
    return true;
  }

  /** Realize: each ring grows on the water, and goes when its time is up. */
  update(dt: number, water: (x: number, z: number) => number): void {
    for (const r of this.rings) r.time += dt;
    for (let i = this.rings.length - 1; i >= 0; i--) if (this.rings[i].time >= RING_TIME) this.rings.splice(i, 1);
    const p = this.position.array as Float32Array;
    const al = this.alpha.array as Float32Array;
    al.fill(0);
    this.rings.forEach((r, k) => {
      const size = ringSize(r.time);
      const alpha = ringAlpha(r.time);
      for (let j = 0; j < 3; j++) {
        const fj = j - 1;
        for (let i = 0; i < 3; i++) {
          const fi = i - 1;
          const x = (fi * r.cos + fj * r.sin) * size + r.x;
          const z = (fj * r.cos - fi * r.sin) * size + r.z;
          const v = k * 9 + j * 3 + i;
          p.set([x, water(x, z) + 0.01, z], v * 3);
          al[v] = alpha;
        }
      }
    });
    this.position.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }

  clear(): void {
    this.rings.length = 0;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

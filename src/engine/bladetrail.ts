import * as THREE from "three";
import { overSea, type WorldDepth } from "./oversea";
import type { Vec3 } from "./walkmesh";

/** blade.dll: the streak a swung blade leaves, a strip through where its edge has been this last moment. */

const PAIRS = 64;
/**
 * What SetEquipedItemToCharacter (CharacterUtilite.c) sends with every blade, and 0x10002d2f puts in place of the DLL's own
 * blue to red: it looks for "blade.time" and "blade.colorstart", while the items have "param.time", so all get the same.
 */
const LIFE = 0.1;
const FRESH = [64 / 255, 64 / 255, 64 / 255, 64 / 255];
const OLD = [32 / 255, 32 / 255, 32 / 255, 0];

export class BladeTrail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly position = new THREE.BufferAttribute(new Float32Array(PAIRS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly colour = new THREE.BufferAttribute(new Float32Array(PAIRS * 2 * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly edges: { start: Vec3; end: Vec3; age: number }[] = [];

  constructor(depth: WorldDepth) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("glow", this.colour);
    const index: number[] = [];
    for (let i = 0; i + 1 < PAIRS; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      vertexShader: "attribute vec4 glow; varying vec4 vGlow; void main() { vGlow = glow; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: "varying vec4 vGlow; void main() { gl_FragColor = vGlow; }",
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = "bladetrail";
    overSea(this.mesh, material, depth);
  }

  /** Where the edge is now. The edge is always followed, so that a swing's streak starts whole. */
  update(dt: number, start: Vec3, end: Vec3, swinging: boolean): void {
    if (dt <= 0) return; // a held frame adds nothing
    for (const e of this.edges) e.age += dt;
    this.edges.unshift({ start, end, age: 0 });
    while (this.edges.length > PAIRS || this.edges[this.edges.length - 1].age >= LIFE) this.edges.pop();
    const n = this.edges.length;
    this.mesh.visible = swinging && n > 1;
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
    if (!this.mesh.visible) return;
    this.edges.forEach((e, i) => {
      const k = e.age / LIFE;
      const [r, g, b, a] = FRESH.map((c, j) => c + (OLD[j] - c) * k);
      this.position.setXYZ(i * 2, e.start.x, e.start.y, e.start.z);
      this.position.setXYZ(i * 2 + 1, e.end.x, e.end.y, e.end.z);
      this.colour.setXYZW(i * 2, r, g, b, a);
      this.colour.setXYZW(i * 2 + 1, r, g, b, a);
    });
    this.position.needsUpdate = this.colour.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

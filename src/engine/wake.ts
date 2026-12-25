/**
 * SEA.dll's ShipTrail: the wake behind every ship, a widening band that lifts the alpha of the sea's own foam. The
 * original tests every vertex of the sea against every stretch of every wake; here they are drawn from above into a
 * map round the eye, which the sea's shader reads.
 */
import * as THREE from "three";

/** A new stretch each time she has gone this far. */
export const WAKE_STEP = 3;
const LIFE = 20;
/** Half the band's width at first, and what each metre a second of hers adds to it every second. */
const WIDTH = 2;
const WIDEN = 0.2;
/** The foam's alpha in the middle of the band. */
export const WAKE_ALPHA = 64 / 255;
/** ShipTrail's texture runs from -0.8 to 1.8 across the band: full from 0 to 1, and gone a quarter beyond. */
const FULL = 0.5 / 1.3;
const EDGE = 0.75 / 1.3;
const ACROSS: [number, number][] = [[-EDGE, 0], [-FULL, 1], [FULL, 1], [EDGE, 0]];
const MAP_METRES = 768;
const MAP_PIXELS = 1024;

export interface WakeNode {
  x: number;
  z: number;
  yaw: number;
  width: number;
  widen: number;
  life: number;
}

/** How much of the foam is left at the near end of a stretch and at its far end, by its life in seconds. */
export function wakeFade(life: number): [number, number] {
  if (life > 12) return [1, 1];
  return [Math.max(0, Math.min(1, life / 6)), Math.max(0, life / 6 - 1)];
}

/** One ship's wake, the newest stretch first. */
export class Wake {
  readonly nodes: WakeNode[] = [];
  private last: { x: number; z: number } | null = null;

  /** MSG_SHIP_SEA_INFO: where she is, and how fast in metres a second. */
  move(x: number, z: number, yaw: number, speed: number): void {
    this.last ??= { x, z };
    const dx = x - this.last.x;
    const dz = z - this.last.z;
    const far = Math.hypot(dx, dz);
    if (far < WAKE_STEP) return;
    this.last = { x: this.last.x + (dx / far) * WAKE_STEP, z: this.last.z + (dz / far) * WAKE_STEP };
    this.nodes.unshift({ ...this.last, yaw, width: WIDTH, widen: speed * WIDEN, life: LIFE });
  }

  age(dt: number): void {
    for (const n of this.nodes) {
      n.width += n.widen * dt;
      n.life -= dt;
    }
    while (this.nodes.length && this.nodes[this.nodes.length - 1].life < 0) this.nodes.pop();
  }
}

export class Wakes {
  private readonly wakes = new Map<object, Wake>();
  private readonly target = new THREE.WebGLRenderTarget(MAP_PIXELS, MAP_PIXELS, { depthBuffer: false, format: THREE.RedFormat });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The middle of the map, x and z, and its side in metres. */
  readonly bounds = new THREE.Vector3(0, 0, MAP_METRES);

  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: { bounds: { value: this.bounds } },
      vertexShader: /* glsl */ `
        attribute float strength;
        uniform vec3 bounds;
        varying float foam;
        void main() { foam = strength; gl_Position = vec4((position.xz - bounds.xy) / bounds.z * 2.0, 0.0, 1.0); }`,
      fragmentShader: "varying float foam; void main() { gl_FragColor = vec4(foam); }",
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get map(): THREE.Texture {
    return this.target.texture;
  }

  move(ship: object, x: number, z: number, yaw: number, speed: number): void {
    let wake = this.wakes.get(ship);
    if (!wake) this.wakes.set(ship, (wake = new Wake()));
    wake.move(x, z, yaw, speed);
  }

  of(ship: object): Wake | undefined {
    return this.wakes.get(ship);
  }

  age(dt: number): void {
    for (const wake of this.wakes.values()) wake.age(dt);
  }

  clear(): void {
    this.wakes.clear();
  }

  render(renderer: THREE.WebGLRenderer, x: number, z: number): void {
    this.bounds.x = Math.round(x);
    this.bounds.y = Math.round(z);
    const positions: number[] = [];
    const strength: number[] = [];
    const index: number[] = [];
    const reach = MAP_METRES * 0.75;
    for (const { nodes } of this.wakes.values()) {
      for (let i = 0; i + 1 < nodes.length; i++) {
        const ends = [nodes[i], nodes[i + 1]];
        if (Math.abs(ends[0].x - x) > reach || Math.abs(ends[0].z - z) > reach) continue;
        const fade = wakeFade(ends[0].life);
        const first = strength.length;
        ends.forEach((n, end) => {
          for (const [across, full] of ACROSS) {
            const w = across * n.width;
            positions.push(n.x + w * Math.cos(n.yaw), 0, n.z - w * Math.sin(n.yaw));
            strength.push(full * fade[end] * WAKE_ALPHA);
          }
        });
        for (let k = 0; k < 3; k++) index.push(first + k, first + k + 1, first + k + 4, first + k + 1, first + k + 5, first + k + 4);
      }
    }
    const { geometry } = this.mesh;
    geometry.dispose();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("strength", new THREE.Float32BufferAttribute(strength, 1));
    geometry.setIndex(index);
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    if (index.length) renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
  }
}

import * as THREE from "three";
import type { ParticleSystem, PresetName } from "./particles";
import { depthCheck } from "./splash";

/**
 * seafoam.dll's SEAFOAM and TCarcass (storm-engine's sea_foam): foam pushed up along each side of the bow where the
 * hull meets the water. The hull is traced once, at five heights and thirteen places from the stem aft; each frame
 * the waterline is found at each place and a strip three points wide is laid along it, widening and fading aft, its
 * texture running back with the ship's speed. At the stem two puffs of spray come up all the time, and in a storm a
 * third is thrown up as the bow goes under.
 */

const TRACE_STEPS_Y = 5;
const TRACE_STEPS_Z = 13;
const MEASURE_POINTS = 3;
const FRONT_FADE_LEVEL = 3;
const V_DIAGONAL_K = 0.5;
const WIDEN_K = 3;
const U_SPEED_K = 24e-4;
const V_SPEED_K = 10e-5;
const START_FADE_SPEED = 5;
/** Waterline rising up the stem, in metres a second, that throws up the storm's spray. */
const PLUNGE = 0.0005 * 1000;

type Place = { x: number; y: number; z: number };

/** The particles of SEAFOAM's ship at 0x10002680. */
export class BowSpray {
  private readonly left: ParticleSystem;
  private readonly right: ParticleSystem;
  private readonly front: ParticleSystem | null;
  private readonly at = new THREE.Vector3();
  private last: number | null = null;
  /** Whether the bow is throwing up spray now. */
  plunging = false;

  constructor(create: (name: PresetName, at: Place) => ParticleSystem, private readonly toLevel: () => THREE.Matrix4, storm: boolean) {
    const start = { x: 0, y: -1000, z: 0 };
    this.left = create("seafoam", start);
    this.right = create("seafoam2", start);
    this.front = storm ? create("seafoam_front", start) : null;
    if (this.front) this.front.paused = true;
  }

  /** bow: the waterline at the stem, in the hull's frame; speed in metres a second. */
  update(dt: number, bow: THREE.Vector3, speed: number): void {
    const toLevel = this.toLevel();
    const y = bow.y - (speed < START_FADE_SPEED ? 1 - speed / START_FADE_SPEED : 0);
    const z = bow.z + speed * 0.25 + 0.1;
    const put = (system: ParticleSystem, x: number) => {
      this.at.set(x, y, z).applyMatrix4(toLevel);
      system.x = this.at.x;
      system.y = this.at.y;
      system.z = this.at.z;
    };
    put(this.left, bow.x - 0.35);
    put(this.right, bow.x + 0.35);
    if (!this.front || dt <= 0) return;
    this.plunging = this.last !== null && (y - this.last) / dt >= PLUNGE;
    this.last = y;
    this.front.paused = !this.plunging;
    put(this.front, bow.x);
    const m = toLevel.elements;
    this.front.direction = { x: m[4] - m[8] * 0.15, y: m[5] - m[9] * 0.15, z: m[6] - m[10] * 0.15 };
  }

  stop(): void {
    this.left.stop();
    this.right.stop();
    this.front?.stop();
  }
}

const vertex = /* glsl */ `
  attribute float shade;
  varying vec2 vUv;
  varying float vShade;
  void main() {
    vUv = uv;
    vShade = shade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** new_seafoam: the texture's colour, its alpha times the vertex's. */
const fragment = /* glsl */ `
  ${depthCheck}
  uniform sampler2D map;
  varying vec2 vUv;
  varying float vShade;
  void main() {
    hideBehindWorld();
    vec4 t = texture2D(map, vUv);
    float a = t.a * vShade;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(t.rgb, a);
  }
`;

/** One side's strip: the hull's points at each place aft and each height, in the hull's own frame. */
interface Side {
  hull: THREE.Vector3[][];
  dx: number[];
  dy: number[];
  mesh: THREE.Mesh;
  u: Float32Array;
  v: Float32Array;
}

/** TCarcass::InitCircleMeasure: half a circle across the strip, from the hull outwards. */
function circleMeasure(d: number, kx: number, ky: number): { dx: number[]; dy: number[] } {
  const dx: number[] = [];
  const dy: number[] = [];
  for (let i = 0; i < MEASURE_POINTS; i++) {
    const t = (Math.PI / (MEASURE_POINTS - 1)) * i;
    dx.push((Math.cos(t) + 1) * 0.5 * d * kx);
    dy.push(Math.sin(t + 0.2) * 0.5 * d * ky);
  }
  return { dx, dy };
}

/** TCarcass::RebuildLevels' alpha for a level aft and a point across, before the speed is taken in. */
export function carcassAlpha(level: number, point: number): number {
  const levelK = level / (TRACE_STEPS_Z - 1);
  const levelA = level <= FRONT_FADE_LEVEL ? level / FRONT_FADE_LEVEL : 1 - levelK;
  const measureK = point === 0 ? 1 : 0;
  return Math.sqrt(levelA) * (1 - measureK);
}

export class ShipFoam {
  private readonly sides: Side[] = [];
  private readonly box: THREE.Box3;
  private readonly local = new THREE.Vector3();
  private first = true;
  /** The waterline at the stem, halfway between the sides, in the hull's frame. */
  readonly bow = new THREE.Vector3();

  constructor(
    private readonly hull: THREE.Object3D,
    texture: THREE.Texture,
    sceneDepth: { value: THREE.Texture | null },
    viewport: { value: THREE.Vector2 },
    parent: THREE.Object3D,
  ) {
    this.box = this.hullBox();
    const size = this.box.getSize(new THREE.Vector3());
    const center = this.box.getCenter(new THREE.Vector3());
    const wideK = Math.sqrt(size.y / 17);
    const traces = this.trace(center, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    for (const [i, kx] of [-1, 1].entries()) {
      const { dx, dy } = circleMeasure(wideK * 1.4, wideK * kx, 0.55);
      const n = TRACE_STEPS_Z * MEASURE_POINTS;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute("shade", new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
      const index: number[] = [];
      for (let level = 0; level < TRACE_STEPS_Z - 1; level++) {
        for (let m = 0; m < MEASURE_POINTS - 1; m++) {
          const a = MEASURE_POINTS * level + m;
          const b = MEASURE_POINTS * (level + 1) + m;
          index.push(a, b + 1, b, a, a + 1, b + 1);
        }
      }
      geometry.setIndex(index);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.ShaderMaterial({
          vertexShader: vertex, fragmentShader: fragment, uniforms: { map: { value: texture }, sceneDepth, viewport },
          // The shader checks opaque world depth. The framebuffer also contains sea depth by this pass.
          transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }),
      );
      mesh.frustumCulled = false;
      parent.add(mesh);
      this.sides.push({ hull: traces[i], dx, dy, mesh, u: new Float32Array(n), v: new Float32Array(n) });
    }
  }

  /** The hull's own box, without masts and sails: only its own meshes. */
  private hullBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.hull.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.parent !== this.hull) return;
      mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox!);
    });
    return box;
  }

  /** SEAFOAM::CreateTracePoints: rays from each side in to the middle, at each height and each place aft of the stem. */
  private trace(center: THREE.Vector3, size: THREE.Vector3): THREE.Vector3[][][] {
    const meshes: THREE.Mesh[] = [];
    this.hull.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.parent === this.hull) meshes.push(mesh);
    });
    // Trace points are hull-local, while Raycaster intersects meshes in world space.
    this.hull.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const hit = (from: THREE.Vector3, to: THREE.Vector3): number => {
      origin.copy(from).applyMatrix4(this.hull.matrixWorld);
      direction.copy(to).applyMatrix4(this.hull.matrixWorld).sub(origin);
      const length = direction.length();
      ray.set(origin, direction.normalize());
      ray.far = length;
      const h = ray.intersectObjects(meshes, false)[0];
      return h ? h.distance / length : 2;
    };
    const yStep = (0.9 * size.y) / (TRACE_STEPS_Y - 1);
    const zStep = (0.15 * size.z) / TRACE_STEPS_Z;
    const top = center.y + size.y / 2;
    // How far aft the stem is at each height.
    const startZ: number[] = [];
    for (let y = 0; y < TRACE_STEPS_Y; y++) {
      const cy = top - y * yStep;
      const d = hit(new THREE.Vector3(center.x, cy, center.z + size.z / 2), new THREE.Vector3(center.x, cy, center.z - size.z / 2));
      startZ.push(d <= 1 && d * size.z <= size.z / 4 ? d * size.z : 0);
    }
    const halfZ = size.z / 2;
    const sides: THREE.Vector3[][][] = [[], []];
    let curZ = center.z + halfZ;
    for (let z = 0; z < TRACE_STEPS_Z; z++) {
      const rowL: THREE.Vector3[] = [];
      const rowR: THREE.Vector3[] = [];
      for (let y = 0; y < TRACE_STEPS_Y; y++) {
        const cy = top - y * yStep;
        const pz = curZ - startZ[y];
        const middle = new THREE.Vector3(center.x, cy, pz);
        const left = new THREE.Vector3(center.x - size.x / 2, cy, pz);
        const right = new THREE.Vector3(center.x + size.x / 2, cy, pz);
        const dl = hit(left, middle);
        const dr = hit(right, middle);
        rowL.push(new THREE.Vector3(dl > 1 ? center.x : (1 - dl) * (left.x - center.x) + center.x, cy, pz));
        rowR.push(new THREE.Vector3(dr > 1 ? center.x : (1 - dr) * (right.x - center.x) + center.x, cy, pz));
      }
      sides[0].push(rowL);
      sides[1].push(rowR);
      curZ -= zStep * (1 + 8 * Math.sin((Math.PI / 2) * (center.z + halfZ - curZ) / halfZ));
    }
    return sides;
  }

  /**
   * SEAFOAM::Execute, InterpolateLeft/RightParticle and TCarcass::RebuildLevels. toLevel takes the hull's frame to the
   * frame the strips are drawn in; sea gives the water's height there; speed is in metres a second.
   */
  update(dt: number, toLevel: THREE.Matrix4, sea: (x: number, z: number) => number, speed: number): void {
    const inverse = toLevel.clone().invert();
    const speedA = Math.min(1, Math.max(0, speed) / START_FADE_SPEED);
    const size = this.box.getSize(new THREE.Vector3());
    const ms = dt * 1000;
    const du = (ms * U_SPEED_K * speed) / size.z;
    const dv = ms * V_SPEED_K * speed;
    this.bow.set(0, 0, 0);
    for (const side of this.sides) {
      // The waterline at each place aft: where the hull's points pass below the sea.
      const starts = side.hull.map((points) => {
        const low = points[TRACE_STEPS_Y - 1].clone().applyMatrix4(toLevel);
        const high = points[0].clone().applyMatrix4(toLevel);
        const seaY = (sea(low.x, low.z) + sea(high.x, high.z)) / 2;
        let last = points[0];
        for (let y = 0; y < TRACE_STEPS_Y; y++) {
          const p = points[y].clone().applyMatrix4(toLevel);
          if (p.y < seaY) {
            if (y === 0) break;
            const lp = last.clone().applyMatrix4(toLevel);
            const k = (seaY - lp.y) / (p.y - lp.y);
            return last.clone().lerp(points[y], k);
          }
          last = points[y];
        }
        // Wholly above or below: the nearest point, at the sea's height.
        const edge = (high.y < seaY ? points[0] : points[TRACE_STEPS_Y - 1]).clone();
        this.local.set(0, seaY, 0);
        const there = edge.clone().applyMatrix4(toLevel);
        there.y = seaY;
        edge.y = there.applyMatrix4(inverse).y;
        return edge;
      });
      this.bow.addScaledVector(starts[0], 0.5);
      const position = side.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const uv = side.mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
      const shade = side.mesh.geometry.getAttribute("shade") as THREE.BufferAttribute;
      const p = position.array as Float32Array;
      const t = uv.array as Float32Array;
      const s = shade.array as Float32Array;
      const lengthK = 0.2 * starts[TRACE_STEPS_Z - 1].distanceTo(starts[0]);
      for (let level = 0; level < TRACE_STEPS_Z; level++) {
        const levelK = level / (TRACE_STEPS_Z - 1);
        const heightK = level <= FRONT_FADE_LEVEL ? 1 + (1.35 * level) / FRONT_FADE_LEVEL : 1 + (1 - levelK);
        for (let m = 0; m < MEASURE_POINTS; m++) {
          const i = level * MEASURE_POINTS + m;
          const v = new THREE.Vector3((1 + WIDEN_K * levelK) * side.dx[m], heightK * side.dy[m] + 0.01, 0).add(starts[level]).applyMatrix4(toLevel);
          p.set([v.x, v.y, v.z], i * 3);
          s[i] = Math.min(1, speedA * carcassAlpha(level, m) * (this.first ? 3 : 1));
          if (this.first) {
            side.u[i] = lengthK * (1 - levelK);
            side.v[i] = 1 - m / (MEASURE_POINTS - 1) + side.u[i] * V_DIAGONAL_K;
          } else {
            side.u[i] = (side.u[i] + (du % 1)) % 1000;
            side.v[i] = (side.v[i] - (dv % 1)) % 1000;
          }
          t.set([side.u[i], side.v[i]], i * 2);
        }
      }
      position.needsUpdate = uv.needsUpdate = shade.needsUpdate = true;
    }
    this.first = false;
  }

  dispose(): void {
    for (const side of this.sides) {
      side.mesh.parent?.remove(side.mesh);
      side.mesh.geometry.dispose();
      (side.mesh.material as THREE.Material).dispose();
    }
  }
}

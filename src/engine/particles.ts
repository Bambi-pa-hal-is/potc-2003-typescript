import * as THREE from "three";
import { getTexture } from "./assets";
import { keyAt, type AfterSeaDepth } from "./shipfire";
import { depthCheck } from "./splash";

/**
 * PARTICLES.dll for the sea's gunsmoke and explosions, with the presets of INI/PARTICLES/particles.ini and fort.ini.
 * All of it is in the original's own units, milliseconds and metres a millisecond, so the numbers match the files.
 *
 * What the loader (0x10002820) does with them: it reads "emit_radius" while the files say "emitradius", so everything
 * starts from one point; and with no emissiontime a system lets out one particle a frame.
 */
type Keys = [number, number][];

export interface Preset {
  texture: string;
  /** Particles_Inv: the picture's colours the other way round, which makes dark smoke. */
  inverse?: boolean;
  count: number;
  /** emissiontime and emitter_initime. */
  every: number;
  delay: number;
  life: number;
  speed: number;
  speedDeviation: number;
  /** Below nothing it rises. A steady speed, not a pull: y -= weight x gravity x dt. */
  weight?: number;
  weightDeviation?: number;
  gravity?: number;
  directionDeviation: number;
  randomDirection?: boolean;
  spinDeviation: number;
  /** nonstopemit: a particle that has died goes round again. */
  nonstop?: boolean;
  alpha: Keys;
  size: Keys;
  pace: Keys;
  spin: Keys;
}

const FORT_SMOKE: Preset = {
  texture: "smoke9.tga", inverse: true, count: 40, every: 250, delay: 0, life: 10000, speed: 1, speedDeviation: 0,
  directionDeviation: 0.1, spinDeviation: 0.0025, nonstop: true,
  alpha: [[0, 0], [0, 1500], [0.6, 3000], [0, 10000]],
  size: [[0, 0], [4, 3000], [7, 8000]],
  pace: [[0, 0], [0.0002, 500], [0.002, 3000]],
  spin: [[1, 0], [0.1, 8000]],
};

export const PRESETS = {
  cancloud: {
    texture: "smoke9.tga", count: 4, every: 10, delay: 100, life: 4000, speed: 0.09, speedDeviation: 0.1,
    weight: -0.00025, weightDeviation: 0.0005, gravity: 1, directionDeviation: 0.1, spinDeviation: 0.0025,
    alpha: [[1, 0], [0, 4000]],
    size: [[0.25, 0], [3, 250]],
    pace: [[0.25, 0], [0.01, 150], [0, 1000]],
    spin: [[1, 0], [0.1, 10000]],
  },
  /** A pistol's, on land. */
  gunfire: {
    texture: "smoke9.tga", count: 8, every: 10, delay: 100, life: 4000, speed: 0.01, speedDeviation: 0.02,
    weight: -0.00005, weightDeviation: 0.0005, gravity: 1, directionDeviation: 0.1, spinDeviation: 0.0025,
    alpha: [[1, 0], [0, 4000]],
    size: [[0.25, 0], [0.6, 250], [1, 2000]],
    pace: [[2, 0], [0.1, 10], [0.01, 250], [0.001, 2000]],
    spin: [[1, 0], [0.2, 10000]],
  },
  blast: {
    texture: "smoke8.tga", count: 1, every: 0, delay: 0, life: 2000, speed: 0, speedDeviation: 0,
    directionDeviation: 0.1, randomDirection: true, spinDeviation: 0.0025,
    alpha: [[1, 0], [0, 2000]],
    size: [[2, 0], [8, 250], [24, 4000]],
    pace: [[1, 0], [0.01, 150], [0.005, 1000]],
    spin: [[0.5, 0], [0, 2000]],
  },
  blast_inv: {
    texture: "smoke9.tga", inverse: true, count: 4, every: 0, delay: 0, life: 4000, speed: 0.06, speedDeviation: 0.06,
    weight: -0.00025, weightDeviation: 0.0005, gravity: 1, directionDeviation: 0.1, randomDirection: true, spinDeviation: 0.0025,
    alpha: [[1, 0], [0, 4000]],
    size: [[1, 0], [10, 250], [20, 4000]],
    pace: [[1, 0], [0.01, 150], [0.005, 1000]],
    spin: [[0.5, 0], [0, 2000]],
  },
  bomb_smoke: {
    texture: "smoke9.tga", inverse: true, count: 60, every: 0, delay: 0, life: 200, speed: 0.16, speedDeviation: 0.08,
    directionDeviation: 0.1, spinDeviation: 0.0025, nonstop: true,
    alpha: [[0.5, 0], [0, 150]],
    size: [[0.25, 0], [0.7, 50], [1, 150], [1.5, 550]],
    pace: [[0.5, 0], [0.2, 150], [0, 1500]],
    spin: [[1, 0], [0.1, 20000]],
  },
  fort_fire: {
    texture: "fire3.tga", count: 30, every: 100, delay: 0, life: 3000, speed: 0.2, speedDeviation: 0,
    directionDeviation: 0.4, spinDeviation: 0.0025, nonstop: true,
    alpha: [[0.7, 0], [0.25, 2000], [0, 3000]],
    size: [[0, 0], [4, 3000], [8, 8000]],
    pace: [[0, 0], [0.008, 3000]],
    spin: [[0.3, 0], [0.1, 8000]],
  },
  fort_smoke: FORT_SMOKE,
  fort_gray_smoke: { ...FORT_SMOKE, texture: "smoke_gray.tga" },
} satisfies Record<string, Preset>;

export type PresetName = keyof typeof PRESETS;

interface Particle {
  age: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  /** chaosval: a slow drift of its own. */
  cx: number;
  cy: number;
  cz: number;
  speed: number;
  weight: number;
  spin: number;
  angle: number;
  size: number;
  alpha: number;
  pace: number;
  turn: number;
}

const CHAOS = 0.0001;

/** One CreateParticleSystem. Its place can be moved, for what follows a ball. */
export class ParticleSystem {
  readonly particles: Particle[] = [];
  private emitted = 0;
  private clock: number;
  private delay: number;
  private stopped = false;

  constructor(
    readonly preset: Preset,
    public x: number,
    public y: number,
    public z: number,
    private readonly direction: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 },
    private readonly random: () => number = Math.random,
  ) {
    this.clock = preset.every;
    this.delay = preset.delay;
  }

  /** No more particles; the ones about live out their time. */
  stop(): void {
    this.stopped = true;
  }

  get done(): boolean {
    return !this.particles.length && this.delay <= 0 && (this.stopped || (!this.preset.nonstop && this.emitted >= this.preset.count));
  }

  /** 0x10003c80: move what is out, let out one more if it is time, then read the key tracks. */
  step(ms: number): void {
    if (this.delay > 0) {
      this.delay -= ms;
      return;
    }
    const { preset, particles } = this;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += ms;
      if (p.age > preset.life) {
        particles.splice(i, 1);
        continue;
      }
      p.x += (p.cx + p.dx * p.pace) * ms;
      p.y += (p.cy + p.dy * p.pace - p.weight * (preset.gravity ?? 0)) * ms;
      p.z += (p.cz + p.dz * p.pace) * ms;
      p.angle += p.turn * ms;
    }
    this.clock += ms;
    const left = preset.nonstop ? particles.length < preset.count : this.emitted < preset.count;
    if (!this.stopped && left && this.clock >= preset.every) {
      this.clock = 0;
      this.emitted++;
      particles.push(this.emit());
    }
    for (const p of particles) {
      p.alpha = keyAt(preset.alpha, p.age);
      p.size = keyAt(preset.size, p.age);
      p.pace = keyAt(preset.pace, p.age) * p.speed;
      p.turn = keyAt(preset.spin, p.age) * p.spin;
    }
  }

  private emit(): Particle {
    const { preset, direction } = this;
    const spread = () => 0.5 - this.random();
    const deviation = preset.directionDeviation;
    const [x, y, z] = preset.randomDirection
      ? [spread(), spread(), spread()]
      : [direction.x + spread() * deviation, direction.y + spread() * deviation, direction.z + spread() * deviation];
    const length = Math.hypot(x, y, z) || 1;
    return {
      age: 0,
      x: this.x, y: this.y, z: this.z,
      dx: x / length, dy: y / length, dz: z / length,
      cx: spread() * CHAOS, cy: spread() * CHAOS, cz: spread() * CHAOS,
      speed: preset.speed + spread() * preset.speedDeviation,
      weight: (preset.weight ?? 0) + spread() * (preset.weightDeviation ?? 0),
      spin: spread() * preset.spinDeviation,
      angle: 0, size: 0, alpha: 0, pace: 0, turn: 0,
    };
  }
}

const vertex = /* glsl */ `
  attribute vec3 place;
  attribute vec3 look; // size, angle, alpha
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vUv = uv;
    vAlpha = look.z;
    float c = cos(look.y);
    float s = sin(look.y);
    vec4 at = modelViewMatrix * vec4(place, 1.0);
    at.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * look.x;
    gl_Position = projectionMatrix * at;
  }
`;

const fragment = (inverse: boolean) => /* glsl */ `
  ${depthCheck}
  uniform sampler2D map;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    hideBehindWorld();
    vec4 t = texture2D(map, vUv);
    gl_FragColor = vec4(${inverse ? "vec3(1.0) - t.rgb" : "t.rgb"}, t.a * vAlpha);
  }
`;

const CAPACITY = 4000;

/** Every system of one picture and blend, drawn in one call: a fleet's broadsides are hundreds of puffs. */
class Batch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly place = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private count = 0;

  constructor(texture: string, inverse: boolean, depth: AfterSeaDepth) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.getIndex());
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("uv", quad.getAttribute("uv"));
    geometry.setAttribute("place", this.place);
    geometry.setAttribute("look", this.look);
    geometry.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment(inverse),
      uniforms: { map: { value: null }, sceneDepth: depth.sceneDepth, viewport: depth.viewport },
      transparent: true,
      depthWrite: false,
      depthTest: false, // the shader hides them behind the world, as the other after-sea effects
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = inverse ? 1 : 2; // Ship_Serious_Boom makes its dark smoke first, and the flash over it
    this.mesh.name = `particles/${texture}`;
    void getTexture(texture).then((map) => (material.uniforms.map.value = map));
  }

  begin(): void {
    this.count = 0;
  }

  add(p: Particle): void {
    if (this.count >= CAPACITY) return;
    this.place.setXYZ(this.count, p.x, p.y, p.z);
    this.look.setXYZ(this.count, p.size, p.angle, p.alpha);
    this.count++;
  }

  end(): void {
    const { geometry, material } = this.mesh;
    geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0 && !!material.uniforms.map.value;
    this.place.needsUpdate = this.look.needsUpdate = this.count > 0;
  }
}

export class SeaParticles {
  readonly systems: ParticleSystem[] = [];
  private readonly batches = new Map<string, Batch>();

  constructor(private readonly parent: THREE.Object3D, private readonly depth: AfterSeaDepth) {
    for (const preset of Object.values(PRESETS)) this.batch(preset); // so that the first shot has its picture ready
  }

  private batch({ texture, inverse = false }: Preset): Batch {
    const key = `${texture}/${inverse}`;
    let batch = this.batches.get(key);
    if (!batch) {
      batch = new Batch(texture, inverse, this.depth);
      this.batches.set(key, batch);
      this.parent.add(batch.mesh);
    }
    return batch;
  }

  /** CreateParticleSystem. */
  create(name: PresetName, x: number, y: number, z: number, direction?: { x: number; y: number; z: number }): ParticleSystem {
    const system = new ParticleSystem(PRESETS[name], x, y, z, direction);
    this.systems.push(system);
    return system;
  }

  update(dt: number): void {
    for (const batch of this.batches.values()) batch.begin();
    for (let i = this.systems.length - 1; i >= 0; i--) {
      const system = this.systems[i];
      system.step(dt * 1000);
      if (system.done) this.systems.splice(i, 1);
    }
    for (const system of this.systems) {
      const batch = this.batch(system.preset);
      for (const p of system.particles) batch.add(p);
    }
    for (const batch of this.batches.values()) batch.end();
  }

  dispose(): void {
    for (const { mesh } of this.batches.values()) {
      this.parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.batches.clear();
    this.systems.length = 0;
  }
}

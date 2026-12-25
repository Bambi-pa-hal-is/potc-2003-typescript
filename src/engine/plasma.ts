/**
 * artifact.dll: the ball of plasma that hangs over the ship once the artefact has been used against the Black Pearl.
 * Two sheets of plasma.tga turn against each other before the camera, motes of [artifact] in
 * INI/PARTICLES/artifact.ini fly out of the middle and fall back in, and a flickering light falls on what is near.
 */
import * as THREE from "three";
import { getTexture } from "./assets";
import { keyAt, type AfterSeaDepth } from "./shipfire";

/** Artifact::Realize at 0x10001600: over the ship by two thirds of her height, and aft by four tenths of her length. */
export const PLASMA_UP = 2 / 3;
export const PLASMA_AFT = 0.4;
const HALF = 10;
const FRAMES = 32;
const FRAME_MS = 60;
const TURN = 0.0001; // radians a millisecond; the second sheet goes a tenth as fast, the other way
const FLICKER_MS = 300;
/** Its D3DLIGHT8, of which the port leaves out the faint ambient part (0.04, 0.04, 0.055). */
export const PLASMA_LIGHT = { r: 0.9, g: 0.8, b: 1, range: 100, near: 1.8, far: 0.5 };

const EVERY = 80;
const LIFE = 4700;
const MOTES = Math.ceil(LIFE / EVERY) + 1;
const PACE: [number, number][] = [[0.0009, 0], [0.0005, 900], [-0.0002, 1200]];
const SIZE: [number, number][] = [[3, 0], [3, 1000], [0.2, 2200]];
/** particlesartifact's texture factors: 0x10 through everything, and twice 0x35 where nothing stands before it. */
const MOTE_BEHIND = 0x10 / 255;
const MOTE_CLEAR = (0x10 + 2 * 0x35) / 255;

const between = (random: () => number, middle: number, spread: number) => middle + (random() - 0.5) * spread;

export interface Mote {
  /** From the plasma's middle: they move with it. */
  x: number;
  y: number;
  z: number;
  dir: [number, number, number];
  drift: [number, number, number];
  pace: number;
  age: number;
  size: number;
}

/** The numbers alone. Times are in milliseconds. */
export class PlasmaClock {
  time = 0;
  readonly motes: Mote[] = [];
  private sinceMote = 0;
  private sinceFlicker = 0;
  private from = 0.5;
  private to = 0.5;

  constructor(private readonly random: () => number = Math.random) {}

  step(ms: number): void {
    const { random, motes } = this;
    this.time += ms;
    this.sinceFlicker += ms;
    if (this.sinceFlicker >= FLICKER_MS) {
      this.from = this.to;
      this.to = 1 / (random() * 3 + 0.1);
      this.sinceFlicker = 0;
    }
    for (const m of motes) {
      m.age += ms;
      const pace = keyAt(PACE, m.age) * m.pace;
      m.x += (m.dir[0] * pace + m.drift[0]) * ms;
      m.y += (m.dir[1] * pace + m.drift[1]) * ms;
      m.z += (m.dir[2] * pace + m.drift[2]) * ms;
      m.size = keyAt(SIZE, m.age);
    }
    while (motes.length && motes[0].age > LIFE) motes.shift();
    this.sinceMote += ms;
    if (this.sinceMote < EVERY) return;
    this.sinceMote = 0; // one a frame at most
    const dir = [between(random, 0, 10), between(random, 1, 10), between(random, 0, 10)];
    const length = Math.hypot(...dir) || 1;
    const drag = 1 - random() * 0.1;
    motes.push({
      x: 0, y: 0, z: 0, age: 0, size: SIZE[0][0],
      dir: dir.map((v) => v / length) as Mote["dir"],
      drift: [0, 0, 0].map(() => between(random, 0, 0.0001)) as Mote["drift"],
      pace: between(random, 1.5, 2) * drag,
    });
  }

  /** The first of the two pictures shown, and how far the next has come through. */
  get frame(): { index: number; blend: number } {
    return { index: Math.floor(this.time / FRAME_MS) % FRAMES, blend: (this.time % FRAME_MS) / FRAME_MS };
  }

  get angles(): [number, number] {
    return [this.time * TURN, this.time * TURN * -0.1];
  }

  /** What the light's attenuations are multiplied by: the less, the brighter. */
  get dimness(): number {
    return this.from + ((this.to - this.from) * this.sinceFlicker) / FLICKER_MS;
  }
}

const behind = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec2 viewport;
  bool hidden() { return gl_FragCoord.z > texture2D(sceneDepth, gl_FragCoord.xy / viewport).r; }
`;

const sheetVertex = /* glsl */ `
  uniform float angle;
  varying vec2 vUv;
  void main() {
    vUv = vec2(uv.x, 1.0 - uv.y);
    vec4 at = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float s = sin(angle);
    float c = cos(angle);
    at.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y);
    gl_Position = projectionMatrix * at;
  }
`;

/** Artifact: four additive passes, of which only the first shows through what stands before it. */
const sheetFragment = /* glsl */ `
  ${behind}
  uniform sampler2D map;
  uniform float frame;
  uniform float blend;
  varying vec2 vUv;
  void main() {
    vec4 a = texture2D(map, vec2((vUv.x + frame) / ${FRAMES}.0, vUv.y));
    vec4 b = texture2D(map, vec2((vUv.x + frame + 1.0) / ${FRAMES}.0, vUv.y));
    vec4 c = mix(a, b, blend);
    // Stage 2 multiplies the colour by its default second argument, which is the colour itself.
    gl_FragColor = vec4(c.rgb * c.rgb * c.a * (hidden() ? 1.0 : 4.0), 1.0);
  }
`;

const moteVertex = /* glsl */ `
  attribute vec4 mote;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 at = modelViewMatrix * vec4(mote.xyz, 1.0);
    at.xy += position.xy * mote.w;
    gl_Position = projectionMatrix * at;
  }
`;

const moteFragment = /* glsl */ `
  ${behind}
  uniform sampler2D map;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(map, vUv);
    gl_FragColor = vec4(c.rgb * c.a * (hidden() ? ${MOTE_BEHIND} : ${MOTE_CLEAR}), 1.0);
  }
`;

const adding = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
} as const;

export class Plasma {
  readonly group = new THREE.Group();
  readonly clock = new PlasmaClock();
  private readonly sheets: THREE.ShaderMaterial[];
  private readonly motes: THREE.InstancedBufferAttribute;
  private readonly cloud: THREE.InstancedBufferGeometry;

  private constructor(sheet: THREE.Texture, corona: THREE.Texture, depth: AfterSeaDepth) {
    const quad = new THREE.PlaneGeometry(2 * HALF, 2 * HALF);
    this.sheets = [0, 1].map(
      () =>
        new THREE.ShaderMaterial({
          ...adding,
          vertexShader: sheetVertex,
          fragmentShader: sheetFragment,
          uniforms: { ...depth, map: { value: sheet }, frame: { value: 0 }, blend: { value: 0 }, angle: { value: 0 } },
        }),
    );
    const one = new THREE.PlaneGeometry(1, 1);
    this.cloud = new THREE.InstancedBufferGeometry();
    this.cloud.setIndex(one.getIndex());
    this.cloud.setAttribute("position", one.getAttribute("position"));
    this.cloud.setAttribute("uv", one.getAttribute("uv"));
    this.motes = new THREE.InstancedBufferAttribute(new Float32Array(MOTES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.cloud.setAttribute("mote", this.motes);
    this.cloud.instanceCount = 0;
    const cloud = new THREE.ShaderMaterial({
      ...adding,
      vertexShader: moteVertex,
      fragmentShader: moteFragment,
      uniforms: { ...depth, map: { value: corona } },
    });
    for (const mesh of [...this.sheets.map((m) => new THREE.Mesh(quad, m)), new THREE.Mesh(this.cloud, cloud)]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 50; // LayerAddObject(SEA_REALIZE, &artifact, -1): after everything
      this.group.add(mesh);
    }
    this.group.name = "artifact";
  }

  static async load(depth: AfterSeaDepth): Promise<Plasma | null> {
    const [sheet, corona] = await Promise.all([getTexture("plasma.tga"), getTexture("bluecorona.tga")]);
    if (!sheet || !corona) return null;
    sheet.wrapS = sheet.wrapT = THREE.ClampToEdgeWrapping;
    sheet.needsUpdate = true;
    return new Plasma(sheet, corona, depth);
  }

  update(dt: number, at: THREE.Vector3): void {
    const { clock, motes } = this;
    clock.step(dt * 1000);
    this.group.position.copy(at);
    const { index, blend } = clock.frame;
    this.sheets.forEach(({ uniforms }, i) => {
      uniforms.frame.value = index;
      uniforms.blend.value = blend;
      uniforms.angle.value = clock.angles[i];
    });
    clock.motes.slice(0, MOTES).forEach((m, i) => motes.setXYZW(i, m.x, m.y, m.z, m.size));
    motes.needsUpdate = true;
    this.cloud.instanceCount = Math.min(MOTES, clock.motes.length);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of this.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

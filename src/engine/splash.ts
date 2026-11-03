import * as THREE from "three";
import { getTexture } from "./assets";

/**
 * BallSplash.dll's TSplash (storm-engine's t_splash.cpp): where a ball falls in, a dome of foam rises and settles over
 * 4.7 seconds, and four crossed sheets of spray play splash.tga's 64 frames, 65 milliseconds each.
 */

const MAX_SPLASHES = 100;
const FADE_IN = 0.7; // SPLASH_FADE_IN_TIME
const FADE_TIME = 4.7; // SPLASH_FADE_TIME
const MOVE_Y = -0.05; // SPLASH_MOVE_Y
const GRID_STEPS = 8;
const GRID_LENGTH = 4.1;
const PLANES = 4; // VPLANES_COUNT
const PLANE_HEIGHT = 10; // VPLANES_HEIGHT
const PLANE_WIDTH = 4; // VPLANES_WIDTH
const FRAME_DELAY = 0.065; // SPLASH_FRAME_DELAY
const FRAMES = 64; // SPLASH_FRAMES_COUNT
const MOVE_Y2 = -0.5; // SPLASH_MOVE_Y2

/** rands.h's randUpper: somewhere in the upper half of the range. */
const randUpper = (max: number, random: () => number) => max * (0.5 + random() * 0.5);

/** TSplash::HeightF: the dome over its radius, swelling and settling as the splash fades. */
export function domeHeight(time: number, r: number): number {
  const rK = (GRID_LENGTH - r) / GRID_LENGTH;
  const k = 1 - Math.min(1, time / FADE_TIME);
  return (0.55 + k * Math.abs(Math.cos(rK * 10 + (time * 1000) / 700))) * rK * rK;
}

/** The dome's alpha: in over 0.7 s, held to half the frames' run, then out by 4.7 s. */
export function domeAlpha(time: number): number {
  const hold = (FRAMES * FRAME_DELAY) / 2;
  if (time < FADE_IN) return time / FADE_IN;
  if (time < hold) return 1;
  return Math.max(0, 1 - (time - hold) / (FADE_TIME - hold));
}

/** Drawn after the sea: anything of the world nearer the eye hides a splash, as the sea pass itself does. */
export const depthCheck = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec2 viewport;
  void hideBehindWorld() {
    if (gl_FragCoord.z > texture2D(sceneDepth, gl_FragCoord.xy / viewport).r) discard;
  }
`;

const domeVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** Splash: modulate4x of the texture with the desaturated ambient, alpha from the texture and the fade. */
const domeFragment = /* glsl */ `
  ${depthCheck}
  uniform sampler2D map;
  uniform vec3 ambient;
  uniform float alpha;
  varying vec2 vUv;
  void main() {
    hideBehindWorld();
    vec4 t = texture2D(map, vUv);
    gl_FragColor = vec4(min(t.rgb * ambient * 4.0, 1.0), t.a * alpha);
  }
`;

/** Splash2: the frame of splash.tga, its alpha as it is. */
const sheetFragment = /* glsl */ `
  ${depthCheck}
  uniform sampler2D map;
  uniform float frame;
  varying vec2 vUv;
  void main() {
    hideBehindWorld();
    vec4 t = texture2D(map, vec2((frame + vUv.x) / ${FRAMES}.0, vUv.y));
    if (t.a <= 0.0) discard;
    gl_FragColor = t;
  }
`;

interface Splash {
  time: number;
  x: number;
  z: number;
  grow: number;
  height: number;
  width: number;
  dome: THREE.Mesh;
  sheets: THREE.Mesh;
  domeAlpha: { value: number };
  frame: { value: number };
  domeOnly?: boolean;
}

export class Splashes {
  private readonly live: Splash[] = [];
  private readonly ambient = { value: new THREE.Color() };
  private readonly sceneDepth: { value: THREE.Texture | null } = { value: null };
  private readonly viewport = { value: new THREE.Vector2(1, 1) };

  private constructor(
    private readonly parent: THREE.Object3D,
    private readonly foam: THREE.Texture,
    private readonly spray: THREE.Texture,
  ) {}

  static async load(parent: THREE.Object3D): Promise<Splashes | null> {
    const [foam, spray] = await Promise.all([getTexture("Explos.tga"), getTexture("splash.tga")]);
    if (!foam || !spray) return null;
    return new Splashes(parent, foam, spray);
  }

  /** MSG_BALLSPLASH_ADD. The oldest goes if all hundred are in use. */
  /** domeOnly: TSink's splashes, the dome of foam without BallSplash's sheets of spray. */
  add(x: number, z: number, random: () => number = Math.random, domeOnly = false): void {
    if (this.live.length >= MAX_SPLASHES) this.remove(this.live[0]);
    const grow = randUpper(2, random);
    const domeAlphaU = { value: 0 };
    const domeGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array(GRID_STEPS * GRID_STEPS * 3);
    const uvs = new Float32Array(GRID_STEPS * GRID_STEPS * 2);
    const index: number[] = [];
    for (let zi = 0; zi < GRID_STEPS; zi++) {
      for (let xi = 0; xi < GRID_STEPS; xi++) {
        const i = zi * GRID_STEPS + xi;
        uvs[i * 2] = xi / (GRID_STEPS - 1);
        uvs[i * 2 + 1] = zi / (GRID_STEPS - 1);
        if (xi < GRID_STEPS - 1 && zi < GRID_STEPS - 1) {
          const a = i;
          const b = i + GRID_STEPS;
          index.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    }
    domeGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    domeGeometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    domeGeometry.setIndex(index);
    const dome = new THREE.Mesh(
      domeGeometry,
      new THREE.ShaderMaterial({
        vertexShader: domeVertex,
        fragmentShader: domeFragment,
        uniforms: { map: { value: this.foam }, ambient: this.ambient, alpha: domeAlphaU, sceneDepth: this.sceneDepth, viewport: this.viewport },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    dome.frustumCulled = false;

    // Four sheets of spray standing round the splash, each a quarter turn apart.
    const height = randUpper(PLANE_HEIGHT, random);
    const width = randUpper(PLANE_WIDTH / 2, random);
    const sheetPositions: number[] = [];
    const sheetUvs: number[] = [];
    const sheetIndex: number[] = [];
    for (let p = 0; p < PLANES; p++) {
      const a = (p * Math.PI) / PLANES;
      const cx = Math.cos(a) * width;
      const cz = Math.sin(a) * width;
      const base = p * 4;
      sheetPositions.push(-cx, height, -cz, -cx, 0, -cz, cx, 0, cz, cx, height, cz);
      sheetUvs.push(0, 0, 0, 1, 1, 1, 1, 0);
      sheetIndex.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const sheetGeometry = new THREE.BufferGeometry();
    sheetGeometry.setAttribute("position", new THREE.Float32BufferAttribute(sheetPositions, 3));
    sheetGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(sheetUvs, 2));
    sheetGeometry.setIndex(sheetIndex);
    const frame = { value: 0 };
    const sheets = new THREE.Mesh(
      sheetGeometry,
      new THREE.ShaderMaterial({
        vertexShader: domeVertex,
        fragmentShader: sheetFragment,
        uniforms: { map: { value: this.spray }, frame, sceneDepth: this.sceneDepth, viewport: this.viewport },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    sheets.frustumCulled = false;
    this.parent.add(dome, sheets);
    if (domeOnly) sheets.visible = false;
    this.live.push({ time: 0, x, z, grow, height, width, dome, sheets, domeAlpha: domeAlphaU, frame, domeOnly });
  }

  /** Each frame, with the sea's height where each splash is and the light of the hour. */
  update(dt: number, seaHeight: (x: number, z: number) => number, ambient: THREE.Color): void {
    // Desaturate(ambient, 1): the ambient as a grey.
    const grey = (ambient.r + ambient.g + ambient.b) / 3;
    this.ambient.value.setRGB(grey, grey, grey);
    for (const s of [...this.live]) {
      s.time += dt;
      if (s.time > FADE_TIME) {
        this.remove(s);
        continue;
      }
      const midY = seaHeight(s.x, s.z) + MOVE_Y;
      const step = GRID_LENGTH / GRID_STEPS;
      const half = GRID_LENGTH / 2;
      const position = s.dome.geometry.getAttribute("position") as THREE.BufferAttribute;
      const p = position.array as Float32Array;
      for (let zi = 0; zi < GRID_STEPS; zi++) {
        for (let xi = 0; xi < GRID_STEPS; xi++) {
          const i = (zi * GRID_STEPS + xi) * 3;
          p[i] = s.x + s.grow * (step * xi - half);
          p[i + 2] = s.z + s.grow * (step * zi - half);
          const inside = xi > 0 && zi > 0 && xi < GRID_STEPS - 1 && zi < GRID_STEPS - 1;
          const r = Math.hypot(step * xi - half, step * zi - half);
          p[i + 1] = inside ? midY + domeHeight(s.time, r) : midY + 2 * MOVE_Y;
        }
      }
      position.needsUpdate = true;
      s.domeAlpha.value = domeAlpha(s.time);
      // Process2: the sheets play their frames once, and are gone after the last.
      const frame = Math.floor(s.time / FRAME_DELAY);
      s.sheets.visible = !s.domeOnly && frame < FRAMES - 1;
      s.frame.value = Math.min(frame, FRAMES - 1);
      s.sheets.position.set(s.x, midY + MOVE_Y2 - MOVE_Y, s.z);
    }
  }

  /** The world's depth to hide behind, from the frame the scene was drawn into. */
  useDepth(target: THREE.WebGLRenderTarget): void {
    this.sceneDepth.value = target.depthTexture;
    this.viewport.value.set(target.width, target.height);
  }

  get count(): number {
    return this.live.length;
  }

  /** Everything gone at once, when the sea is left. */
  clear(): void {
    for (const s of [...this.live]) this.remove(s);
  }

  private remove(s: Splash): void {
    this.parent.remove(s.dome, s.sheets);
    s.dome.geometry.dispose();
    (s.dome.material as THREE.Material).dispose();
    s.sheets.geometry.dispose();
    (s.sheets.material as THREE.Material).dispose();
    this.live.splice(this.live.indexOf(s), 1);
  }
}

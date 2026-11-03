import * as THREE from "three";
import { getTexture, loadStaticModel, type Lighting } from "./assets";

/**
 * WdmCounter in WorldMap.dll (storm-engine's wdm_counter.cpp): the calendar in the corner of the world map.
 * A housing with a window on the sky, which turns from day to night over the hours, and drums of numbers that
 * roll over as the days go by. It has its own projection, so it stays put whatever the map camera does.
 */

const SKY_NAMES = ["d1", "n1", "d2", "n2", "d3", "n3", "d4", "n4"]; // WdmCounter::skytex: day, night, in turn
const DIGITS = ["d1", "d2", "m1", "m2", "y1", "y2", "y3", "y4"] as const;
type Digit = (typeof DIGITS)[number];

/** Where WdmCounter's model sits: BuildMatrix(-0.1, 0, 0, 1.4, 0.9, 40) with its axes scaled. */
const PLACE = { angleX: -0.1, x: 1.4, y: 0.9, z: 40, scale: 0.25 };
/** BuildProjectionMatrix(0.1, 4, 3, 10, 100): a narrow lens for a 4:3 screen. */
const LENS = { angle: 0.1, aspect: 4 / 3, near: 10, far: 100 };

/**
 * The window's sky: two of the eight textures and how far between them. A day and a night texture are picked
 * at random for each day, and the hour slides from one to the next, the change itself eased by a sine.
 */
export function counterSky(hour: number, skyCounter: number): { one: number; two: number; mix: number } {
  const hr = ((hour + 11) * 2) / 24;
  const ofs = Math.floor(hr);
  const one = (skyCounter + ofs) & 7;
  const two = (one + 1) & 7;
  const t = Math.min(0.5, Math.max(-0.5, hr - ofs - 0.5));
  return { one, two, mix: Math.sin(t * Math.PI) * 0.5 + 0.5 };
}

/**
 * The drums' texture offsets for a date, by WdmCounter::LRender's 30-day branch, as every month here has 30 days.
 * u picks a column of numbers.tga, v the digit, a tenth a digit, so a fraction of the day rolls a drum part way.
 */
export function counterDigits(day: number, month: number, year: number, hour: number): Record<Digit, [number, number]> {
  const d = day - 1;
  const mon = month - 1;
  const lastDay = 29;
  const kHeight = hour / 24;
  let kNext = 0;
  const low = (d % 10) + kHeight;
  let kMove = 0;
  if (d < lastDay) kMove = Math.min(1, Math.max(0, low - 8));
  else {
    kMove = d + kHeight - (lastDay - 1);
    kNext = kMove - 1;
  }
  const out = {} as Record<Digit, [number, number]>;
  out.d1 = [0.5, (Math.floor(d / 10) + kMove) * 0.1];
  out.d2 = [0, (low + 1) * 0.1];
  kNext = Math.min(1, kNext);
  const mLow = (mon % 10) + kNext;
  const mMove = mon === 8 || mon === 11 ? kNext : 0;
  out.m1 = [0.75, (Math.floor((mon + 1) / 10) + mMove + 7) * 0.1];
  out.m2 = [mon > 8 ? 0.75 : 0, (mLow + 1) * 0.1];
  let yMove = mon === 11 && d === lastDay ? kNext : 0;
  const yd = [year % 10, Math.floor(year / 10) % 10, Math.floor(year / 100) % 10, Math.floor(year / 1000) % 10];
  out.y4 = [0, (yd[0] + yMove) * 0.1];
  if (yd[0] < 9) yMove = 0;
  out.y3 = [0, (yd[1] + yMove) * 0.1];
  if (yd[1] < 9) yMove = 0;
  out.y2 = [0, (yd[2] + yMove) * 0.1];
  if (yd[2] < 9) yMove = 0;
  out.y1 = [0, (yd[3] + yMove) * 0.1];
  return out;
}

const vertex = /* glsl */ `
  attribute vec2 uv1;
  varying vec2 vUv;
  varying vec2 vUv1;
  void main() {
    vUv = uv;
    vUv1 = uv1;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** WdmCounterDrawSky: blendfactoralpha between the two skies, by the texture factor. */
const skyFragment = /* glsl */ `
  uniform sampler2D one;
  uniform sampler2D two;
  uniform float mixAmount;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(mix(texture2D(one, vUv).rgb, texture2D(two, vUv).rgb, mixAmount), 1.0);
  }
`;

/** WdmCounterDrawNumber: numbers.tga through DrawNum's texture matrix, added signed to the highlight. */
const numberFragment = /* glsl */ `
  uniform sampler2D numbers;
  uniform sampler2D highlight;
  uniform vec2 offset;
  varying vec2 vUv;
  varying vec2 vUv1;
  void main() {
    vec3 n = texture2D(numbers, vec2(vUv.x * 0.25 + offset.x, vUv.y + offset.y)).rgb;
    vec3 h = texture2D(highlight, vUv1).rgb;
    gl_FragColor = vec4(clamp(n + h - 0.5, 0.0, 1.0), 1.0);
  }
`;

export class MapCounter {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly skyUniforms: { one: { value: THREE.Texture }; two: { value: THREE.Texture }; mixAmount: { value: number } };
  private readonly offsets = new Map<Digit, { value: THREE.Vector2 }>();
  /** WdmCounter::skyseq: a day and a night for each of four days, the oldest replaced as a day passes. */
  private readonly seq: number[];
  private skyCounter = 0;
  private dayCounter = -1;

  private constructor(
    housing: THREE.Object3D,
    sky: THREE.Object3D,
    digits: Map<Digit, THREE.Object3D>,
    private readonly skies: THREE.Texture[],
    numbers: THREE.Texture,
    highlight: THREE.Texture,
    private readonly random: () => number,
  ) {
    this.camera = new THREE.PerspectiveCamera((LENS.angle * 180) / Math.PI / LENS.aspect, LENS.aspect, LENS.near, LENS.far);
    // D3D's view space looks down +z; three's down -z.
    const view = new THREE.Group();
    view.scale.z = -1;
    this.scene.add(view);
    const place = new THREE.Group();
    const c = Math.cos(PLACE.angleX);
    const s = Math.sin(PLACE.angleX);
    const k = PLACE.scale;
    place.matrixAutoUpdate = false;
    place.matrix.makeBasis(new THREE.Vector3(-k, 0, 0), new THREE.Vector3(0, c * k, s * k), new THREE.Vector3(0, s * k, -c * k)).setPosition(PLACE.x, PLACE.y, PLACE.z);
    view.add(place);
    this.seq = Array.from({ length: 8 }, (_, i) => this.pick(i % 2));
    this.skyUniforms = { one: { value: skies[0] }, two: { value: skies[1] }, mixAmount: { value: 0 } };
    const skyMaterial = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: skyFragment, uniforms: this.skyUniforms, side: THREE.DoubleSide });
    const dress = (o: THREE.Object3D, material: (old: THREE.Material) => THREE.Material, order: number) => {
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(material) : material(mesh.material);
        mesh.renderOrder = order;
        mesh.frustumCulled = false;
      });
      place.add(o);
    };
    dress(sky, () => skyMaterial, 0);
    dress(housing, (m) => ((m.side = THREE.DoubleSide), m), 1);
    for (const [name, model] of digits) {
      const offset = { value: new THREE.Vector2() };
      this.offsets.set(name, offset);
      const material = new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: numberFragment,
        uniforms: { numbers: { value: numbers }, highlight: { value: highlight }, offset },
        side: THREE.DoubleSide,
      });
      dress(model, () => material, 2);
    }
  }

  /** A random day (0) or night (1) sky, as `skytx[(rand() % 4) * 2 + n]`. */
  private pick(night: number): number {
    return Math.floor(this.random() * 4) * 2 + night;
  }

  static async load(lighting: Lighting, random: () => number = Math.random): Promise<MapCounter | null> {
    const model = (name: string) => loadStaticModel(`RESOURCE/MODELS/WorldMap/counter/${name}`, "", "WorldMap/geometry", lighting, "map");
    const [housing, sky, numbers, highlight, skies, ...digits] = await Promise.all([
      model("counter"),
      model("sky"),
      getTexture("numbers.tga", "WorldMap/geometry"),
      getTexture("highlight.tga", "WorldMap/geometry"),
      Promise.all(SKY_NAMES.map((n) => getTexture(`${n}.tga`, "WorldMap/Sky"))),
      ...DIGITS.map(model),
    ]);
    if (!housing || !sky || !numbers || !highlight || skies.some((t) => !t) || digits.some((d) => !d)) return null;
    for (const t of [numbers, ...skies]) {
      t!.wrapS = t!.wrapT = THREE.RepeatWrapping;
      t!.needsUpdate = true;
    }
    const map = new Map(DIGITS.map((name, i) => [name, digits[i]!.group]));
    return new MapCounter(housing.group, sky.group, map, skies as THREE.Texture[], numbers, highlight, random);
  }

  update(day: number, month: number, year: number, hour: number): void {
    // A new day brings a new pair of skies four days ahead.
    if (this.dayCounter < 0) this.dayCounter = day;
    if (this.dayCounter !== day) {
      this.dayCounter = day;
      this.seq[(this.skyCounter + 4) & 7] = this.pick(0);
      this.seq[(this.skyCounter + 5) & 7] = this.pick(1);
      this.skyCounter = (this.skyCounter + 2) % 8;
    }
    const { one, two, mix } = counterSky(hour, this.skyCounter);
    this.skyUniforms.one.value = this.skies[this.seq[one]];
    this.skyUniforms.two.value = this.skies[this.seq[two]];
    this.skyUniforms.mixAmount.value = mix;
    const digits = counterDigits(day, month, year, hour);
    for (const [name, offset] of this.offsets) offset.value.set(...digits[name]);
  }

  /** Over what is already drawn, with a depth buffer of its own. */
  render(renderer: THREE.WebGLRenderer): void {
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = clear;
  }
}

/**
 * WdmWindRose: the compass in the lower right corner, a model that keeps to the world's bearings while the camera
 * turns about it, set 10 in front of the eye through the same narrow lens, with WdmCompasShadow darkening under it.
 */
export class MapCompass {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera((LENS.angle * 180) / Math.PI / LENS.aspect, LENS.aspect, 0.5, 50);
  private readonly rose = new THREE.Group();
  private readonly spot = new THREE.Vector3();

  private constructor(model: THREE.Object3D, shadow: THREE.Texture) {
    const world = new THREE.Group();
    world.scale.z = -1; // the map's own coordinates, as the level has them
    this.scene.add(world);
    this.rose.rotation.y = Math.PI;
    this.rose.scale.setScalar(0.028);
    world.add(this.rose);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.frustumCulled = false;
    });
    this.rose.add(model);
    // The shadow's quad, under the rose, with its texture turned as the original lays it.
    const size = 5.5;
    const snap = 0.01;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([-size, -1.4, size, size, -1.4, size, -size, -1.4, -size, size, -1.4, -size], 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([1 - snap, 1 - snap, snap, 1 - snap, 1 - snap, snap, snap, snap], 2));
    geometry.setIndex([0, 1, 2, 1, 3, 2]);
    const quad = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ map: shadow, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, transparent: true }),
    );
    quad.frustumCulled = false;
    quad.renderOrder = 1;
    this.rose.add(quad);
  }

  static async load(lighting: Lighting): Promise<MapCompass | null> {
    const [model, shadow] = await Promise.all([loadStaticModel("RESOURCE/MODELS/WorldMap/windrose", "", "WorldMap/geometry", lighting, "map"), getTexture("compass_shadow.tga", "WorldMap/geometry")]);
    if (!model || !shadow) return null;
    return new MapCompass(model.group, shadow);
  }

  /** Where the map camera is, the compass is 10 ahead, 0.34 right and 0.247 down. */
  render(renderer: THREE.WebGLRenderer, eye: THREE.Camera): void {
    eye.updateMatrixWorld();
    this.camera.position.setFromMatrixPosition(eye.matrixWorld);
    this.camera.quaternion.setFromRotationMatrix(eye.matrixWorld);
    this.spot.set(0.34, -0.247, -10).applyMatrix4(eye.matrixWorld);
    this.rose.position.set(this.spot.x, this.spot.y, -this.spot.z);
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = clear;
  }
}

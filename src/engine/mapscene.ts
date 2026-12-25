import * as THREE from "three";
import { getTexture } from "./assets";
import { mapSeaFragment, mapSeaVertex, mapWaveFragment } from "./shaders";
import type { MapShip } from "./worldmap";

/**
 * The world map's picture, from WdmSea and WdmRenderModel. WorldMap draws every object three times over:
 * PRender lays the sea, MRender draws each model upside down into it, and LRender covers those reflections
 * with most of the sea again, adds the waves, and draws the models. None of it is lit or fogged.
 */

const SEA_SIZE = 6000; // WdmSea's grid
const WAVE_FRAMES = 30;
const WAVE_FPS = 6; // aniFrame gains 0.1 a frame, with the 60 FPS the patch holds the game to
const COVER_ALPHA = 0xbf / 255; // WdmSeaDraw2's tfactor
const WAVE_ALPHA = 0x50 / 255; // WdmSeaDraw3's tfactor

// Draw order. These all sort ahead of ordinary models, which stay at 0.
const ORDER_SEA = -4;
const ORDER_MIRROR = -3;
const ORDER_COVER = -2;
const ORDER_WAVES = -1;

/**
 * The model's matrix, as WdmShip::ShipUpdate builds it. Every angle is set, never only y: a three.js copy
 * of a turned object can read as x and z of pi with y mirrored, and leaving those in place turns it round.
 */
export function poseMapShip(model: THREE.Object3D, ship: MapShip): void {
  model.position.set(ship.x, 0, ship.z);
  model.rotation.set(ship.pitch, ship.yaw, ship.roll, "YXZ");
}

/** One model on the map: what is drawn, and its reflection. Materials are its own, so it can fade alone. */
export class MapInstance {
  readonly model: THREE.Object3D;
  /** MRender's copy of the matrix with y negated. */
  readonly mirror = new THREE.Group();
  private readonly reflected: THREE.Object3D;
  private readonly alphas: { value: number }[] = [];
  private readonly sails: THREE.Vector4[] = [];

  constructor(source: THREE.Object3D) {
    this.model = this.copy(source, 0);
    this.reflected = this.copy(source, ORDER_MIRROR);
    this.mirror.scale.y = -1;
    this.mirror.add(this.reflected);
  }

  private copy(source: THREE.Object3D, order: number): THREE.Object3D {
    const out = source.clone();
    out.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.renderOrder = order;
      const materials = (mesh.material as THREE.ShaderMaterial[]).map((m) => {
        const c = m.clone();
        this.alphas.push(c.uniforms.alpha);
        if (c.uniforms.sails) this.sails.push(c.uniforms.sails.value as THREE.Vector4);
        return c;
      });
      mesh.material = materials;
    });
    return out;
  }

  /** A model that stands still: WdmIslands' town and shore markers, turned about y only. */
  placeAt(x: number, y: number, z: number, ay: number): void {
    for (const o of [this.model, this.reflected]) {
      o.position.set(x, y, z);
      o.rotation.set(0, ay, 0);
    }
  }

  place(ship: MapShip): void {
    poseMapShip(this.model, ship);
    poseMapShip(this.reflected, ship);
  }

  /** Sails in a player's colour. */
  setSails([r, g, b]: readonly [number, number, number]): void {
    for (const s of this.sails) s.set(r / 255, g / 255, b / 255, 1);
  }

  set alpha(value: number) {
    for (const a of this.alphas) a.value = value;
    // Under the alpha the script's distance says nothing can be seen, so nothing is drawn.
    this.model.visible = this.mirror.visible = value >= 1 / 255;
  }

  addTo(parent: THREE.Object3D): void {
    parent.add(this.mirror, this.model);
  }

  removeFrom(parent: THREE.Object3D): void {
    parent.remove(this.mirror, this.model);
    for (const root of [this.model, this.reflected]) {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) for (const m of mesh.material as THREE.Material[]) m.dispose();
      });
    }
  }
}

function seaPass(material: THREE.ShaderMaterial, order: number, geometry: THREE.BufferGeometry): THREE.Mesh {
  // WdmSeaDraw turns the depth buffer off, and all of it stays in three's opaque list to keep its turn.
  material.depthTest = false;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.transparent = false;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  return mesh;
}

const wakeVertex = /* glsl */ `
  attribute float shade;
  varying vec2 vUv;
  varying float vShade;
  void main() {
    vUv = uv;
    vShade = shade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** WdmShipWaterTrack: texture times the vertex colour, added onto the sea. */
const wakeFragment = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  varying float vShade;
  void main() {
    gl_FragColor = vec4(texture2D(map, vUv).rgb * vShade, 1.0);
  }
`;

/** One ship's wake on the map: WdmShip's 17-point strip over watermark.tga, rebuilt each frame. */
export class MapWake {
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;
  private readonly uv: THREE.BufferAttribute;
  private readonly shade: THREE.BufferAttribute;

  constructor(texture: THREE.Texture, points: number) {
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(points * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.uv = new THREE.BufferAttribute(new Float32Array(points * 2), 2).setUsage(THREE.DynamicDrawUsage);
    this.shade = new THREE.BufferAttribute(new Float32Array(points), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("uv", this.uv);
    geometry.setAttribute("shade", this.shade);
    // A triangle strip, as DrawPrimitiveUP drew it, as a list.
    const index: number[] = [];
    for (let i = 0; i + 2 < points; i++) index.push(i, i + 1, i + 2);
    geometry.setIndex(index);
    const material = new THREE.ShaderMaterial({
      vertexShader: wakeVertex,
      fragmentShader: wakeFragment,
      uniforms: { map: { value: texture } },
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** x, z, brightness, u, v for each point, from trackStrip. */
  set(strip: Float32Array): void {
    const p = this.position.array as Float32Array;
    const t = this.uv.array as Float32Array;
    const s = this.shade.array as Float32Array;
    for (let i = 0; i * 5 < strip.length; i++) {
      p.set([strip[i * 5], 0.01, strip[i * 5 + 1]], i * 3);
      s[i] = strip[i * 5 + 2];
      t.set([strip[i * 5 + 3], strip[i * 5 + 4]], i * 2);
    }
    this.position.needsUpdate = this.uv.needsUpdate = this.shade.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** WdmSea: the chart under everything, its covering pass, and two wave frames crossfading over both. */
export class MapSea {
  readonly group = new THREE.Group();
  private readonly frameA: { value: THREE.Texture };
  private readonly frameB: { value: THREE.Texture };
  private readonly mix = { value: 0 };
  private frame = 0;

  private constructor(
    base: THREE.Texture,
    private readonly waves: THREE.Texture[],
  ) {
    const geometry = new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE).rotateX(-Math.PI / 2);
    this.frameA = { value: waves[0] };
    this.frameB = { value: waves[1] };
    const pass = (alpha: number) =>
      new THREE.ShaderMaterial({
        vertexShader: mapSeaVertex,
        fragmentShader: mapSeaFragment,
        uniforms: { base: { value: base }, alpha: { value: alpha } },
        blending: THREE.CustomBlending,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
    const wave = new THREE.ShaderMaterial({
      vertexShader: mapSeaVertex,
      fragmentShader: mapWaveFragment,
      uniforms: { frameA: this.frameA, frameB: this.frameB, mixAmount: this.mix, alpha: { value: WAVE_ALPHA } },
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneFactor,
    });
    this.group.add(seaPass(pass(1), ORDER_SEA, geometry), seaPass(pass(COVER_ALPHA), ORDER_COVER, geometry), seaPass(wave, ORDER_WAVES, geometry));
  }

  static async load(): Promise<MapSea | null> {
    const names = Array.from({ length: WAVE_FRAMES }, (_, i) => getTexture(`wave_${String(i).padStart(4, "0")}.tga`, "WorldMap/Sea/Ani"));
    const [base, ...waves] = await Promise.all([getTexture("sea.tga", "WorldMap/Sea"), ...names]);
    if (!base || waves.some((w) => !w)) return null;
    return new MapSea(base, waves as THREE.Texture[]);
  }

  update(dt: number): void {
    this.frame = (this.frame + WAVE_FPS * dt) % WAVE_FRAMES;
    const whole = Math.floor(this.frame);
    this.frameA.value = this.waves[whole];
    this.frameB.value = this.waves[(whole + 1) % WAVE_FRAMES];
    this.mix.value = this.frame - whole;
  }
}

import * as THREE from "three";
import { parseBumpZap } from "../formats/bumpzap";
import { getTexture } from "./assets";
import { seaFragment, seaVertex } from "./shaders";
import { gameFile, gameText } from "./vfs";
import { harmonicsOf, MAX_WAVE_DISTANCE, SeaWaves } from "./waves";
import { parseWeather, sunDirection, type Weather } from "./weather";

const RADIUS = 3000;
const GRID = 240;
const MAX_HARMONICS = 10;
export const WEATHER_ID = "Blue Sky";
/** WhrSea.c sets Sea.Pena.DepthSmall and DepthBig to 20. */
const SHORE_DEPTH = 20;
/** BigIslandMultiply in Weather/Init/Common.c. */
const BIG_ISLAND_FOAM = 0.3;

export interface ShoreMap {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4;
}

/** Island's tiled 8-bit depth map, stored beside the location's bounds INI. */
export async function loadShoreMap(path: string): Promise<ShoreMap | null> {
  const ini = await gameText(path);
  const value = (key: string) => ini?.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, "mi"))?.[1].trim();
  const file = value("DepthFile");
  const center = value("vBoxCenter")?.split(",").map(Number);
  const size = value("vBoxSize")?.split(",").map(Number);
  if (!file || !center || !size || ![center[0], center[2], size[0], size[2]].every(Number.isFinite) ||
      size[0] <= 0 || size[2] <= 0) return null;
  const bytes = await gameFile(`${file}.zap`);
  if (!bytes || bytes.byteLength < 24) return null;
  const view = new DataView(bytes);
  const width = view.getUint32(0, true);
  const tiles = view.getUint32(4, true);
  const tileSize = view.getUint32(8, true);
  const blocks = view.getUint32(20, true);
  const start = 24 + 2 * tiles * tiles;
  // Some shipped maps have extra bytes after the blocks declared in their header.
  if (!width || width > 4096 || !tileSize || width !== tiles * tileSize ||
      bytes.byteLength < start + blocks * tileSize * tileSize) return null;
  const packed = new Uint8Array(bytes);
  const pixels = new Uint8Array(width * width);
  for (let z = 0; z < tiles; z++) {
    for (let x = 0; x < tiles; x++) {
      const tile = view.getUint16(24 + 2 * (z * tiles + x), true);
      if (!(tile & 0x8000) && tile >= blocks) return null;
      for (let row = 0; row < tileSize; row++) {
        const out = ((z * tileSize + row) * width + x * tileSize);
        if (tile & 0x8000) pixels.fill(tile & 0xff, out, out + tileSize);
        else {
          const offset = start + (tile * tileSize + row) * tileSize;
          pixels.set(packed.subarray(offset, offset + tileSize), out);
        }
      }
    }
  }
  const texture = new THREE.DataTexture(pixels, width, width, THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, bounds: new THREE.Vector4(center[0], center[2], 2 * size[0], 2 * size[2]) };
}

function bumpTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Every weather uses the same bump animation, and it is large. */
let bumpFrames: Promise<THREE.Texture[]> | null = null;

async function loadBump(): Promise<THREE.Texture[]> {
  const zap = await gameFile("RESOURCE/Textures/WEATHER/SEA/BUMP_G3/bump.zap");
  if (!zap) throw new Error("Sea textures are missing.");
  const bump = parseBumpZap(zap);
  return bump.frames.map((f) => bumpTexture(f, bump.width, bump.height));
}

/**
 * The sea surface in its own scene. It draws after the world and reads the world's colour and depth,
 * which stands in for the original's blending over the frame buffer. Vertices crowd around the camera
 * as the original's LOD grid does.
 */
export class Sea {
  readonly scene = new THREE.Scene();
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  private constructor(
    private readonly weather: Weather,
    readonly waves: SeaWaves,
    private readonly bumpFrames: THREE.Texture[],
    textures: Record<"foamA" | "foamB", THREE.Texture>,
  ) {
    const geometry = new THREE.PlaneGeometry(2, 2, GRID, GRID);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      const stretch = (v: number) => Math.sign(v) * Math.abs(v) ** 3 * RADIUS;
      position.setX(i, stretch(position.getX(i)));
      position.setZ(i, stretch(position.getZ(i)));
    }
    const s = weather.sea;
    this.material = new THREE.ShaderMaterial({
      vertexShader: seaVertex,
      fragmentShader: seaFragment,
      // Swell hides the water behind it, so the surface must depth test against itself. The world's own
      // depth is a texture the fragment shader reads; this buffer holds only the sea.
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        sceneColor: { value: null },
        sceneDepth: { value: null },
        terrainDepth: { value: null },
        shoreMap: { value: null },
        shoreBounds: { value: new THREE.Vector4() },
        hasShoreMap: { value: false },
        hasTerrainDepth: { value: false },
        terrainCenter: { value: new THREE.Vector2() },
        bumpA: { value: bumpFrames[0] },
        bumpB: { value: bumpFrames[0] },
        bumpBlend: { value: 0 },
        bumpOffset: { value: new THREE.Vector2() },
        bumpTile: { value: s.bumpTile },
        reflection: { value: null },
        wakeMap: { value: null },
        wakeBounds: { value: new THREE.Vector3(0, 0, 1) },
        foamA: { value: textures.foamA },
        foamB: { value: textures.foamB },
        waves: { value: Array.from({ length: MAX_HARMONICS }, () => new THREE.Vector4()) },
        waveCount: { value: Math.min(waves.harmonics.length, MAX_HARMONICS) },
        waveScale: { value: waves.scale },
        seaOffset: { value: waves.offset },
        maxWaveDistance: { value: MAX_WAVE_DISTANCE },
        frenelCoefficient: { value: s.fresnel },
        attenuation: { value: s.attenuation },
        reflectivity: { value: s.reflection },
        transparency: { value: s.transparency },
        seaSkyColor: { value: new THREE.Vector3(...s.skyColor) },
        waterColor: { value: new THREE.Vector3(...s.waterColor) },
        foamColor: { value: new THREE.Vector3(...s.foamColor) },
        windDirection: { value: new THREE.Vector2(Math.sin(weather.windAngle), Math.cos(weather.windAngle)) },
        resolution: { value: new THREE.Vector2(1, 1) },
        sunDirection: { value: new THREE.Vector3(...sunDirection(weather)) },
        fogColor: { value: new THREE.Vector3(...weather.fogColor) },
        fogDensity: { value: weather.fogSeaDensity },
        roadStart: { value: s.roadStart },
        roadPower: { value: s.roadPower },
        roadColor1: { value: new THREE.Vector3(...s.roadColor1) },
        roadColor2: { value: new THREE.Vector3(...s.roadColor2) },
        shoreDepth: { value: SHORE_DEPTH },
        bigFoam: { value: BIG_ISLAND_FOAM },
        seaTime: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  static async load(weatherSource: string, id = WEATHER_ID, maxHeight?: number): Promise<Sea> {
    const weather = parseWeather(weatherSource, id);
    const [frames, foamA, foamB] = await Promise.all([
      (bumpFrames ??= loadBump()),
      getTexture("weather/sea/pena/pena.tga"),
      getTexture("weather/sea/pena/pena1.tga"),
    ]);
    if (!foamA || !foamB) throw new Error("Sea textures are missing.");
    return new Sea(weather, new SeaWaves(harmonicsOf(weatherSource, id), maxHeight), frames, { foamA, foamB });
  }

  /** CreateWeatherEnvironment's sCurrentFog: SpecialSeaFog while sailing, if the weather has one, and its Fog otherwise. */
  useFog(atSea: boolean): void {
    const fog = atSea ? this.weather.seaFog : null;
    const u = this.material.uniforms;
    u.fogDensity.value = fog?.seaDensity ?? this.weather.fogSeaDensity;
    u.fogColor.value.set(...(fog?.color ?? this.weather.fogColor));
  }

  /** The wind as it wavers, the sky and land to mirror, and the ships' wakes. */
  surround(windAngle: number, reflection: THREE.CubeTexture, wakes: { map: THREE.Texture; bounds: THREE.Vector3 }): void {
    const u = this.material.uniforms;
    u.windDirection.value.set(Math.sin(windAngle), Math.cos(windAngle));
    u.reflection.value = reflection;
    u.wakeMap.value = wakes.map;
    u.wakeBounds.value.copy(wakes.bounds);
  }

  /** target's colour and depth are the world as drawn this frame. */
  update(time: number, camera: THREE.PerspectiveCamera, target: THREE.WebGLRenderTarget, terrainDepth: THREE.DepthTexture | null, terrainCenter: THREE.Vector3, shoreMap: ShoreMap | null): void {
    const u = this.material.uniforms;
    u.seaTime.value = time;
    u.sceneColor.value = target.texture;
    u.sceneDepth.value = target.depthTexture;
    u.shoreMap.value = shoreMap?.texture ?? null;
    u.hasShoreMap.value = shoreMap !== null;
    if (shoreMap) u.shoreBounds.value.copy(shoreMap.bounds);
    u.terrainDepth.value = terrainDepth;
    u.hasTerrainDepth.value = terrainDepth !== null;
    if (terrainDepth) u.terrainCenter.value.set(terrainCenter.x, -terrainCenter.z);
    u.resolution.value.set(target.width, target.height);
    this.waves.harmonics.slice(0, MAX_HARMONICS).forEach((h, i) => {
      u.waves.value[i].set(h.dirX, h.dirZ, h.amplitude, this.waves.phaseOf(h));
    });

    const s = this.weather.sea;
    const position = time * s.bumpAnimSpeed;
    const frame = Math.floor(position) % this.bumpFrames.length;
    u.bumpA.value = this.bumpFrames[frame];
    u.bumpB.value = this.bumpFrames[(frame + 1) % this.bumpFrames.length];
    u.bumpBlend.value = position - Math.floor(position);
    const move = time * s.bumpSpeed;
    u.bumpOffset.value.set(Math.cos(s.bumpAngle) * move, Math.sin(s.bumpAngle) * move);

    const eye = camera.position;
    this.mesh.position.set(eye.x, 0, eye.z);
  }
}

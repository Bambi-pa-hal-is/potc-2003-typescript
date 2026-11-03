import * as THREE from "three";
import { parseBumpZap } from "../formats/bumpzap";
import { getTexture } from "./assets";
import { seaFragment, seaVertex } from "./shaders";
import { gameFile } from "./vfs";
import { harmonicsOf, MAX_WAVE_DISTANCE, SeaWaves } from "./waves";
import { parseWeather, sunDirection, type Weather } from "./weather";

const RADIUS = 3000;
const GRID = 240;
const MAX_HARMONICS = 10;
export const WEATHER_ID = "Blue Sky";
/** Sun.Glow.Dist and Sun.Glow.Size in Day.c. */
export const SUN_GLOW_DISTANCE = 3500;
export const SUN_GLOW_SIZE = 1250;
/** How deep the water is where beach foam gives out, in metres. Sea.Pena.DepthSmall is 20, read per vertex over a far coarser grid. */
const SHORE_DEPTH = 1.6;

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
    textures: Record<"skySide" | "skyUp" | "foamA" | "sunGlow", THREE.Texture>,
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
        bumpA: { value: bumpFrames[0] },
        bumpB: { value: bumpFrames[0] },
        bumpBlend: { value: 0 },
        bumpOffset: { value: new THREE.Vector2() },
        bumpTile: { value: s.bumpTile },
        skySide: { value: textures.skySide },
        skyUp: { value: textures.skyUp },
        foamA: { value: textures.foamA },
        sunGlow: { value: textures.sunGlow },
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
        sunGlowDistance: { value: SUN_GLOW_DISTANCE },
        sunGlowSize: { value: SUN_GLOW_SIZE },
        fogColor: { value: new THREE.Vector3(...weather.fogColor) },
        fogDensity: { value: weather.fogSeaDensity },
        roadStart: { value: s.roadStart },
        roadPower: { value: s.roadPower },
        roadColor1: { value: new THREE.Vector3(...s.roadColor1) },
        roadColor2: { value: new THREE.Vector3(...s.roadColor2) },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 9000 },
        shoreDepth: { value: SHORE_DEPTH },
        seaTime: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  static async load(weatherSource: string, id = WEATHER_ID, maxHeight?: number): Promise<Sea> {
    const weather = parseWeather(weatherSource, id);
    const dir = weather.skyDir;
    const [frames, skySide, skyUp, foamA, sunGlow] = await Promise.all([
      (bumpFrames ??= loadBump()),
      getTexture(`${dir}sky_side.tga`),
      getTexture(`${dir}sky_up.tga`),
      getTexture("weather/sea/pena/pena.tga"),
      getTexture("weather/sun/glow/sunglow.tga"),
    ]);
    if (!skySide || !skyUp || !foamA || !sunGlow) throw new Error("Sea textures are missing.");
    for (const t of [skySide, skyUp, sunGlow]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return new Sea(weather, new SeaWaves(harmonicsOf(weatherSource, id), maxHeight), frames, {
      skySide,
      skyUp,
      foamA,
      sunGlow,
    });
  }

  /** CreateWeatherEnvironment's sCurrentFog: SpecialSeaFog while sailing, if the weather has one, and its Fog otherwise. */
  useFog(atSea: boolean): void {
    const fog = atSea ? this.weather.seaFog : null;
    const u = this.material.uniforms;
    u.fogDensity.value = fog?.seaDensity ?? this.weather.fogSeaDensity;
    u.fogColor.value.set(...(fog?.color ?? this.weather.fogColor));
  }

  /** target's colour and depth are the world as drawn this frame. */
  update(time: number, camera: THREE.PerspectiveCamera, target: THREE.WebGLRenderTarget): void {
    const u = this.material.uniforms;
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.seaTime.value = time;
    u.sceneColor.value = target.texture;
    u.sceneDepth.value = target.depthTexture;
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

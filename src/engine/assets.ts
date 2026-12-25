import * as THREE from "three";
import { parseCol, parseGm, vertexLayout, OBJ_CULL, OBJ_VISIBLE, type GmFile, type GmVertexBuffer } from "../formats/gm";
import { parseTx } from "../formats/tx";
import type { ModelSetup } from "./locations";
import { ammoFragment, bakedVertex, litVertex, locationEffectFragment, locationEffectVertex, mapModelFragment, mapModelVertex, surfaceFragment } from "./shaders";
import { gameFile } from "./vfs";

const textures = new Map<string, Promise<THREE.Texture | null>>();

async function loadTexture(name: string, folder: string, anisotropy: number): Promise<THREE.Texture | null> {
  const lower = name.toLowerCase();
  const file = lower.endsWith(".tx") ? name : `${name}.tx`;
  const buffer =
    (folder ? await gameFile(`RESOURCE/Textures/${folder}/${file}`) : null) ??
    (await gameFile(`RESOURCE/Textures/${file}`));
  if (!buffer) return null;
  const tx = parseTx(buffer);
  if (tx.layered) return null;

  let texture: THREE.Texture;
  const mips = tx.mips.map((m) => ({ data: m.data, width: m.width, height: m.height }));
  if (tx.format === "RGBA8") {
    const data = new THREE.DataTexture(mips[0].data, tx.width, tx.height, THREE.RGBAFormat);
    data.mipmaps = mips as unknown as THREE.DataTexture["mipmaps"];
    texture = data;
  } else {
    const format =
      tx.format === "DXT1"
        ? THREE.RGBA_S3TC_DXT1_Format
        : tx.format === "DXT3"
          ? THREE.RGBA_S3TC_DXT3_Format
          : THREE.RGBA_S3TC_DXT5_Format;
    texture = new THREE.CompressedTexture(mips as unknown as ImageData[], tx.width, tx.height, format);
  }
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = mips.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  texture.generateMipmaps = false;
  // The repeated ground grain should fade into the mip chain at grazing angles.
  texture.anisotropy = anisotropy;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  texture.userData.hasAlpha = tx.format !== "DXT1" && tx.sourceFormat !== "D3D23" && tx.sourceFormat !== "D3D22";
  return texture;
}

export function getTexture(name: string, folder = "", anisotropy = 16): Promise<THREE.Texture | null> {
  const key = `${anisotropy}:${folder}/${name}`.toLowerCase();
  let hit = textures.get(key);
  if (!hit) {
    hit = loadTexture(name, folder, anisotropy);
    textures.set(key, hit);
  }
  return hit;
}

/** Shared by every material, so changing location updates the whole scene in one place. */
export interface Lighting {
  ambient: THREE.Color;
  sunColor: THREE.Color;
  sunDirection: THREE.Vector3;
  fogColor: THREE.Color;
  fogDensity: { value: number };
  /** The eight location lights nearest the player, in display space. */
  lightPosition: THREE.Vector3[];
  lightColor: THREE.Color[];
  lightFalloff: THREE.Vector4[];
}


/** Weathers[n].LightingLm: day, evening, mn or storm, each with its own baked shadow.tga. */
let lightmapPath = "day";

export function setLightmapPath(path: string): void {
  lightmapPath = path;
}

/** baked: DLightModel with vertex lighting. lit: Animation. ammo: EnvAmmoShader. map: WdmModelDrawStd. */
export type Shading = "baked" | "lit" | "ammo" | "map";

const fallback = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
fallback.needsUpdate = true;

export async function makeMaterial(
  gm: GmFile,
  materialIndex: number,
  folder: string,
  shading: Shading,
  culled: boolean,
  lighting: Lighting,
  shadowFolder = "",
): Promise<THREE.ShaderMaterial> {
  const m = gm.materials[materialIndex];
  // GEOM_SERVICE::CreateTexture: shadow.tga is the model folder's baked shadow map, not a texture of its own.
  // Walls carry it second, over their own texture. Ground carries it first, under a detail like bump_land.tga.
  const isMap = (name: string | null | undefined) => name?.toLowerCase() === "shadow.tga";
  const base = m.textures[0] ? await getTexture(m.textures[0], isMap(m.textures[0]) ? shadowFolder : folder) : null;
  if (shading === "map") {
    return new THREE.ShaderMaterial({
      vertexShader: mapModelVertex,
      fragmentShader: mapModelFragment,
      side: culled ? THREE.FrontSide : THREE.DoubleSide,
      uniforms: { base: { value: base ?? fallback }, alpha: { value: 1 }, sails: { value: new THREE.Vector4() } },
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  }
  const groundDetail = shading === "baked" && isMap(m.textures[0]) && m.textures[1]?.toLowerCase() === "bump_land.tga";
  const second = m.textures[1]
    ? await getTexture(m.textures[1], isMap(m.textures[1]) ? shadowFolder : folder, groundDetail ? 1 : 16)
    : null;
  const detail = shading === "baked" ? second : null;
  // Only location models test alpha: the Animation technique turns it off. A shadow map's alpha is no mask.
  const alphaCut = shading === "baked" && base?.userData.hasAlpha && !isMap(m.textures[0]) ? 0.5 : 0;
  return new THREE.ShaderMaterial({
    vertexShader: shading === "baked" ? bakedVertex : litVertex,
    fragmentShader: shading === "ammo" ? ammoFragment : surfaceFragment,
    vertexColors: shading === "baked" || (shading === "lit" && gm.vertexBuffers.some(v => v.animated)),
    side: culled ? THREE.FrontSide : THREE.DoubleSide,
    uniforms: {
      base: { value: base ?? fallback },
      detail: { value: detail ?? fallback },
      environment: { value: second ?? fallback },
      hasDetail: { value: !!detail },
      groundDetail: { value: groundDetail ? m.diffuse : -1 },
      alphaCut: { value: alphaCut },
      blend: { value: 1 },
      materialDiffuse: { value: m.diffuse },
      ambient: { value: lighting.ambient },
      sunColor: { value: lighting.sunColor },
      sunDirection: { value: lighting.sunDirection },
      fogColor: { value: lighting.fogColor },
      fogDensity: lighting.fogDensity,
      lightPosition: { value: lighting.lightPosition },
      lightColor: { value: lighting.lightColor },
      lightFalloff: { value: lighting.lightFalloff },
    },
  });
}

/**
 * Moves triangles with a coincident back-to-back twin to the end of a group, and returns how many there are.
 * The map ships have these. Drawn double-sided, each twin fights the other for the same depth and the texture
 * flickers, so they are culled, which leaves whichever one faces the camera. Everything else stays double-sided.
 */
function moveTwinsLast(indices: Uint32Array, start: number, count: number, position: Float32Array): number {
  const corner = (i: number) => `${position[i * 3].toFixed(2)},${position[i * 3 + 1].toFixed(2)},${position[i * 3 + 2].toFixed(2)}`;
  const shape = new Map<string, number>();
  const keys: string[] = [];
  for (let t = 0; t < count; t += 3) {
    const key = [indices[start + t], indices[start + t + 1], indices[start + t + 2]].map(corner).sort().join("|");
    keys.push(key);
    shape.set(key, (shape.get(key) ?? 0) + 1);
  }
  const single: number[] = [];
  const twins: number[] = [];
  keys.forEach((key, i) => {
    const triangle = [indices[start + i * 3], indices[start + i * 3 + 1], indices[start + i * 3 + 2]];
    (shape.get(key)! > 1 ? twins : single).push(...triangle);
  });
  indices.set([...single, ...twins], start);
  return twins.length;
}

/** Reversed winding: the file is left-handed, and the scene root mirrors z to display it. */
function objectIndices(gm: GmFile, vb: number): { indices: Uint32Array; groups: { start: number; count: number; object: number }[] } {
  const objects = gm.objects
    .map((o, object) => ({ o, object }))
    .filter(({ o }) => o.vertexBuffer === vb && o.flags & OBJ_VISIBLE)
    .sort((a, b) => a.o.material - b.o.material);
  const total = objects.reduce((n, { o }) => n + o.triangleCount * 3, 0);
  const indices = new Uint32Array(total);
  const groups: { start: number; count: number; object: number }[] = [];
  let out = 0;
  for (const { o, object } of objects) {
    const start = out;
    for (let t = 0; t < o.triangleCount; t++) {
      const i = (o.triangleStart + t) * 3;
      indices[out++] = gm.indices[i] + o.vertexStart;
      indices[out++] = gm.indices[i + 2] + o.vertexStart;
      indices[out++] = gm.indices[i + 1] + o.vertexStart;
    }
    groups.push({ start, count: out - start, object });
  }
  return { indices, groups };
}

function staticGeometry(vb: GmVertexBuffer, colors: Uint8Array | null, colorOffset: number): THREE.BufferGeometry {
  const layout = vertexLayout(vb);
  const view = new DataView(vb.data.buffer, vb.data.byteOffset, vb.data.byteLength);
  const n = vb.vertexCount;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const uv1 = new Float32Array(n * 2);
  const color = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const o = i * vb.stride;
    position[i * 3] = view.getFloat32(o, true);
    position[i * 3 + 1] = view.getFloat32(o + 4, true);
    position[i * 3 + 2] = view.getFloat32(o + 8, true);
    normal[i * 3] = view.getFloat32(o + layout.normal, true);
    normal[i * 3 + 1] = view.getFloat32(o + layout.normal + 4, true);
    normal[i * 3 + 2] = view.getFloat32(o + layout.normal + 8, true);
    uv[i * 2] = view.getFloat32(o + layout.uv0, true);
    uv[i * 2 + 1] = view.getFloat32(o + layout.uv0 + 4, true);
    if (vb.uvSets > 1) {
      uv1[i * 2] = view.getFloat32(o + layout.uv0 + 8, true);
      uv1[i * 2 + 1] = view.getFloat32(o + layout.uv0 + 12, true);
    }
    // D3DCOLOR bytes are B, G, R, A
    const src = colors ?? vb.data;
    const c = colors ? (colorOffset + i) * 4 : o + layout.color;
    color[i * 3] = src[c + 2] / 255;
    color[i * 3 + 1] = src[c + 1] / 255;
    color[i * 3 + 2] = src[c] / 255;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
  g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  return g;
}

export interface StaticModel {
  gm: GmFile;
  group: THREE.Group;
}

/** A rigid model: location geometry with its baked lighting, or a weapon lit at runtime. */
export async function loadStaticModel(
  path: string,
  lightingName: string,
  folder: string,
  lighting: Lighting,
  shading: Shading = "baked",
): Promise<StaticModel | null> {
  const buffer = await gameFile(`${path}.gm`);
  if (!buffer) return null;
  const gm = parseGm(buffer);
  const shadowFolder = `lighting/${lightmapPath}/${path.replace(/^RESOURCE\/MODELS\//i, "").replace(/\/[^/]*$/, "")}`;
  const colBuffer = shading === "baked" ? await gameFile(`${path}_${lightingName}.col`) : null;
  const colors = colBuffer ? parseCol(colBuffer, gm.totalVertices) : null;

  const group = new THREE.Group();
  group.name = path;
  let colorOffset = 0;
  for (let v = 0; v < gm.vertexBuffers.length; v++) {
    const vb = gm.vertexBuffers[v];
    if (vb.animated || !vb.vertexCount) {
      colorOffset += vb.vertexCount;
      continue;
    }
    const geometry = staticGeometry(vb, colors, colorOffset);
    colorOffset += vb.vertexCount;
    const { indices, groups } = objectIndices(gm, v);
    if (!indices.length) continue;
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    const materials: THREE.Material[] = [];
    const slot = new Map<string, number>();
    const add = async (start: number, count: number, material: number, culled: boolean) => {
      if (!count) return;
      const key = `${material}/${culled}`;
      let index = slot.get(key);
      if (index === undefined) {
        index = materials.length;
        slot.set(key, index);
        materials.push(await makeMaterial(gm, material, folder, shading, culled, lighting, shadowFolder));
      }
      geometry.addGroup(start, count, index);
    };
    for (const g of groups) {
      const o = gm.objects[g.object];
      const culled = !!(o.flags & OBJ_CULL);
      const twins = shading === "map" && !culled ? moveTwinsLast(indices, g.start, g.count, geometry.getAttribute("position").array as Float32Array) : 0;
      await add(g.start, g.count - twins, o.material, culled);
      await add(g.start + g.count - twins, twins, o.material, true);
    }
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { gm, group };
}

/** MODULES/Techniques/location/maineffects.sha. mode picks the sum in locationEffectFragment. */
const TECHNIQUES: Record<string, { mode: number; blend: "alpha" | "add" | null; depthWrite: boolean; alpha?: number }> = {
  LocationModelBlend: { mode: 0, blend: "alpha", depthWrite: false },
  LocationWindows: { mode: 0, blend: "alpha", depthWrite: true },
  LocationRiverFloor: { mode: 0, blend: null, depthWrite: false },
  LocationRiverFloorBlend: { mode: 1, blend: "alpha", depthWrite: false, alpha: 0x8f / 255 },
  LocationRiver: { mode: 1, blend: "alpha", depthWrite: false, alpha: 0x90 / 255 },
  LocationWaterFall: { mode: 2, blend: "alpha", depthWrite: false },
  LocVisRays: { mode: 3, blend: "add", depthWrite: false },
  EnvironmentShader: { mode: 4, blend: null, depthWrite: true },
};

/** LocLoad_LoadModel: the script's technique, draw level and sliding textures. time is the game's clock. */
export function applyModelSetup(group: THREE.Object3D, setup: ModelSetup, time: { value: number }): void {
  const technique = TECHNIQUES[setup.tech];
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (setup.level !== null) mesh.renderOrder = setup.level;
    if (!technique) return;
    for (const material of [mesh.material].flat() as THREE.ShaderMaterial[]) {
      material.vertexShader = locationEffectVertex;
      material.fragmentShader = locationEffectFragment;
      material.transparent = technique.blend !== null;
      material.depthWrite = technique.depthWrite;
      if (technique.blend === "add") {
        material.blending = THREE.CustomBlending;
        material.blendSrc = THREE.SrcAlphaFactor;
        material.blendDst = THREE.OneFactor;
      }
      Object.assign(material.uniforms, {
        mode: { value: technique.mode },
        fixedAlpha: { value: technique.alpha ?? -1 },
        slide: { value: new THREE.Vector4(...setup.slide) },
        time,
        reflection: { value: setup.reflection },
      });
      material.uniforms.alphaCut.value = 0;
      material.needsUpdate = true;
    }
  });
}

/** Collision triangles from a model's BSP, as flat positions for the camera's ray tests. */
export function collisionGeometry(gm: GmFile): THREE.BufferGeometry | null {
  if (!gm.bsp) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(gm.bsp.vertices, 3));
  g.setIndex(new THREE.BufferAttribute(gm.bsp.triangles, 1));
  return g;
}

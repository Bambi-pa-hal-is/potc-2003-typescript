/**
 * Draws a location, an island or the world straight from above, for the map on M. Only tools/render-maps.ts loads this: the pictures are made
 * once and kept in maps/. Everything is in game coordinates, with x to the right and z up the picture.
 */

import * as THREE from "three";
import { parseGm } from "../formats/gm";
import { parsePtc, type PtcFile } from "../formats/ptc";
import { indoors, islandKey, WORLD, type MapPicture } from "../engine/landmap";
import { applyModelSetup, loadStaticModel } from "../engine/assets";
import type { LocationDef } from "../engine/locations";
import { gameFile } from "../engine/vfs";

// Reaches into the game as the other dev tools do: through its own fields, not a public API.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

const SIZE = 1024; // the longer side
const SUPERSAMPLE = 2;
const FLOOR_GRID = 256;
/** Indoors everything this far above the floor is cut away, which takes the ceiling off and leaves the walls. */
const INDOOR_CUT = 2.2;
const SEA_COLOR = 0x1d4a5c;
const EMPTY_COLOR = 0x14100b;

/** Locations that look the same share a picture. */
export function pictureKey(def: LocationDef): string {
  return [def.modelsPath.replace(/\/+$/, ""), def.locators, def.patch, ...def.models].join("|").toLowerCase();
}

interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** The height of the ground everywhere: the highest floor of the walk mesh, and the nearest floor off its edge. */
function floorMap(ptc: PtcFile, b: Bounds): THREE.DataTexture {
  const n = FLOOR_GRID;
  const heights = new Float32Array(n * n).fill(-Infinity);
  const sx = (b.maxX - b.minX) / n;
  const sz = (b.maxZ - b.minZ) / n;
  for (let t = 0; t < ptc.triangleCount; t++) {
    const [p, q, r] = [0, 1, 2].map((k) => {
      const i = ptc.indices[t * 3 + k] * 3;
      return [(ptc.vertices[i] - b.minX) / sx, ptc.vertices[i + 1], (ptc.vertices[i + 2] - b.minZ) / sz];
    });
    const area = (q[0] - p[0]) * (r[2] - p[2]) - (r[0] - p[0]) * (q[2] - p[2]);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(p[2], q[2], r[2]) - 0.5)); y <= Math.min(n - 1, Math.max(p[2], q[2], r[2])); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0]) - 0.5)); x <= Math.min(n - 1, Math.max(p[0], q[0], r[0])); x++) {
        const v = ((x + 0.5 - p[0]) * (r[2] - p[2]) - (r[0] - p[0]) * (y + 0.5 - p[2])) / area;
        const w = ((q[0] - p[0]) * (y + 0.5 - p[2]) - (x + 0.5 - p[0]) * (q[2] - p[2])) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        heights[y * n + x] = Math.max(heights[y * n + x], p[1] + v * (q[1] - p[1]) + w * (r[1] - p[1]));
      }
    }
  }
  const queue: number[] = [];
  heights.forEach((h, i) => h > -Infinity && queue.push(i));
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % n;
    for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n]) {
      if (j < 0 || j >= n * n || heights[j] > -Infinity) continue;
      heights[j] = heights[i];
      queue.push(j);
    }
  }
  const texture = new THREE.DataTexture(heights, n, n, THREE.RedFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/** Adds the ceiling cut to one of the game's own materials. World z is mirrored for display. */
function cutAbove(material: THREE.ShaderMaterial, floor: THREE.Texture, b: Bounds): void {
  Object.assign(material.uniforms, {
    cutFloor: { value: floor },
    cutArea: { value: new THREE.Vector4(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ) },
  });
  material.vertexShader = `varying vec3 vCut;\n${material.vertexShader.replace(/\}\s*$/, "  vCut = (modelMatrix * vec4(position, 1.0)).xyz;\n}")}`;
  material.fragmentShader = `uniform sampler2D cutFloor;\nuniform vec4 cutArea;\nvarying vec3 vCut;\n${material.fragmentShader.replace(
    /void main\(\) \{/,
    `void main() {\n  if (vCut.y > texture2D(cutFloor, clamp((vec2(vCut.x, -vCut.z) - cutArea.xy) / cutArea.zw, 0.0, 1.0)).r + ${INDOOR_CUT.toFixed(1)}) discard;`,
  )}`;
  material.needsUpdate = true;
}

/** Rooms and caves are dark, and a map must be readable: lifts what was drawn to an even brightness. */
function expose(data: Uint8ClampedArray): void {
  const empty = (i: number) => {
    const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    return color === EMPTY_COLOR || color === SEA_COLOR;
  };
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (empty(i)) continue;
    sum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    count++;
  }
  const gain = Math.min(3, Math.max(1, 90 / Math.max(1, sum / Math.max(1, count))));
  for (let i = 0; i < data.length; i += 4) {
    if (!empty(i)) for (let c = i; c < i + 3; c++) data[c] *= gain;
    data[i + 3] = 255;
  }
}

type Made = { picture: Omit<MapPicture, "file">; image: string };

/** Any of the maps: a location's id, `island|Oxbay`, or `world`. */
export function renderMap(g: G, id: string): Promise<Made> {
  if (id === WORLD) return renderWorldMap(g);
  return id.startsWith(islandKey("")) ? renderIslandMap(g, id.slice(islandKey("").length)) : renderLocationMap(g, id);
}

/** Some room round what a map shows. */
function widen(b: Bounds, part: number, least: number): void {
  const margin = Math.max(least, Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * part);
  b.minX -= margin;
  b.minZ -= margin;
  b.maxX += margin;
  b.maxZ += margin;
}

/** A scene in game coordinates, which are mirrored for display. */
function newScene(): { scene: THREE.Scene; world: THREE.Group } {
  const scene = new THREE.Scene();
  const world = new THREE.Group();
  world.scale.z = -1;
  scene.add(world);
  return { scene, world };
}

/** The part of a scene that stands above the water. */
function landBounds(root: THREE.Object3D): Bounds {
  const b: Bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const position = o.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld);
      if (v.y < 0.5) continue;
      b.minX = Math.min(b.minX, v.x);
      b.maxX = Math.max(b.maxX, v.x);
      b.minZ = Math.min(b.minZ, -v.z);
      b.maxZ = Math.max(b.maxZ, -v.z);
    }
  });
  if (b.minX > b.maxX) throw new Error("no land");
  return b;
}

/** An island as it stands in its sea, with its forts. The doors are its landing places. */
async function renderIslandMap(g: G, id: string): Promise<Made> {
  const island = g.shops.island(id);
  const base = `RESOURCE/MODELS/${island.folder}`;
  const file = await gameFile(`${base}/${island.model}_locators.gm`);
  const doors: MapPicture["doors"] = {};
  for (const l of file ? parseGm(file).labels : []) if (l.groupName.toLowerCase() === "reload") doors[l.name.toLowerCase()] = [+l.matrix[12].toFixed(2), +l.matrix[14].toFixed(2)];
  const { scene, world } = newScene();
  g.applyAtmosphere({ ...g.location, outdoors: true, hasSea: true });
  const names = [island.model, `${island.model}_seabed`, ...island.reloads.flatMap((r: { fort?: { model: string } }) => (r.fort ? [r.fort.model] : []))];
  const models = await Promise.all(names.map((m) => loadStaticModel(`${base}/${m}`, "day1", "", g.lighting)));
  if (!models[0]) throw new Error("no model");
  world.add(models[0].group);
  const b = landBounds(world);
  for (const m of models.slice(1)) if (m) world.add(m.group);
  for (const link of island.reloads as { name: string }[]) {
    const spot = doors[link.name.toLowerCase()];
    if (!spot) continue;
    b.minX = Math.min(b.minX, spot[0]);
    b.maxX = Math.max(b.maxX, spot[0]);
    b.minZ = Math.min(b.minZ, spot[1]);
    b.maxZ = Math.max(b.maxZ, spot[1]);
  }
  widen(b, 0.06, 1);
  return picture(g, scene, world, b, true, doors);
}

/** The world map's own islands. The doors are the islands, by id. */
async function renderWorldMap(g: G): Promise<Made> {
  const { scene, world } = newScene();
  const islands = await loadStaticModel("RESOURCE/MODELS/WorldMap/islands", "", "WorldMap/geometry", g.lighting, "map");
  if (!islands) throw new Error("no model");
  world.add(islands.group);
  const b = landBounds(world);
  widen(b, 0.05, 1);
  const doors: MapPicture["doors"] = {};
  for (const i of await g.shops.mapIslands()) doors[i.id.toLowerCase()] = [i.centreX, i.centreZ];
  g.applyAtmosphere({ ...g.location, outdoors: true, hasSea: true });
  return picture(g, scene, world, b, true, doors);
}

async function renderLocationMap(g: G, id: string): Promise<Made> {
  const def: LocationDef = g.table.get(id.toLowerCase());
  const base = `RESOURCE/MODELS/${def.modelsPath}`;
  const patch = def.patch ? await gameFile(`${base}/${def.patch}.ptc`) : null;
  if (!patch) throw new Error("no walk mesh");
  const ptc = parsePtc(patch);
  const locatorFile = def.locators ? await gameFile(`${base}/${def.locators}.gm`) : null;
  const labels = locatorFile ? parseGm(locatorFile).labels : [];
  const doors: MapPicture["doors"] = {};
  for (const l of labels) if (l.groupName.toLowerCase() === "reload") doors[l.name.toLowerCase()] = [+l.matrix[12].toFixed(2), +l.matrix[14].toFixed(2)];

  // What can be walked on, and the doors, with some room round it.
  const b: Bounds = { minX: ptc.min[0], minZ: ptc.min[2], maxX: ptc.max[0], maxZ: ptc.max[2] };
  widen(b, 0.06, 1);

  g.applyAtmosphere(def);
  const { scene, world } = newScene();
  const models = await Promise.all(def.models.map((m) => loadStaticModel(`${base}/${m}`, "day1", "", g.lighting)));
  const floor = indoors(def.modelsPath) ? floorMap(ptc, b) : null;
  models.forEach((model, i) => {
    if (!model) return;
    const setup = def.setups.get(def.models[i]);
    if (setup) {
      applyModelSetup(model.group, setup, { value: 0 });
      if (setup.tech === "LocVisRays") return; // shafts of light, only for the eye inside
      if (setup.rotate) model.group.rotation.set(...setup.rotate);
      const spot = setup.locator && labels.find((l) => l.groupName.toLowerCase() === setup.locator!.group.toLowerCase() && l.name.toLowerCase() === setup.locator!.name.toLowerCase());
      if (spot) model.group.position.set(spot.matrix[12], spot.matrix[13], spot.matrix[14]);
    }
    if (floor)
      model.group.traverse((o) => {
        if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.ShaderMaterial[]) cutAbove(m, floor, b);
      });
    world.add(model.group);
  });
  const made = picture(g, scene, world, b, def.hasSea, doors);
  floor?.dispose();
  return made;
}

/** Draws a scene from above. */
function picture(g: G, scene: THREE.Scene, world: THREE.Group, b: Bounds, hasSea: boolean, doors: MapPicture["doors"]): Made {
  const width = b.maxX - b.minX;
  const depth = b.maxZ - b.minZ;
  const fog = g.lighting.fogDensity.value;
  if (hasSea) {
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(width * 2, depth * 2), new THREE.MeshBasicMaterial({ color: SEA_COLOR, transparent: true, opacity: 0.8, fog: false }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set((b.minX + b.maxX) / 2, 0, -(b.minZ + b.maxZ) / 2);
    sea.renderOrder = 100;
    scene.add(sea);
  }

  const camera = new THREE.OrthographicCamera(-width / 2, width / 2, depth / 2, -depth / 2, 1, 6000);
  camera.position.set((b.minX + b.maxX) / 2, 3000, -(b.minZ + b.maxZ) / 2);
  camera.up.set(0, 0, -1);
  camera.lookAt(camera.position.x, 0, camera.position.z);

  const scale = (SIZE * SUPERSAMPLE) / Math.max(width, depth);
  const w = Math.round(width * scale);
  const h = Math.round(depth * scale);
  const target = new THREE.WebGLRenderTarget(w, h);
  target.texture.colorSpace = THREE.NoColorSpace;
  const renderer: THREE.WebGLRenderer = g.renderer;
  const pixels = new Uint8Array(w * h * 4);
  const clear = renderer.getClearColor(new THREE.Color());
  // No await from here to the end of the render: the game's own frame shares the renderer and the lighting.
  g.lighting.fogDensity.value = 0;
  renderer.setClearColor(hasSea ? SEA_COLOR : EMPTY_COLOR, 1);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear);
  g.lighting.fogDensity.value = fog;

  const full = new OffscreenCanvas(w, h);
  const image = new ImageData(w, h);
  for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  expose(image.data);
  full.getContext("2d")!.putImageData(image, 0, 0);
  const small = document.createElement("canvas");
  small.width = Math.round(w / SUPERSAMPLE);
  small.height = Math.round(h / SUPERSAMPLE);
  const context = small.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(full, 0, 0, small.width, small.height);

  target.dispose();
  world.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat()) m.dispose();
  });
  const round = (v: number) => +v.toFixed(2);
  return {
    picture: { minX: round(b.minX), minZ: round(b.minZ), width: round(width), depth: round(depth), doors },
    image: small.toDataURL("image/webp", 0.85).split(",")[1],
  };
}

/** Every location, with those that share a picture under one key, then every island and the world. */
export function mapJobs(g: G): { key: string; ids: string[] }[] {
  const jobs = new Map<string, string[]>();
  for (const def of g.table.values() as Iterable<LocationDef>) {
    const key = pictureKey(def);
    jobs.set(key, [...(jobs.get(key) ?? []), def.id.toLowerCase()]);
  }
  for (const island of g.session.vm.globals.get("islands")) if (island.get("model")) jobs.set(islandKey(island.get("id")), [islandKey(island.get("id")).toLowerCase()]);
  jobs.set(WORLD, [WORLD]);
  return [...jobs].map(([key, ids]) => ({ key, ids }));
}

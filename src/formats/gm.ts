import { cString, Reader } from "./reader";

/** Geometry files: static and skinned models, locator sets, BSP collision. */

export const FLAG_BSP = 2;
export const OBJ_VISIBLE = 1;
export const OBJ_COLLISION = 1 << 4;
export const OBJ_ANIMATED = 1 << 5;
export const OBJ_CULL = 1 << 7;

export interface GmMaterial {
  groupName: string;
  name: string;
  diffuse: number;
  specular: number;
  gloss: number;
  selfIllum: number;
  textureTypes: number[];
  /** Texture file name per stage, null where the stage is unused. */
  textures: (string | null)[];
}

export interface GmLabel {
  groupName: string;
  name: string;
  flags: number;
  /** 4x4 row-major matrix with the translation in elements 12..14. */
  matrix: Float32Array;
  bones: number[];
  weights: number[];
}

export interface GmObject {
  groupName: string;
  name: string;
  flags: number;
  center: [number, number, number];
  radius: number;
  vertexBuffer: number;
  triangleCount: number;
  triangleStart: number;
  vertexCount: number;
  vertexStart: number;
  material: number;
}

export interface GmVertexBuffer {
  type: number;
  stride: number;
  animated: boolean;
  uvSets: number;
  vertexCount: number;
  data: Uint8Array;
}

export interface GmBsp {
  vertices: Float32Array;
  /** Three 24-bit vertex indices per triangle, already expanded. */
  triangles: Uint32Array;
}

export interface GmFile {
  version: string;
  flags: number;
  bboxSize: [number, number, number];
  bboxCenter: [number, number, number];
  radius: number;
  textures: string[];
  materials: GmMaterial[];
  labels: GmLabel[];
  objects: GmObject[];
  indices: Uint16Array;
  vertexBuffers: GmVertexBuffer[];
  totalVertices: number;
  bsp: GmBsp | null;
  trailingBytes: number;
}

const HEAD_SIZE = 72;
const LIGHT_SIZE = 80;
const BSP_NODE_SIZE = 24;

export function parseGm(buffer: ArrayBuffer | Uint8Array): GmFile {
  const r = new Reader(buffer);
  const version = r.ascii(4).split("").reverse().join("");
  if (version !== "1.05" && version !== "1.02") throw new Error(`unknown geometry version ${version}`);

  const flags = r.i32();
  const nameSize = r.i32();
  const nameCount = r.i32();
  const textureCount = r.i32();
  const materialCount = r.i32();
  const lightCount = r.i32();
  const labelCount = r.i32();
  const objectCount = r.i32();
  const triangleCount = r.i32();
  const vertexBufferCount = r.i32();
  const bboxSize = r.vec3();
  const bboxCenter = r.vec3();
  const radius = r.f32();
  if (r.pos !== HEAD_SIZE) throw new Error("header size");

  const names = r.slice(nameSize);
  r.pos += nameCount * 4;

  const textureOffsets = r.i32Array(textureCount);
  const textures = Array.from(textureOffsets, (o) => cString(names, o));

  const materials: GmMaterial[] = [];
  for (let i = 0; i < materialCount; i++) {
    const groupName = cString(names, r.i32());
    const name = cString(names, r.i32());
    const diffuse = r.f32();
    const specular = r.f32();
    const gloss = r.f32();
    const selfIllum = r.f32();
    const textureTypes = [r.i32(), r.i32(), r.i32(), r.i32()];
    const stages = [r.i32(), r.i32(), r.i32(), r.i32()];
    materials.push({
      groupName,
      name,
      diffuse,
      specular,
      gloss,
      selfIllum,
      textureTypes,
      textures: stages.map((t, s) => (textureTypes[s] !== 0 ? (textures[t] ?? null) : null)),
    });
  }

  r.pos += lightCount * LIGHT_SIZE;

  const labels: GmLabel[] = [];
  for (let i = 0; i < labelCount; i++) {
    const groupName = cString(names, r.i32());
    const name = cString(names, r.i32());
    const labelFlags = r.i32();
    const matrix = r.f32Array(16);
    const bones = [r.i32(), r.i32(), r.i32(), r.i32()];
    const weights = [r.f32(), r.f32(), r.f32(), r.f32()];
    labels.push({ groupName, name, flags: labelFlags, matrix, bones, weights });
  }

  const objects: GmObject[] = [];
  for (let i = 0; i < objectCount; i++) {
    const groupName = cString(names, r.i32());
    const name = cString(names, r.i32());
    const objectFlags = r.i32();
    const center = r.vec3();
    const objectRadius = r.f32();
    const vertexBuffer = r.i32();
    const objectTriangles = r.i32();
    const triangleStart = r.i32();
    const vertexCount = r.i32();
    const vertexStart = r.i32();
    const material = r.i32();
    r.pos += 8 * 4 + 4 * 4; // light and bone lists are not used at runtime
    r.i32(); // running triangle total, used only to map BSP hits back to objects
    objects.push({
      groupName,
      name,
      flags: objectFlags,
      center,
      radius: objectRadius,
      vertexBuffer,
      triangleCount: objectTriangles,
      triangleStart,
      vertexCount,
      vertexStart,
      material,
    });
  }

  const indices = r.u16Array(triangleCount * 3);

  const descriptors: { type: number; size: number }[] = [];
  for (let i = 0; i < vertexBufferCount; i++) descriptors.push({ type: r.i32(), size: r.i32() });

  let totalVertices = 0;
  const vertexBuffers: GmVertexBuffer[] = descriptors.map(({ type, size }) => {
    const uvSets = (type & 3) + 1;
    const animated = type >> 2 !== 0;
    const stride = 36 + (type & 3) * 8 + (type >> 2) * 8;
    const vertexCount = size / stride;
    totalVertices += vertexCount;
    return { type, stride, animated, uvSets, vertexCount, data: r.slice(size) };
  });

  let bsp: GmBsp | null = null;
  if (flags & FLAG_BSP) {
    const nodeCount = r.i32();
    const vertexCount = r.i32();
    const bspTriangles = r.i32();
    r.pos += nodeCount * BSP_NODE_SIZE;
    const vertices = r.f32Array(vertexCount * 3);
    const packed = r.slice(bspTriangles * 9);
    const triangles = new Uint32Array(bspTriangles * 3);
    for (let i = 0; i < triangles.length; i++) {
      const o = i * 3;
      triangles[i] = packed[o] | (packed[o + 1] << 8) | (packed[o + 2] << 16);
    }
    bsp = { vertices, triangles };
  }

  return {
    version,
    flags,
    bboxSize,
    bboxCenter,
    radius,
    textures,
    materials,
    labels,
    objects,
    indices,
    vertexBuffers,
    totalVertices,
    bsp,
    trailingBytes: r.remaining,
  };
}

/** Plain-layout vertex offsets inside a vertex buffer. */
export function vertexLayout(vb: GmVertexBuffer): { normal: number; color: number; uv0: number } {
  return vb.animated ? { normal: 20, color: 32, uv0: 36 } : { normal: 12, color: 24, uv0: 28 };
}

/** Baked vertex colours for a lighting preset. Sized one colour per vertex across all buffers. */
export function parseCol(buffer: ArrayBuffer, totalVertices: number): Uint8Array | null {
  return buffer.byteLength === totalVertices * 4 ? new Uint8Array(buffer) : null;
}

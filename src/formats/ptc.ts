import { cString, Reader } from "./reader";

/** Walk mesh. Characters only ever move across connected triangles of this mesh. */
export interface PtcFile {
  version: string;
  isSea: boolean;
  triangleCount: number;
  /** Vertex indices, 3 per triangle. */
  indices: Uint16Array;
  /** Neighbour triangle across each edge, -1 where the edge is a boundary. */
  neighbours: Int16Array;
  /** Normal index per triangle. */
  normalIndex: Uint16Array;
  materialIndex: Int8Array;
  vertices: Float32Array;
  normals: Float32Array;
  mapLength: number;
  mapWidth: number;
  /** start and size per map cell */
  map: Int32Array;
  mapIndices: Uint16Array;
  /** Two bits per triangle pair: which edge leads toward the target, 3 when unreachable. */
  pathTable: Uint8Array;
  lineSize: number;
  min: [number, number, number];
  max: [number, number, number];
  materials: string[];
}

const HEADER_SIZE = 76;
const TRIANGLE_SIZE = 16;

export function parsePtc(buffer: ArrayBuffer | Uint8Array): PtcFile {
  const r = new Reader(buffer);
  if (r.ascii(4) !== "PTC ") throw new Error("not a ptc file");
  r.pos += 4;
  const version = r.ascii(4);
  if (version !== "1.01" && version !== "1.00") throw new Error(`unknown ptc version ${version}`);
  r.pos += 4;
  const isSea = r.ascii(4) === "SEA ";
  r.pos += 4;
  const triangleCount = r.i32();
  const vertexCount = r.i32();
  const normalCount = r.i32();
  const mapLength = r.i32();
  const mapWidth = r.i32();
  const indexCount = r.i32();
  const lineSize = r.i32();
  const min = r.vec3();
  const max = r.vec3();
  if (r.pos !== HEADER_SIZE) throw new Error("ptc header size");

  const expected =
    HEADER_SIZE +
    triangleCount * TRIANGLE_SIZE +
    vertexCount * 12 +
    normalCount * 12 +
    mapLength * mapWidth * 8 +
    indexCount * 2 +
    lineSize * triangleCount +
    (version === "1.01" ? 4 + 256 : 0);
  if (expected !== r.bytes.length) throw new Error(`ptc size ${r.bytes.length}, expected ${expected}`);

  const indices = new Uint16Array(triangleCount * 3);
  const neighbours = new Int16Array(triangleCount * 3);
  const normalIndex = new Uint16Array(triangleCount);
  const materialIndex = new Int8Array(triangleCount);
  for (let t = 0; t < triangleCount; t++) {
    indices[t * 3] = r.u16();
    indices[t * 3 + 1] = r.u16();
    indices[t * 3 + 2] = r.u16();
    normalIndex[t] = r.u16();
    neighbours[t * 3] = r.i16();
    neighbours[t * 3 + 1] = r.i16();
    neighbours[t * 3 + 2] = r.i16();
    materialIndex[t] = r.i8();
    r.i8();
  }
  const vertices = r.f32Array(vertexCount * 3);
  const normals = r.f32Array(normalCount * 3);
  const map = r.i32Array(mapLength * mapWidth * 2);
  const mapIndices = r.u16Array(indexCount);
  const pathTable = r.slice(lineSize * triangleCount);

  const materials: string[] = [];
  if (version === "1.01") {
    const count = r.i32();
    const table = r.slice(256);
    for (let i = 0; i < count; i++) materials.push(cString(table, i * 16));
  }

  return {
    version,
    isSea,
    triangleCount,
    indices,
    neighbours,
    normalIndex,
    materialIndex,
    vertices,
    normals,
    mapLength,
    mapWidth,
    map,
    mapIndices,
    pathTable,
    lineSize,
    min,
    max,
    materials,
  };
}

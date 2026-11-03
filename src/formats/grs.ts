import { Reader } from "./reader";

/** Grass placement: blocks of blades laid out on a grid one metre wide. */
export interface GrsFile {
  count: number;
  /** x, y, z per blade in world coordinates. */
  positions: Float32Array;
  /** width 0..1, height 0..1, then the frame and angle fields, each 0..15, per blade. */
  blades: Float32Array;
}

const HEADER_SIZE = 28;
const BLOCK_SIZE = 28;
const BLADE_SIZE = 8;
const GRID_STEP = 1 / 32;

export function parseGrs(buffer: ArrayBuffer | Uint8Array): GrsFile {
  const r = new Reader(buffer);
  if (r.ascii(8) !== "Grss1.00") throw new Error("not a grass file");
  const miniX = r.i32();
  const miniZ = r.i32();
  const startX = r.f32();
  const startZ = r.f32();
  const count = r.i32();
  const expected = HEADER_SIZE + miniX * miniZ * BLOCK_SIZE + count * BLADE_SIZE;
  if (expected !== r.bytes.length) throw new Error(`grs size ${r.bytes.length}, expected ${expected}`);

  const elements = HEADER_SIZE + miniX * miniZ * BLOCK_SIZE;
  const positions = new Float32Array(count * 3);
  const blades = new Float32Array(count * 4);
  let blockPos = r.pos;
  for (let z = 0; z < miniZ; z++) {
    for (let x = 0; x < miniX; x++) {
      r.pos = blockPos;
      const start = r.i32();
      const num = r.i32();
      blockPos += BLOCK_SIZE;
      r.pos = elements + start * BLADE_SIZE;
      for (let i = 0; i < num; i++) {
        const o = start + i;
        const bx = r.u8();
        const bz = r.u8();
        const size = r.u8();
        const packed = r.u8();
        const y = r.f32();
        positions[o * 3] = startX + x + bx * GRID_STEP;
        positions[o * 3 + 1] = y;
        positions[o * 3 + 2] = startZ + z + bz * GRID_STEP;
        blades[o * 4] = (size & 15) / 15;
        blades[o * 4 + 1] = (size >> 4) / 15;
        blades[o * 4 + 2] = packed & 15;
        blades[o * 4 + 3] = packed >> 4;
      }
    }
  }
  return { count, positions, blades };
}

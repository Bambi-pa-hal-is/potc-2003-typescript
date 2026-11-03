import { Reader } from "./reader";

/**
 * Sea normal maps, RESOURCE/Textures/WEATHER/SEA/BUMP_G3/bump.zap. The header is frames, width, height
 * and mips, followed by X1R5G5B5 frames. sea.dll builds them from height maps, so at rest a texel holds
 * (0, -1, 0) and the shader's basis turns that upward.
 */
export interface BumpFrames {
  width: number;
  height: number;
  /** RGBA8 per frame. */
  frames: Uint8Array[];
}

export function parseBumpZap(buffer: ArrayBuffer | Uint8Array): BumpFrames {
  const r = new Reader(buffer);
  const count = r.i32();
  const width = r.i32();
  const height = r.i32();
  const mips = r.i32();
  if (mips !== 1) throw new Error(`bump.zap with ${mips} mips is not supported`);
  const size = width * height * 2;
  if (r.remaining !== count * size) throw new Error(`bump.zap holds ${r.remaining} bytes, expected ${count * size}`);

  const frames: Uint8Array[] = [];
  for (let f = 0; f < count; f++) {
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const v = r.u16();
      rgba[i * 4] = (((v >> 10) & 31) * 255) / 31;
      rgba[i * 4 + 1] = (((v >> 5) & 31) * 255) / 31;
      rgba[i * 4 + 2] = ((v & 31) * 255) / 31;
      rgba[i * 4 + 3] = 255;
    }
    frames.push(rgba);
  }
  return { width, height, frames };
}

import { Reader } from "./reader";

export type TxFormat = "DXT1" | "DXT3" | "DXT5" | "RGBA8";

export interface TxMip {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface TxFile {
  flags: number;
  width: number;
  height: number;
  format: TxFormat;
  sourceFormat: string;
  mips: TxMip[];
  trailingBytes: number;
  /** Cube and volume textures keep their faces after the mip chain and are not decoded here. */
  layered: boolean;
}

const D3D_A8R8G8B8 = 21;
const D3D_X8R8G8B8 = 22;
const D3D_R5G6B5 = 23;
const D3D_X1R5G5B5 = 24;
const D3D_A1R5G5B5 = 25;
const D3D_A4R4G4B4 = 26;

const FOURCC = new Map([
  [0x31545844, "DXT1"],
  [0x33545844, "DXT3"],
  [0x35545844, "DXT5"],
]);

function bytesPerPixel(format: number): number {
  switch (format) {
    case D3D_A8R8G8B8:
    case D3D_X8R8G8B8:
      return 4;
    case D3D_R5G6B5:
    case D3D_X1R5G5B5:
    case D3D_A1R5G5B5:
    case D3D_A4R4G4B4:
      return 2;
    default:
      throw new Error(`unknown texture format ${format}`);
  }
}

function toRgba(src: Uint8Array, format: number, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n * 4);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    switch (format) {
      case D3D_A8R8G8B8:
      case D3D_X8R8G8B8:
        out[o] = src[o + 2];
        out[o + 1] = src[o + 1];
        out[o + 2] = src[o];
        out[o + 3] = format === D3D_A8R8G8B8 ? src[o + 3] : 255;
        break;
      case D3D_R5G6B5: {
        const p = view.getUint16(i * 2, true);
        out[o] = ((p >> 11) & 31) * 255 / 31;
        out[o + 1] = ((p >> 5) & 63) * 255 / 63;
        out[o + 2] = (p & 31) * 255 / 31;
        out[o + 3] = 255;
        break;
      }
      case D3D_X1R5G5B5:
      case D3D_A1R5G5B5: {
        const p = view.getUint16(i * 2, true);
        out[o] = ((p >> 10) & 31) * 255 / 31;
        out[o + 1] = ((p >> 5) & 31) * 255 / 31;
        out[o + 2] = (p & 31) * 255 / 31;
        out[o + 3] = format === D3D_A1R5G5B5 && !(p >> 15) ? 0 : 255;
        break;
      }
      default: {
        const p = view.getUint16(i * 2, true);
        out[o] = ((p >> 8) & 15) * 17;
        out[o + 1] = ((p >> 4) & 15) * 17;
        out[o + 2] = (p & 15) * 17;
        out[o + 3] = ((p >> 12) & 15) * 17;
      }
    }
  }
  return out;
}

export function parseTx(buffer: ArrayBuffer | Uint8Array): TxFile {
  const r = new Reader(buffer);
  const flags = r.i32();
  const width = r.i32();
  const height = r.i32();
  const mipCount = r.i32();
  const rawFormat = r.u32();
  r.i32(); // size of the top mip

  const fourcc = FOURCC.get(rawFormat);
  const blockSize = fourcc === "DXT1" ? 8 : 16;
  const mips: TxMip[] = [];
  let w = width;
  let h = height;
  for (let i = 0; i < mipCount; i++) {
    const data = fourcc
      ? r.slice(Math.ceil(w / 4) * Math.ceil(h / 4) * blockSize)
      : toRgba(r.slice(w * h * bytesPerPixel(rawFormat)), rawFormat, w, h);
    mips.push({ width: w, height: h, data });
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }

  return {
    flags,
    width,
    height,
    format: (fourcc as TxFormat | undefined) ?? "RGBA8",
    sourceFormat: fourcc ?? `D3D${rawFormat}`,
    mips,
    trailingBytes: r.remaining,
    layered: flags !== 0,
  };
}

import type { TxFormat, TxMip } from "./tx";

/** CPU decoding of DXT blocks to RGBA, for the 2D interface, which draws through its own context. */

function rgb565(c: number): [number, number, number] {
  return [(((c >> 11) & 31) * 255) / 31, (((c >> 5) & 63) * 255) / 63, ((c & 31) * 255) / 31];
}

function colourBlock(src: Uint8Array, at: number, opaque: boolean): number[][] {
  const c0 = src[at] | (src[at + 1] << 8);
  const c1 = src[at + 2] | (src[at + 3] << 8);
  const a = rgb565(c0);
  const b = rgb565(c1);
  const mix = (p: number, q: number, w: number, v: number) =>
    a.map((_, i) => (a[i] * p + b[i] * q) / (p + q + (w ? 0 : 0))).concat(v);
  return c0 > c1 || opaque
    ? [[...a, 255], [...b, 255], mix(2, 1, 0, 255), mix(1, 2, 0, 255)]
    : [[...a, 255], [...b, 255], mix(1, 1, 0, 255), [0, 0, 0, 0]];
}

function dxt5Alpha(src: Uint8Array, at: number): number[] {
  const a0 = src[at];
  const a1 = src[at + 1];
  const table = [a0, a1];
  if (a0 > a1) for (let i = 1; i <= 6; i++) table.push(((7 - i) * a0 + i * a1) / 7);
  else {
    for (let i = 1; i <= 4; i++) table.push(((5 - i) * a0 + i * a1) / 5);
    table.push(0, 255);
  }
  const out: number[] = [];
  for (let group = 0; group < 2; group++) {
    const o = at + 2 + group * 3;
    const bits = src[o] | (src[o + 1] << 8) | (src[o + 2] << 16);
    for (let i = 0; i < 8; i++) out.push(table[(bits >> (i * 3)) & 7]);
  }
  return out;
}

export function decodeDxt(mip: TxMip, format: TxFormat): Uint8Array {
  if (format === "RGBA8") return mip.data;
  const { width, height, data } = mip;
  const out = new Uint8Array(width * height * 4);
  const size = format === "DXT1" ? 8 : 16;
  let at = 0;
  for (let by = 0; by < Math.ceil(height / 4); by++) {
    for (let bx = 0; bx < Math.ceil(width / 4); bx++, at += size) {
      const colourAt = format === "DXT1" ? at : at + 8;
      const colours = colourBlock(data, colourAt, format !== "DXT1");
      const alpha = format === "DXT5" ? dxt5Alpha(data, at) : null;
      for (let y = 0; y < 4; y++) {
        const row = data[colourAt + 4 + y];
        for (let x = 0; x < 4; x++) {
          const px = bx * 4 + x;
          const py = by * 4 + y;
          if (px >= width || py >= height) continue;
          const c = colours[(row >> (x * 2)) & 3];
          const o = (py * width + px) * 4;
          out[o] = c[0];
          out[o + 1] = c[1];
          out[o + 2] = c[2];
          if (format === "DXT1") out[o + 3] = c[3];
          else if (alpha) out[o + 3] = alpha[y * 4 + x];
          else out[o + 3] = ((data[at + y * 2 + (x >> 1)] >> ((x & 1) * 4)) & 15) * 17;
        }
      }
    }
  }
  return out;
}

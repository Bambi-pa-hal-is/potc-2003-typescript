/**
 * A first test towards multiplayer, where every player is the default model with the white shirt in their own
 * colour. Blaze.tga holds the shirt in a few places alongside other white things, teeth and a buckle, so colour
 * alone will not do: only pale, unsaturated texels inside the shirt's parts of the texture change.
 */

export const SHIRT_COLOURS = {
  red: [205, 45, 45],
  blue: [50, 85, 215],
  green: [50, 165, 75],
  purple: [145, 60, 195],
} as const;

export type ShirtColour = keyof typeof SHIRT_COLOURS;

/** The shirt's parts, in a 512x512 Blaze.tga: left, top, right, bottom. */
const SHIRT_AREAS: [number, number, number, number][] = [
  [0, 395, 252, 512], // the sleeves
  [180, 0, 512, 205], // chest, collar and hem
];
/** White things inside those areas that are not shirt. */
const NOT_SHIRT: [number, number, number, number][] = [
  [180, 0, 232, 24], // teeth
  [236, 196, 300, 245], // buckle
];

const inside = (areas: typeof SHIRT_AREAS, x: number, y: number) => areas.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
const ramp = (low: number, high: number, v: number) => {
  const k = Math.max(0, Math.min(1, (v - low) / (high - low)));
  return k * k * (3 - 2 * k);
};

/** A copy of the RGBA texture with the shirt dyed. Multiplying keeps the cloth's folds and shading. */
export function dyeShirt(pixels: Uint8Array, width: number, height: number, colour: readonly [number, number, number]): Uint8Array {
  const out = pixels.slice();
  const scaleX = 512 / width;
  const scaleY = 512 / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(SHIRT_AREAS, x * scaleX, y * scaleY) || inside(NOT_SHIRT, x * scaleX, y * scaleY)) continue;
      const o = (y * width + x) * 4;
      const [r, g, b] = [pixels[o], pixels[o + 1], pixels[o + 2]];
      const high = Math.max(r, g, b);
      const low = Math.min(r, g, b);
      const light = (r + g + b) / (3 * 255);
      const saturation = high ? (high - low) / high : 0;
      const k = ramp(0.45, 0.65, light) * (1 - ramp(0.1, 0.24, saturation));
      if (k <= 0) continue;
      for (let c = 0; c < 3; c++) out[o + c] = pixels[o + c] + (((pixels[o + c] * colour[c]) / 255 - pixels[o + c]) * k);
    }
  }
  return out;
}

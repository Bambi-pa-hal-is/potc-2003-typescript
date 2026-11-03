import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dyeShirt, SHIRT_COLOURS } from "../src/engine/shirt";
import { parseTx } from "../src/formats/tx";

const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function blaze(): { data: Uint8Array; size: number } {
  const b = readFileSync(path.join(GAME, "RESOURCE/Textures/Characters/Blaze.tga.tx"));
  const tx = parseTx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  return { data: tx.mips[0].data, size: tx.mips[0].width };
}

describe("dyeing the player's shirt", () => {
  const { data, size } = blaze();
  const dyed = dyeShirt(data, size, size, SHIRT_COLOURS.red);
  const at = (pixels: Uint8Array, x: number, y: number) => [...pixels.slice((y * size + x) * 4, (y * size + x) * 4 + 3)];

  it("turns the sleeves and chest red", () => {
    for (const [x, y] of [[120, 450], [265, 120]]) {
      const [r, g, b] = at(dyed, x, y);
      expect(r).toBeGreaterThan(g * 2);
      expect(r).toBeGreaterThan(b * 2);
    }
  });

  it("keeps the folds in the cloth", () => {
    const [before] = [[...Array(200).keys()].map((i) => at(data, 40 + i, 450)[0])];
    const after = [...Array(200).keys()].map((i) => at(dyed, 40 + i, 450)[0]);
    const range = (v: number[]) => Math.max(...v) - Math.min(...v);
    expect(range(after)).toBeGreaterThan(range(before) * 0.4);
  });

  it("leaves the teeth, buckle, face, belt and vest alone", () => {
    const same = (x: number, y: number) => expect(at(dyed, x, y)).toEqual(at(data, x, y));
    same(205, 12); // teeth
    same(265, 225); // buckle
    same(385, 400); // face
    same(420, 225); // belt
    same(400, 100); // vest
  });

  it("gives each player a colour that reads apart from the others", () => {
    const tones = Object.values(SHIRT_COLOURS).map((c) => at(dyeShirt(data, size, size, c), 120, 450));
    for (let i = 0; i < tones.length; i++) {
      for (let j = i + 1; j < tones.length; j++) {
        expect(Math.hypot(...tones[i].map((v, k) => v - tones[j][k]))).toBeGreaterThan(60);
      }
    }
  });

  it("does not change the texture it was given", () => {
    const before = data.slice();
    dyeShirt(data, size, size, SHIRT_COLOURS.blue);
    expect(data).toEqual(before);
  });
});

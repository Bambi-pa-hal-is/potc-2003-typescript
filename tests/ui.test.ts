import { cellAt, countOf, gridFor, keepInView, rowText, wheelGrid } from "../src/ui/grid";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coronaGlow, DAY_LIGHTS, flickerLight, makeLight, nearestLights, parseLights } from "../src/engine/lights";
import { decodeDxt } from "../src/formats/dxt";
import { parseFonts, parsePictures, placeRect, textWidth, wrapText } from "../src/ui/renderer";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const ini = (f: string) => readFileSync(path.join(GAME, "RESOURCE/INI", f), "latin1");

describe("the interface's data", () => {
  const pictures = parsePictures(ini("INTERFACES/pictures.ini"));
  const fonts = parseFonts(ini("fonts.ini"));

  it("finds the pictures the store draws", () => {
    const icons = pictures.get("icons")!;
    for (const name of ["left arrow", "right arrow", "money icon", "weight icon", "select border", "left side button", "middle side button", "cannon back"]) {
      expect(icons.pictures.has(name), name).toBe(true);
    }
    expect(pictures.get("goods")!.pictures.has("balls")).toBe(true);
    expect(pictures.get("buy_sell")!.pictures.has("buy")).toBe(true);
    expect(pictures.get("trade_state")?.pictures.has("buy") ?? pictures.get("buy_sell")!.pictures.has("buy")).toBe(true);
  });

  it("points every atlas at a texture that exists", () => {
    const file = path.join(GAME, "RESOURCE/Textures", `${pictures.get("icons")!.texture.replace(/\\/g, "/")}.tx`);
    expect(() => readFileSync(file)).not.toThrow();
  });

  it("keeps glyph case, and has the fonts the screens name", () => {
    for (const name of ["interface_normal", "bold_numbers", "interface_title"]) expect(fonts.has(name), name).toBe(true);
    const normal = fonts.get("interface_normal")!;
    expect(normal.glyphs.get("a")).toEqual([1, 27, 10, 24]); // written char_a_
    expect(normal.glyphs.get("A")).toEqual([1, 0, 13, 24]);
    expect(normal.glyphs.has("=")).toBe(true); // written char_equ
    expect(normal.shadow).toEqual([2, 2]);
    expect(normal.glyphs.size).toBeGreaterThan(60);
  });

  it("measures and wraps text by its glyphs", () => {
    const f = fonts.get("interface_normal")!;
    expect(textWidth(f, "AB", 2)).toBeCloseTo(textWidth(f, "AB") * 2);
    const lines = wrapText(f, "one two three four five six seven", textWidth(f, "one two three"));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe("one two three four five six seven");
    expect(wrapText(f, "a\nb", 1000)).toEqual(["a", "b"]);
  });
});

describe("the interface's layout", () => {
  it("offsets the 640x480 area inside PC_SCREEN", () => {
    expect(placeRect([0, 0, 640, 480])).toEqual([40, 30, 680, 510]);
  });

  it("lets absolute edges reach the screen edge", () => {
    expect(placeRect([0, 0, 640, 480], 15)).toEqual([0, 0, 720, 540]);
    expect(placeRect([0, 3, 640, 176], 5)).toEqual([0, 33, 720, 206]);
  });
});

describe("DXT decoding", () => {
  it("reads DXT1 colours, with the transparent mode", () => {
    // White then black, in the block mode where colour 3 is see-through. Top row: 0,1,2,3.
    const data = new Uint8Array([0, 0, 255, 255, 0b11100100, 0, 0, 0]);
    const out = decodeDxt({ width: 4, height: 4, data }, "DXT1");
    expect([...out.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...out.slice(4, 8)]).toEqual([255, 255, 255, 255]);
    expect(out[15]).toBe(0);
  });

  it("reads DXT5 alpha", () => {
    const data = new Uint8Array(16);
    data[0] = 200; // alpha0, with every index 0
    const out = decodeDxt({ width: 4, height: 4, data }, "DXT5");
    expect(out[3]).toBe(200);
  });

  it("reads DXT3 alpha", () => {
    const data = new Uint8Array(16);
    data[0] = 0xf0; // first pixel 0, second 15
    const out = decodeDxt({ width: 4, height: 4, data }, "DXT3");
    expect(out[3]).toBe(0);
    expect(out[7]).toBe(255);
  });
});

describe("location lights", () => {
  const types = parseLights(ini("lights.ini"));

  it("reads lights.ini, with every group the scripts name", () => {
    for (const type of Object.values(DAY_LIGHTS)) expect(types.has(type), type).toBe(true);
    expect(types.get("lamp")).toMatchObject({ color: [3, 1.5, 1], range: 14, corona: "corona.tga", coronaRange: 20, coronaSize: 1 });
  });

  it("keeps the eight closest lights that reach", () => {
    const candle = types.get("candle")!;
    const row = Array.from({ length: 12 }, (_, i) => makeLight(candle, i * 0.1, 0, 0));
    const near = nearestLights(row, 0, 0, 0);
    expect(near).toHaveLength(8);
    expect(near[0].x).toBe(0);
    expect(nearestLights([makeLight(candle, 100, 0, 0)], 0, 0, 0)).toHaveLength(0);
  });

  it("flickers around the base colour and never below black", () => {
    const candle = types.get("candle")!;
    const l = makeLight(candle, 0, 0, 0);
    for (let i = 0; i < 400; i++) {
      flickerLight(l, 0.02, () => (i % 3) / 2);
      expect(l.r).toBeGreaterThanOrEqual(0);
    }
    expect(l.r).not.toBe(candle.color[0]);
  });

  it("leaves steady lights alone", () => {
    const steady = types.get("outside_day")!;
    const l = makeLight(steady, 0, 0, 0);
    flickerLight(l, 1);
    expect(l.r).toBe(steady.color[0]);
  });

  it("fades a corona out close up and far away", () => {
    const lamp = types.get("lamp")!;
    const l = makeLight(lamp, 0, 0, 0);
    expect(coronaGlow(l, 0).alpha).toBeCloseTo(0.2);
    expect(coronaGlow(l, 7).alpha).toBeCloseTo(1);
    expect(coronaGlow(l, 19).alpha).toBeLessThan(0.05);
    expect(coronaGlow(l, 25).alpha).toBe(0);
  });
});

describe("the item grid's layout", () => {
  const spec = gridFor("store.ini", "SCROLLITEMS")!;

  it("covers only the screens the patch converts", () => {
    expect(gridFor("STORE.INI", "scrollitems")).not.toBeNull();
    expect(gridFor("itemstrade.ini", "ITEMSLIST")?.layer).toBe(1);
    expect(gridFor("shipyard.ini", "SCROLLITEMS")?.act).toEqual({ command: "activate" });
    expect(gridFor("cannons.ini", "SCROLLCANNONS")?.act).toEqual({ event: "installSelect" });
    expect(gridFor("transfer_goods.ini", "SCROLLITEMS")).toBeNull();
    expect(gridFor("save_load.ini", "SCROLLIMAGE")).toBeNull();
  });

  it("keeps the selection on the page a row at a time", () => {
    expect(keepInView(spec, 0, 5, 35)).toBe(0);
    expect(keepInView(spec, 0, 20, 35)).toBe(10);
    expect(keepInView(spec, 10, 3, 35)).toBe(0);
    expect(keepInView(spec, 0, 34, 35)).toBe(20); // the last page is whole rows
    expect(keepInView(spec, 30, 2, 5)).toBe(0);
  });

  it("turns a point into a list entry", () => {
    expect(cellAt(spec, 0, 35, 10, 39)).toBe(0);
    expect(cellAt(spec, 0, 35, 10 + 62 * 9 + 1, 39 + 62)).toBe(19);
    expect(cellAt(spec, 10, 35, 10, 39)).toBe(10);
    expect(cellAt(spec, 0, 3, 10 + 62 * 5, 40)).toBe(-1); // past the end of a short list
    expect(cellAt(spec, 0, 35, 5, 40)).toBe(-1);
    expect(cellAt(spec, 0, 35, 10 + 62 * 10, 40)).toBe(-1);
  });

  it("drags the selection along with the wheel and stops at the ends", () => {
    expect(wheelGrid(spec, 0, 0, 35, 1)).toEqual({ first: 10, current: 10 });
    expect(wheelGrid(spec, 10, 25, 35, -1)).toEqual({ first: 0, current: 19 });
    expect(wheelGrid(spec, 20, 34, 35, 5)).toEqual({ first: 20, current: 34 });
    expect(wheelGrid(spec, 0, 1, 5, 1)).toEqual({ first: 0, current: 1 });
  });

  it("says which row is on show, only when there are more", () => {
    expect(rowText(spec, 0, 20)).toBe("");
    expect(rowText(spec, 10, 35)).toBe("row 2 of 3");
    expect(countOf("#12")).toBe("12");
    expect(countOf("Balls")).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { isSet, POINTS, ROWS, SailCloth, sailKind, sailLevel, turnLimits, turnYard } from "../src/engine/sails";

type V3 = [number, number, number];
const half = () => 0.5;
const wind = { x: 0, y: 0, z: 1, speed: 12 };
// Head 1 and 2, foot 3 under 2 and 4 under 1.
const square: V3[] = [[-5, 10, 0], [5, 10, 0], [6, 0, 0], [-6, 0, 0]];
const jib: V3[] = [[0, 0, 10], [0, 12, 0], [0, 0, 0]];

function shape(cloth: SailCloth, w = wind) {
  const p = new Float32Array(cloth.count * 3);
  cloth.shape(p, w);
  return p;
}
const near = (p: Float32Array, i: number, c: V3) => c.forEach((v, k) => expect(p[i * 3 + k]).toBeCloseTo(v, 3));

describe("SAILONE", () => {
  it("keeps the corners where the yards hold them, whatever the wind", () => {
    const cloth = new SailCloth("square", square, true, half);
    cloth.out = 1;
    for (let t = 0; t < 10; t++) {
      cloth.step(0.13, true, 1);
      const p = shape(cloth);
      near(p, 0, square[0]);
      near(p, (ROWS - 1) * POINTS, square[1]);
      near(p, POINTS - 1, square[3]);
      near(p, ROWS * POINTS - 1, square[2]);
    }
  });

  it("fills forward and shakes the foot once a second", () => {
    const cloth = new SailCloth("square", square, true, half);
    cloth.out = 1;
    const foot = 6 * POINTS + POINTS - 1;
    const z: number[] = [];
    for (let t = 0; t < 20; t++) {
      cloth.step(0.05, true, 1);
      const p = shape(cloth);
      expect(p[(6 * POINTS + 8) * 3 + 2]).toBeGreaterThan(1);
      z.push(p[foot * 3 + 2]);
    }
    expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(0.3);
    cloth.step(0.05, true, 1);
    expect(shape(cloth)[foot * 3 + 2]).toBeCloseTo(z[0], 2);
  });

  it("fills a jib to the side the wind blows, and holds its corners", () => {
    const cloth = new SailCloth("triangle", jib, false, half);
    cloth.out = 1;
    const middle = (12 * 13) / 2 + 6;
    const one = shape(cloth, { x: 1, y: 0, z: 0, speed: 12 });
    const other = shape(cloth, { x: -1, y: 0, z: 0, speed: 12 });
    expect(one[middle * 3]).toBeGreaterThan(0);
    expect(other[middle * 3]).toBeLessThan(0);
    near(one, 0, jib[0]);
    near(one, (16 * 17) / 2, jib[1]);
    near(one, cloth.count - 1, jib[2]);
  });

  it("rolls up into a bundle on the yard", () => {
    const cloth = new SailCloth("square", square, true, half);
    cloth.out = 1;
    for (let t = 0; t < 40; t++) cloth.step(0.1, false, 1);
    expect(cloth.out).toBe(0);
    const p = shape(cloth);
    for (let i = 0; i < cloth.count; i++) expect(p[i * 3 + 1]).toBeGreaterThan(8);
  });

  it("takes in the upper sails behind the first mast at half sail", () => {
    expect(sailLevel("rey_a2", "mast2")).toBe(2);
    expect(sailLevel("rey_a1", "mast1")).toBe(1);
    expect(sailLevel("rey_b2", "mast2")).toBe(1);
    expect([isSet(1, 0), isSet(1, 0.5), isSet(2, 0.5), isSet(2, 1)]).toEqual([false, true, false, true]);
    expect([sailKind("sailt1"), sailKind("saild_2"), sailKind("sailf1"), sailKind("sail")]).toEqual(["triangle", "square", "gaff", null]);
  });
});

describe("the yards", () => {
  const free = { plus: 0.6, minus: 0.6 };

  it("turn towards square with the wind at two radians a second, 0.6 at most", () => {
    expect(turnYard(0, 1, free, 0.05)).toBeCloseTo(-0.1);
    expect(turnYard(0, -1, free, 0.05)).toBeCloseTo(0.1);
    let angle = 0;
    for (let t = 0; t < 1; t += 0.05) angle = turnYard(angle, 1, free, 0.05);
    expect(angle).toBeCloseTo(-0.6);
    expect(turnYard(angle, 1, free, 0.05)).toBe(angle);
    expect(turnYard(0, 0.5, { plus: 0.6, minus: 0.2 }, 1)).toBeCloseTo(-0.1);
  });

  it("stop short of their own sheet", () => {
    // The sheet runs aft and out from the mast to 8, -8; the yard's end is at 5 out.
    const { plus, minus } = turnLimits([5, 0, 0], [8, -8, -8], 1.5);
    // Turned towards the sheet, the end is 5 sin(45 degrees - angle) from its line.
    expect(minus).toBeLessThan(Math.PI / 4 - Math.asin(1.5 / 5) + 0.0001);
    expect(minus).toBeGreaterThan(Math.PI / 4 - Math.asin(1.5 / 5) - 0.011);
    expect(plus).toBe(0.6);
  });

  it("leave a sail's foot between the head above it and the far end of its sheet", () => {
    const corners = square.map((c) => [...c] as V3);
    const cloth = new SailCloth("square", corners, true, half);
    const sheet = cloth.sheet([-6, 0, 0], [-6, -10, 0])!;
    expect(sheet.corner).toBe(3);
    const at = cloth.trim(sheet, [-6, -10, 4]);
    const k = Math.hypot(1, 10) / (Math.hypot(1, 10) + 10);
    expect(at[0]).toBeCloseTo(-5 - k);
    expect(at[1]).toBe(0);
    expect(at[2]).toBeCloseTo(4 * k);
    cloth.out = 1;
    near(shape(cloth), POINTS - 1, corners[3]);
    expect(cloth.sheet([-5, 10, 0], [0, 0, 0])).toBeNull();
  });
});

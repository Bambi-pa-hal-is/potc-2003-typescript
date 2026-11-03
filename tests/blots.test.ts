import { describe, expect, it } from "vitest";
import { BLOT_HALF, blotUv, clipToBox, makeBlot, rayToHull } from "../src/engine/blots";

// A flat hull side 10 long and 4 high, facing -x: two triangles in the plane x = 1.
const side = new Float32Array([1, 0, -5, 1, 4, -5, 1, 0, 5, 1, 4, -5, 1, 4, 5, 1, 0, 5]);

describe("Blot.dll", () => {
  it("clips a triangle to the box round the hit", () => {
    const poly = clipToBox(
      [
        [0, -10, -10],
        [0, 10, -10],
        [0, 0, 10],
      ],
      [0, 0, 0],
      BLOT_HALF,
    );
    expect(poly.length).toBeGreaterThanOrEqual(3);
    for (const p of poly) for (const c of p) expect(Math.abs(c)).toBeLessThanOrEqual(BLOT_HALF + 1e-6);
  });

  it("lays 1.2 m of one picture across the hit, a quarter of blot.tga", () => {
    expect(blotUv(0, 0, 0)).toEqual([0.25, 0.25]);
    expect(blotUv(-0.6, -0.6, 0)).toEqual([0, 0]);
    expect(blotUv(0.6, 0.6, 0)[0]).toBeCloseTo(0.5);
    expect(blotUv(5, 0, 0)[0]).toBeCloseTo(0.5); // clamped
    expect(blotUv(-0.6, -0.6, 3)).toEqual([0.5, 0.5]); // the fourth picture
    expect(blotUv(-0.6, 0, 4)[0]).toBeCloseTo(0.5); // mirrored
  });

  it("cuts the hull's own triangles inside the box and no more", () => {
    const blot = makeBlot(side, [1, 2, 0], [1, 0, 0], 0);
    expect(blot.pos.length).toBeGreaterThan(0);
    for (let i = 0; i < blot.pos.length; i += 3) {
      expect(blot.pos[i]).toBeCloseTo(1);
      expect(Math.abs(blot.pos[i + 1] - 2)).toBeLessThanOrEqual(BLOT_HALF + 1e-6);
      expect(Math.abs(blot.pos[i + 2])).toBeLessThanOrEqual(BLOT_HALF + 1e-6);
    }
    // The covered area is the box's face: 1.2 by 1.2.
    let area = 0;
    for (let i = 0; i < blot.pos.length; i += 9) {
      const ay = blot.pos[i + 4] - blot.pos[i + 1];
      const az = blot.pos[i + 5] - blot.pos[i + 2];
      const by = blot.pos[i + 7] - blot.pos[i + 1];
      const bz = blot.pos[i + 8] - blot.pos[i + 2];
      area += Math.abs(ay * bz - az * by) / 2;
    }
    expect(area).toBeCloseTo(1.44, 3);
  });

  it("finds where the ball's line meets the hull", () => {
    const hit = rayToHull(side, [-5, 2, 1], [1, 0, 0], 20);
    expect(hit).not.toBeNull();
    expect(hit![0]).toBeCloseTo(1);
    expect(rayToHull(side, [-5, 9, 1], [1, 0, 0], 20)).toBeNull();
  });
});

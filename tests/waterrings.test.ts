import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { MAX_RINGS, RING_TIME, WaterRings, ringAlpha, ringSize } from "../src/engine/waterrings";

const make = () => new WaterRings(new THREE.Texture(), new THREE.Color(1, 1, 1), { value: null }, { value: new THREE.Vector2(1, 1) }, () => 0.5);

describe("WaterRings", () => {
  it("matches the native growth and fade envelope", () => {
    expect(ringSize(0)).toBeCloseTo(0.4);
    expect(ringSize(RING_TIME)).toBeCloseTo(1.9);
    expect(ringAlpha(0)).toBe(0);
    expect(ringAlpha(0.1)).toBe(25 / 255);
    expect(ringAlpha(0.2)).toBe(50 / 255);
    expect(ringAlpha(0.5)).toBe(37 / 255);
    expect(ringAlpha(RING_TIME)).toBe(0);
  });

  it("holds 25 at most and lets them go when their time is up", () => {
    const w = make();
    for (let i = 0; i < 30; i++) w.add(i, 0, 0, "walk");
    expect(w.rings.length).toBe(MAX_RINGS);
    w.update(RING_TIME + 0.1, () => 0);
    expect(w.rings.length).toBe(0);
    expect(w.add(0, 0, 0, "swim")).toBe(true);
  });

  it("lays each ring on the water, a grid round the step", () => {
    const w = make();
    w.add(10, 20, 0, "walk");
    w.update(0, () => 2);
    const p = w.mesh.geometry.getAttribute("position");
    const ys = new Set<number>();
    let sx = 0;
    let sz = 0;
    for (let v = 0; v < 9; v++) {
      ys.add(Math.round(p.getY(v) * 1000) / 1000);
      sx += p.getX(v);
      sz += p.getZ(v);
    }
    expect([...ys]).toEqual([2.01]);
    expect(sx / 9).toBeCloseTo(10);
    expect(sz / 9).toBeCloseTo(20);
    expect(Math.hypot(p.getX(0) - 10, p.getZ(0) - 20)).toBeCloseTo(0.4 * Math.SQRT2);
  });
});

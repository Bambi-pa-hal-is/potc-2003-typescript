import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FLAG_PICTURE, flagShape, ShipFlags } from "../src/engine/flags";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe("flags, as rigging.dll's FLAG flies them", () => {
  it("start at the mast edge and run in 0.5 m segments, at least four", () => {
    const shape = flagShape({ f1: v(0, 2, 0), f4: v(0, 0, 0), f2: v(0, 2, -3), f3: v(0, 0, -3) });
    expect(shape.triangle).toBe(false);
    expect(shape.start.y).toBeCloseTo(1);
    expect(shape.half.y).toBeCloseTo(1);
    expect(shape.segments).toBe(6);
    expect(flagShape({ f1: v(0, 1, 0), f2: v(0, 0, 0), f3: v(0, 0.5, -1) }).segments).toBe(4);
  });

  it("make a pennant of three locators, ending in a point", () => {
    const shape = flagShape({ f1: v(0, 1, 0), f2: v(0, 0, 0), f3: v(0, 0.5, -3) });
    expect(shape.triangle).toBe(true);
    expect(shape.endHalf).toBe(0);
  });

  it("stream downwind and sag as they go", () => {
    const flags = new ShipFlags([{ f1: v(0, 2, 0), f4: v(0, 0, 0), f2: v(0, 2, -3), f3: v(0, 0, -3) }], new THREE.Texture(), 0, () => 0);
    flags.update(0.016, new THREE.Matrix4(), Math.PI / 2);
    const p = flags.mesh.geometry.getAttribute("position");
    const n = p.count;
    expect(p.getX(n - 1)).toBeGreaterThan(p.getX(0) + 2.5);
    expect(p.getY(n - 1)).toBeLessThan(p.getY(1));
  });

  it("show each nation's picture of flagall.tga", () => {
    expect(FLAG_PICTURE).toEqual([1, 2, 4, 5, 0, 3]);
  });
});

import { addRiggingLabel, emptyRigging, ropeGeometry, vantGeometry } from "../src/engine/rigging";

describe("rigging, as rigging.dll's ROPE and VANT build it", () => {
  it("pairs each ropeb with its ropee, and leaves a rope without both ends out", () => {
    const pts = emptyRigging();
    addRiggingLabel(pts, "ropeb3", v(0, 0, 0));
    addRiggingLabel(pts, "ropee3", v(0, 10, 0));
    addRiggingLabel(pts, "ropeb4", v(1, 0, 0));
    const g = ropeGeometry(pts)!;
    expect(g.index!.count / 3).toBe(8); // one four-sided strand
  });

  it("builds a shroud from both hull corners and the mast point", () => {
    const pts = emptyRigging();
    addRiggingLabel(pts, "vant2l", v(-2, 0, 0));
    addRiggingLabel(pts, "vant2r", v(2, 0, 0));
    addRiggingLabel(pts, "vant2u", v(0, 10, 0));
    const g = vantGeometry(pts)!;
    // the triangle, the ratlines, the beam, and five ropes of eight triangles each
    expect(g.index!.count / 3).toBe(1 + 2 + 2 + 5 * 8);
    expect(vantGeometry(emptyRigging())).toBeNull();
  });
});

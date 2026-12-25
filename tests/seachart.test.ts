import { describe, expect, it } from "vitest";
import { pursuitStart, startBerth } from "../src/engine/seachart";

const deep = () => -50;
const ship = { length: 30, width: 8 };

describe("where a pursuing group starts", () => {
  it("is a hundred metres from where the other group logged in", () => {
    for (const turn of [0, 0.3, 0.9]) {
      const p = pursuitStart({ x: 500, z: -200 }, () => turn);
      expect(Math.hypot(p.x - 500, p.z + 200)).toBeCloseTo(100);
    }
  });

  it("is where it was meant to be when the water is free", () => {
    expect(startBerth({ x: 5, z: 6 }, ship, [{ x: 200, z: 0, length: 30 }], deep)).toEqual({ x: 5, z: 6 });
  });

  it("goes round in rings of the ship's own length until clear of the others", () => {
    // Half of both lengths and the margin: 45. The second ring, at 60, is the first that is clear.
    const p = startBerth({ x: 0, z: 0 }, ship, [{ x: 0, z: 0, length: 30 }], deep);
    expect(p.x).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(60);
  });

  it("keeps the whole ship over fourteen metres of water", () => {
    const land = (x: number) => (x < 100 ? 3 : -20);
    const p = startBerth({ x: 0, z: 0 }, ship, [], land);
    expect(p.x).toBeGreaterThanOrEqual(100 + (ship.width + 30) / 2);
  });
});

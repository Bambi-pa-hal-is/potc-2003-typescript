import { describe, expect, it } from "vitest";
import { STORM_CLOUDS, WdmCloud, stormClouds, stormHeight } from "../src/engine/wdmcloud";

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe("WdmCloud", () => {
  it("builds four to seven puffs inside the cloud's box", () => {
    for (let seed = 1; seed < 30; seed++) {
      const c = new WdmCloud(0, 0, 0, seeded(seed));
      expect(c.puffs.length).toBeGreaterThanOrEqual(4);
      expect(c.puffs.length).toBeLessThanOrEqual(7);
      for (const p of c.puffs) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(20);
        expect(Math.abs(p.y)).toBeLessThanOrEqual(5);
        expect(Math.abs(p.z)).toBeLessThanOrEqual(20);
        expect(p.size).toBeGreaterThanOrEqual(32);
        expect(p.size).toBeLessThanOrEqual(48);
        expect(p.frame).toBeGreaterThanOrEqual(0);
        expect(p.frame).toBeLessThan(4);
      }
    }
  });

  it("turns its puffs and keeps them together over minutes", () => {
    const c = new WdmCloud(0, 0, 0, seeded(7));
    const before = c.puffs.map((p) => p.angle);
    for (let i = 0; i < 60 * 300; i++) c.update(1 / 60);
    c.puffs.forEach((p, i) => {
      if (p.spin !== 0) expect(p.angle).not.toBe(before[i]);
      expect(Math.abs(p.angle)).toBeLessThanOrEqual(Math.PI * 2);
      expect(Math.hypot(p.x, p.y, p.z)).toBeLessThan(60);
    });
  });
});

describe("WdmStorm's clouds", () => {
  it("puts three clouds on different cells of the grid, 60 to 80 up", () => {
    const random = seeded(3);
    const clouds = stormClouds(random);
    expect(clouds).toHaveLength(STORM_CLOUDS);
    const cells = new Set(clouds.map((c) => `${c.ox},${c.oz}`));
    expect(cells.size).toBe(STORM_CLOUDS);
    for (const c of clouds) {
      expect(Math.abs(c.ox)).toBeLessThanOrEqual(80);
      expect(Math.abs(c.oz)).toBeLessThanOrEqual(80);
      expect(Math.abs(c.oy)).toBeLessThanOrEqual(5);
    }
    const h = stormHeight(random);
    expect(h).toBeGreaterThanOrEqual(60);
    expect(h).toBeLessThanOrEqual(80);
  });
});

import { describe, expect, it } from "vitest";
import { AmbientCloudField, STORM_CLOUD_HEIGHT, WdmCloud, WdmStormCloud, stormCloudColor, stormClouds, stormOpacity } from "../src/engine/wdmcloud";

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

  it("clamps and quantizes each puff's diffuse alpha by squared radius", () => {
    const cloud = new WdmCloud(0, 0, 0, seeded(7));
    for (const [i, x] of [0, 10, 20].entries()) Object.assign(cloud.puffs[i], { x, y: 0, z: 0 });
    cloud.update(0, 0.5);
    expect(cloud.puffs.slice(0, 3).map((p) => p.opacity * 255)).toEqual([10, 45, 63]);
  });
});

describe("WdmStorm's clouds", () => {
  it("puts three to six clouds on distinct cells and rotates them 30 units above the sea", () => {
    const random = seeded(3);
    const clouds = stormClouds(random);
    expect(clouds.length).toBeGreaterThanOrEqual(3);
    expect(clouds.length).toBeLessThanOrEqual(6);
    const cells = new Set(clouds.map((c) => `${c.ox},${c.oz}`));
    expect(cells.size).toBe(clouds.length);
    for (const c of clouds) {
      expect(Math.abs(c.ox)).toBeLessThanOrEqual(30);
      expect(Math.abs(c.oz)).toBeLessThanOrEqual(30);
      expect(Math.abs(c.oy)).toBeLessThanOrEqual(2.5);
      const [x, z] = [c.ox, c.oz];
      c.update(1);
      expect(c.ox).not.toBe(x);
      expect(Math.hypot(c.ox, c.oz)).toBeCloseTo(Math.hypot(x, z));
    }
    expect(STORM_CLOUD_HEIGHT).toBe(30);
  });

  it("uses the storm's native diffuse range and camera and distance fade", () => {
    expect(stormCloudColor(() => 0)).toBe(0x48484c);
    expect(stormCloudColor(() => 0.999)).toBe(0x4f4f54);
    expect(stormOpacity(40, 90, 1)).toBe(0);
    expect(stormOpacity(140, 90, 1)).toBe(1);
    expect(stormOpacity(90, 135, 0.5)).toBeCloseTo(0.125);
    expect(stormOpacity(200, 180, 1)).toBe(0);
  });

  it("flashes one puff and restores its native dark tint", () => {
    const cloud = new WdmStormCloud(0, 0, 0, 0, () => 0);
    const before = cloud.puffs.map((puff) => puff.color);
    for (let i = 0; i < 20; i++) cloud.update(0.049);
    cloud.update(0.04);
    expect(cloud.puffs.map((puff) => puff.color)).toEqual([0xa0cfff, ...before.slice(1)]);
    for (let i = 0; i < 7; i++) cloud.update(0.05);
    expect(cloud.puffs.map((puff) => puff.color)).toEqual(before);
  });
});

it("drifts eight ordinary cloud groups and fades them when viewed from below", () => {
  const field = new AmbientCloudField(seeded(3));
  expect(field.groups).toHaveLength(8);
  expect(new Set(field.groups.map(({ x, z }) => `${x},${z}`)).size).toBe(8);
  expect(field.groups.every((group) => group.clouds.length === 3 && group.y >= 60 && group.y <= 80)).toBe(true);
  const group = field.groups[0];
  group.x = 1001;
  group.vx = 2;
  field.update(1, 0);
  expect(group.vx).toBeLessThan(0);
  expect(group.clouds.every((cloud) => cloud.puffs.every((puff) => puff.opacity === 0))).toBe(true);
  field.update(1, 200);
  expect(group.clouds.every((cloud) => cloud.puffs.every((puff) => puff.opacity > 0))).toBe(true);
});

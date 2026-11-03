import { describe, expect, it } from "vitest";
import { GULL_SETTINGS, Seagulls } from "../src/engine/seagulls";

describe("seagulls, as TSeagulls flies them with animals.ini", () => {
  it("come fifteen to a flock, 40 to 60 up, within the ini's distance", () => {
    const flock = new Seagulls();
    flock.add(100, 0, -50);
    expect(flock.gulls.length).toBe(GULL_SETTINGS.addCount);
    for (const g of flock.gulls) {
      expect(g.height).toBeGreaterThanOrEqual(40);
      expect(g.height).toBeLessThanOrEqual(60);
      expect(Math.abs(g.cx - 100)).toBeLessThanOrEqual(GULL_SETTINGS.distance);
    }
  });

  it("circle at the engine's speed and keep to a circle between changes", () => {
    const flock = new Seagulls(GULL_SETTINGS, () => 0.5);
    flock.add(0, 0, 0);
    const g = flock.gulls[0];
    g.circleTime = 1e9;
    const a = g.a;
    flock.update(1, 0, 0);
    expect(Math.abs(g.a - a)).toBeCloseTo(Math.abs(g.va) / 1e3, 6);
    const p = flock.pose(g);
    expect(Math.hypot(p.x - g.cx, p.z - g.cz)).toBeCloseTo(g.radius);
  });

  it("change circles without jumping: the new one passes where the gull is", () => {
    let n = 0;
    const flock = new Seagulls(GULL_SETTINGS, () => [0.3, 0.7, 0.2, 0.9, 0.4][n++ % 5]);
    flock.add(0, 0, 0);
    const g = flock.gulls[0];
    g.circlePassed = g.circleTime;
    const before = flock.pose(g);
    flock.update(0.001, 0, 0);
    const after = flock.pose(g);
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.5);
  });
});

import { ButterflyFlight } from "../src/engine/butterflies";

describe("butterflies, as TButterfly flies them", () => {
  it("keep near the eye, and turn back from a wall", () => {
    const flight = new ButterflyFlight(0, 0, 0, 30, 10, () => 0.3);
    for (let t = 0; t < 60; t += 0.05) flight.update(0.05, { x: 0, y: 1, z: 0 }, () => 0, () => false);
    for (const b of flight.flock) expect(Math.abs(b.x) + Math.abs(b.z)).toBeLessThanOrEqual(17.5);
    const b = flight.flock[0];
    b.active = true;
    b.activeTime = 0;
    b.fullActiveTime = 10;
    const vx = b.vx;
    flight.update(0.01, { x: 0, y: 1, z: 0 }, () => 0, () => true);
    expect(Math.sign(b.vx)).not.toBe(Math.sign(vx) || 1);
  });

  it("settle on the ground when their flight is done", () => {
    const flight = new ButterflyFlight(0, 0, 0, 1, 0, () => 0.3);
    const b = flight.flock[0];
    b.active = true;
    b.y = 0.01;
    b.activeTime = 99;
    b.fullActiveTime = 1;
    flight.update(0.05, { x: 0, y: 1, z: 0 }, () => 0, () => false);
    expect(b.active).toBe(false);
    expect(b.y).toBe(0);
  });
});

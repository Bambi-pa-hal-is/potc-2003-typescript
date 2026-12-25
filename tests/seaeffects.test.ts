import { describe, expect, it } from "vitest";
import { ParticleSystem, PRESETS } from "../src/engine/particles";
import { dropCargo, goodDepth, type FloatingKind } from "../src/engine/seagoods";

const run = (system: ParticleSystem, ms: number, step = 20) => {
  for (let t = 0; t < ms; t += step) system.step(step);
};

describe("particle systems", () => {
  it("a cannon's smoke waits a tenth of a second, lets out four puffs and is gone after four", () => {
    const s = new ParticleSystem(PRESETS.cancloud, 0, 5, 0, { x: 1, y: 0, z: 0 });
    run(s, 100);
    expect(s.particles.length).toBe(0);
    run(s, 200);
    expect(s.particles.length).toBe(4);
    run(s, 4200);
    expect(s.done).toBe(true);
  });

  it("goes the way the barrel points, swells to three metres and stays near the gun", () => {
    const s = new ParticleSystem(PRESETS.cancloud, 0, 5, 0, { x: 1, y: 0, z: 0 });
    run(s, 1500);
    for (const p of s.particles) {
      expect(p.x).toBeGreaterThan(0.3);
      expect(p.x).toBeLessThan(6);
      expect(Math.abs(p.z)).toBeLessThan(1);
      expect(p.y).toBeGreaterThan(4.5); // weightless or rising
      expect(p.size).toBe(3);
      expect(p.alpha).toBeGreaterThan(0.6);
    }
  });

  it("a hit is one flash that swells and fades over two seconds", () => {
    const s = new ParticleSystem(PRESETS.blast, 0, 0, 0);
    run(s, 260);
    expect(s.particles.length).toBe(1);
    expect(s.particles[0].size).toBeCloseTo(8, 0);
    run(s, 2000);
    expect(s.done).toBe(true);
  });

  it("a bomb's trail follows it and stops when told", () => {
    const s = new ParticleSystem(PRESETS.bomb_smoke, 0, 0, 0);
    for (let i = 0; i < 50; i++) {
      s.x = i;
      s.step(20);
    }
    expect(s.done).toBe(false);
    expect(Math.min(...s.particles.map((p) => p.x))).toBeGreaterThan(35);
    s.stop();
    run(s, 260);
    expect(s.done).toBe(true);
  });
});

describe("fires on land", () => {
  it("a torch keeps burning a hand's breadth high, from both its pictures", () => {
    const s = new ParticleSystem(PRESETS.torch, 0, 2, 0);
    run(s, 5000);
    expect(s.done).toBe(false);
    expect(s.particles.length).toBe(25); // one every other 20 ms frame, as it waits for 25 ms to pass
    expect(new Set(s.particles.map((p) => p.frame))).toEqual(new Set([0, 1]));
    for (const p of s.particles) {
      expect(p.size).toBeLessThan(0.25);
      expect(Math.abs(p.y - 2)).toBeLessThan(0.5);
    }
  });

  it("a candle's flame stays on its wick", () => {
    const s = new ParticleSystem(PRESETS.candle, 1, 2, 3);
    run(s, 3000);
    expect(s.particles.length).toBeGreaterThan(3);
    for (const p of s.particles) expect([p.x, p.y, p.z]).toEqual([1, 2, 3]);
  });

  it("a chimney's smoke rises and thins", () => {
    const s = new ParticleSystem(PRESETS.smoke, 0, 0, 0);
    run(s, 20000);
    const old = s.particles.reduce((a, b) => (a.age > b.age ? a : b));
    expect(old.y).toBeGreaterThan(5);
    expect(old.alpha).toBeLessThan(0.05);
  });
});

describe("cargo afloat", () => {
  const rum: FloatingKind = { model: "barrel", minutes: 10, units: 20 };
  const kind = (good: string) => (good === "Rum" ? rum : null);
  const at = { x: 100, z: 50, yaw: 0 };

  it("brings up a quarter to three quarters of what floats, near where she sank", () => {
    for (const roll of [0, 0.3, 0.89]) {
      const [piece, ...more] = dropCargo([["Rum", 400], ["Balls", 400]], kind, at, () => roll);
      expect(more).toEqual([]);
      expect(piece.packs).toBeGreaterThanOrEqual(5);
      expect(piece.packs).toBeLessThanOrEqual(15);
      expect(Math.abs(piece.x - 100)).toBeLessThanOrEqual(10);
      expect(Math.abs(piece.z - 50)).toBeLessThanOrEqual(20);
      expect(piece.time).toBeGreaterThanOrEqual(450);
      expect(piece.time).toBeLessThanOrEqual(750);
    }
  });

  it("leaves nothing of a pack or less, nor one time in ten or so", () => {
    expect(dropCargo([["Rum", 39]], kind, at, () => 0)).toEqual([]);
    expect(dropCargo([["Rum", 400]], kind, at, () => 0.95)).toEqual([]);
  });

  it("goes under over twenty seconds when its time is up", () => {
    expect(goodDepth(5)).toBe(0);
    expect(goodDepth(-10)).toBeCloseTo(0.5);
    expect(goodDepth(-21)).toBeNull();
  });
});

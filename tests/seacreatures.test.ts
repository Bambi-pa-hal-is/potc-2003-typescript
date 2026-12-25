import { describe, expect, it } from "vitest";
import { Fish, Periscope, periscopeDay, Shark, updateSharks, wakeCorners } from "../src/engine/seacreatures";

function dice(seed: number): () => number {
  let x = seed;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
}
const flat = () => 0;
const here = { x: 0, z: 0 };
const pack = (n: number, seed = 7) => {
  const random = dice(seed);
  return Array.from({ length: n }, () => new Shark(0, 0, random));
};

describe("sharks", () => {
  it("swim about the viewer between the surface and twenty metres down, never faster than eight", () => {
    const sharks = pack(4);
    let near = 0;
    let steps = 0;
    for (let i = 0; i < 12000; i++) {
      const before = sharks.map((s) => ({ ...s.body }));
      updateSharks(sharks, 0.05, here, [], flat, null);
      sharks.forEach((s, j) => {
        const step = Math.hypot(s.body.x - before[j].x, s.body.z - before[j].z) / 0.05;
        expect(step).toBeGreaterThan(4.9);
        expect(step).toBeLessThan(8.1);
        expect(s.y).toBeLessThanOrEqual(0.01);
        steps++;
        if (Math.hypot(s.body.x, s.body.z) < 250) near++;
      });
    }
    expect(near / steps).toBeGreaterThan(0.8);
  });

  it("come up at times, and leap no more than once a minute", () => {
    const sharks = pack(3, 5);
    let fins = 0;
    let leaps = 0;
    for (let i = 0; i < 12000; i++) {
      updateSharks(sharks, 0.05, here, [], flat, null);
      for (const s of sharks) {
        if (s.y > -1.2) fins++;
        if (i % 20 === 0) {
          const was = s.clip;
          s.clipEnded();
          if (s.clip === "Shark_Jump" && was !== "Shark_Jump") leaps++;
        }
      }
    }
    expect(fins).toBeGreaterThan(0);
    expect(leaps).toBeLessThanOrEqual(3 * 10);
  });

  it("are kept under a ship's hull", () => {
    const sharks = pack(1);
    const s = sharks[0];
    Object.assign(s.body, { x: 0, y: 0, z: 0 });
    updateSharks(sharks, 0.05, here, [{ x: 0, z: 0, width: 8, length: 30 }], flat, null);
    expect(s.y).toBeLessThan(-19);
  });

  it("turn from land", () => {
    const sharks = pack(4, 9);
    // All east of 60 m is land; they begin on the west side, and the viewer stands on the shore.
    const land = (x: number) => x > 60;
    for (const s of sharks) {
      s.pos.x = s.body.x = -60;
    }
    let ashore = 0;
    for (let i = 0; i < 6000; i++) {
      updateSharks(sharks, 0.05, { x: 40, z: 0 }, [], flat, land);
      ashore += sharks.filter((s) => s.body.x > 60).length;
    }
    expect(ashore / (6000 * 4)).toBeLessThan(0.02);
  });

  it("left behind, come round again", () => {
    const sharks = pack(2);
    updateSharks(sharks, 0.05, { x: 5000, z: 0 }, [], flat, null);
    for (const s of sharks) expect(Math.hypot(s.pos.x - 5000, s.pos.z)).toBeLessThan(205);
  });

  it("draw a wake only near the surface, that fades at its end", () => {
    expect(wakeCorners(-1.3)).toBeNull();
    const top = wakeCorners(0)!;
    expect(top).toHaveLength(10);
    expect(top[9]).toMatchObject({ x: 1.5, z: -5.25, alpha: 0 });
    expect(wakeCorners(-0.6)![9].x).toBeCloseTo(0.75);
  });
});

describe("fish and the periscope", () => {
  it("fish gather round the viewer and swim a metre a second", () => {
    const random = dice(3);
    const eye = { x: 100, y: 10, z: -50 };
    const fish = Array.from({ length: 30 }, () => new Fish(eye, random));
    for (let i = 0; i < 30 * 60 * 20; i++) for (const f of fish) f.update(0.05, eye, fish);
    const close = fish.filter((f) => Math.hypot(f.pos.x - eye.x, f.pos.z - eye.z) < 100).length;
    expect(close).toBeGreaterThan(10);
    for (const f of fish) expect(Math.hypot(f.dir.x, f.dir.y, f.dir.z)).toBeCloseTo(1);
  });

  it("the periscope has its day", () => {
    const yes = () => 0;
    expect(periscopeDay(1633, 7, 7, 12, yes)).toBe(true);
    expect(periscopeDay(1633, 8, 7, 12, yes)).toBe(false);
    expect(periscopeDay(1633, 7, 8, 12, yes)).toBe(false);
    expect(periscopeDay(1633, 7, 7, 22, yes)).toBe(false);
    expect(periscopeDay(1633, 7, 7, 12, () => 0.5)).toBe(false);
  });

  it("and comes up once, for half a minute or more", () => {
    const p = new Periscope(dice(4));
    let up = 0;
    let top = -10;
    for (let i = 0; i < 20 * 1200; i++) {
      p.update(0.05, { x: 5, y: 9, z: 5 });
      if (p.up) up++;
      if (p.up) top = Math.max(top, p.pos.y);
    }
    expect(up * 0.05).toBeGreaterThan(29);
    expect(up * 0.05).toBeLessThan(51);
    expect(top).toBe(0);
  });
});

import * as THREE from "three";
import { ParticleSystem, PRESETS, type PresetName } from "../src/engine/particles";
import { BowSpray } from "../src/engine/seafoam";

describe("the bow's spray, as seafoam.dll throws it up", () => {
  const made = (storm: boolean) => {
    const systems = new Map<PresetName, ParticleSystem>();
    const spray = new BowSpray((name, at) => {
      const system = new ParticleSystem(PRESETS[name], at.x, at.y, at.z);
      systems.set(name, system);
      return system;
    }, () => new THREE.Matrix4(), storm);
    return { systems, spray };
  };

  it("keeps a puff either side of the stem, lower when slow and further ahead when fast", () => {
    const { systems, spray } = made(false);
    spray.update(0.05, new THREE.Vector3(0, 1, 20), 0);
    expect([systems.get("seafoam")!.x, systems.get("seafoam")!.y, systems.get("seafoam")!.z]).toEqual([-0.35, 0, 20.1]);
    expect(systems.get("seafoam2")!.x).toBeCloseTo(0.35);
    spray.update(0.05, new THREE.Vector3(0, 1, 20), 8);
    expect(systems.get("seafoam")!.y).toBeCloseTo(1);
    expect(systems.get("seafoam")!.z).toBeCloseTo(22.1);
    expect(systems.has("seafoam_front")).toBe(false);
  });

  it("throws up more in a storm while the water climbs the stem faster than half a metre a second", () => {
    const { systems, spray } = made(true);
    const front = systems.get("seafoam_front")!;
    spray.update(0.05, new THREE.Vector3(0, 0, 20), 6);
    expect(front.paused).toBe(true);
    spray.update(0.05, new THREE.Vector3(0, 0.03, 20), 6);
    expect(front.paused).toBe(false);
    spray.update(0.05, new THREE.Vector3(0, 0.05, 20), 6);
    expect(front.paused).toBe(true);
  });
});

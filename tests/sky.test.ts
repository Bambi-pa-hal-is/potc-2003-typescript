import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { waveringWind } from "../src/engine/sailing";
import { flarePlace, glowAlpha, parseFlare } from "../src/engine/sky";
import { Wake, WAKE_STEP, wakeFade } from "../src/engine/wake";

describe("the wind", () => {
  it("wavers as Whr_OnWindChange has it", () => {
    const base = { angle: 1, speed: 12 };
    expect(waveringWind(base, 0)).toEqual({ angle: 1.02, speed: 12 * (1 + 0.1 / 6) }); // cos 0 is all there is
    for (let t = 0; t < 200; t += 0.7) {
      const w = waveringWind(base, t);
      expect(Math.abs(w.angle - 1)).toBeLessThanOrEqual(0.08);
      expect(Math.abs(w.speed / 12 - 1)).toBeLessThanOrEqual(0.4 / 6);
    }
  });
});

describe("the sun's glow", () => {
  const seen = { solid: false, sails: false };
  it("comes and goes in an eighth of a second", () => {
    expect(glowAlpha(0, 0.0625, 8, seen)).toBeCloseTo(0.5);
    expect(glowAlpha(0.9, 0.0625, 8, seen)).toBe(1);
    expect(glowAlpha(1, 0.0625, 8, { solid: true, sails: false })).toBeCloseTo(0.5);
  });
  it("keeps a fifth behind a sail, and nothing behind a wall with a sail before it", () => {
    expect(glowAlpha(0.1, 1, 8, { solid: false, sails: true })).toBe(0.2);
    expect(glowAlpha(0.1, 1, 8, { solid: true, sails: true })).toBe(0);
  });
});

describe("the flares", () => {
  it("reads a line of Sun.Flares", () => {
    expect(parseFlare("0.9,20.0,1,0x0F0F0F")).toEqual({ along: 0.9, size: 20, picture: 1, color: [15 / 255, 15 / 255, 15 / 255] });
    expect(parseFlare("")).toBeNull();
  });
  it("hangs the first at the sun and the rest towards the middle of the view and past it", () => {
    const eye = new THREE.Vector3(5, 2, 1);
    const sun = new THREE.Vector3(0, 0.6, 0.8);
    const look = new THREE.Vector3(0, 0, 1);
    const first = flarePlace(1, eye, sun, look, 3500, 3500);
    expect(first.distanceTo(eye.clone().addScaledVector(sun, 3500))).toBeLessThan(1e-6);
    const far = flarePlace(0.2, eye, sun, look, 3500, 3500);
    expect(far.distanceTo(first)).toBeCloseTo(0.8 * 3500);
    expect(far.y - eye.y).toBeLessThan(0); // under the middle, as the sun is over it
  });
});

describe("a ship's wake", () => {
  it("lays a stretch every three metres, widens by her speed and is gone in twenty seconds", () => {
    const wake = new Wake();
    for (let z = 0; z <= 10; z += 0.5) wake.move(0, z, 0, 5);
    expect(wake.nodes.map((n) => n.z)).toEqual([9, 6, 3].map((z) => (z / 3) * WAKE_STEP));
    wake.age(10);
    expect(wake.nodes[0].width).toBeCloseTo(2 + 5 * 0.2 * 10);
    wake.age(10.1);
    expect(wake.nodes).toHaveLength(0);
  });
  it("fades over its last twelve seconds", () => {
    expect(wakeFade(13)).toEqual([1, 1]);
    expect(wakeFade(12)).toEqual([1, 1]);
    expect(wakeFade(9)).toEqual([1, 0.5]);
    expect(wakeFade(3)).toEqual([0.5, 0]);
  });
});

import { describe, expect, it } from "vitest";
import { domeAlpha, domeHeight } from "../src/engine/splash";

describe("a ball's splash, as TSplash draws it", () => {
  it("fades in over 0.7 s, holds, and is gone by 4.7 s", () => {
    expect(domeAlpha(0.35)).toBeCloseTo(0.5);
    expect(domeAlpha(1.5)).toBe(1);
    expect(domeAlpha(4.7)).toBeCloseTo(0);
    expect(domeAlpha(3.5)).toBeGreaterThan(0);
    expect(domeAlpha(3.5)).toBeLessThan(1);
  });

  it("stands highest in the middle and settles as it fades", () => {
    expect(domeHeight(0.5, 0)).toBeGreaterThan(domeHeight(0.5, 1.5));
    expect(domeHeight(0.5, 4.1)).toBeCloseTo(0);
    expect(domeHeight(4.7, 0)).toBeCloseTo(0.55);
  });
});

import { startFlotsam, stepFlotsam } from "../src/engine/sinkeffect";

describe("the planks of a ship gone down, as TFlotsam moves them", () => {
  it("come up within two seconds, float, and go down again", () => {
    const pieces = startFlotsam(0, 0, 10, () => 0.5);
    expect(pieces.length).toBe(25);
    const p = pieces[0];
    const sea = () => 0;
    const seen = new Set<string>();
    for (let t = 0; t < 60 && p.state !== "gone"; t += 0.1) {
      stepFlotsam(p, 0.1, sea);
      seen.add(p.state);
    }
    expect([...seen]).toEqual(["waiting", "rise", "float", "sink", "gone"]);
  });

  it("ride the swell while they float", () => {
    const [p] = startFlotsam(0, 0, 10, () => 0.5);
    for (let t = 0; t < 5; t += 0.1) stepFlotsam(p, 0.1, () => 2);
    expect(p.state).toBe("float");
    expect(p.y).toBeCloseTo(2.3);
  });
});

import { carcassAlpha } from "../src/engine/seafoam";

describe("the foam along the bow, as TCarcass shades it", () => {
  it("comes in over the first three places aft, then fades to nothing at the last", () => {
    expect(carcassAlpha(0, 1)).toBe(0);
    expect(carcassAlpha(3, 1)).toBeCloseTo(1);
    expect(carcassAlpha(12, 1)).toBeCloseTo(0);
    expect(carcassAlpha(6, 1)).toBeGreaterThan(carcassAlpha(10, 1));
  });

  it("is clear at the hull's own edge of the strip", () => {
    expect(carcassAlpha(3, 0)).toBe(0);
  });
});

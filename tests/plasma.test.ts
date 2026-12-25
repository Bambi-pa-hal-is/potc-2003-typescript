import { describe, expect, it } from "vitest";
import { PlasmaClock } from "../src/engine/plasma";

describe("the artefact's plasma", () => {
  it("shows its thirty-two pictures one after the other, sixty milliseconds each, the next coming through", () => {
    const clock = new PlasmaClock();
    clock.step(60 * 33 + 15);
    expect(clock.frame).toEqual({ index: 1, blend: 0.25 });
    expect(clock.angles[1]).toBeCloseTo(-clock.angles[0] / 10);
  });
  it("keeps some sixty motes, which fly out, turn and shrink", () => {
    const clock = new PlasmaClock(() => 0.5);
    for (let t = 0; t < 10000; t += 20) clock.step(20);
    expect(clock.motes.length).toBeGreaterThan(55);
    expect(clock.motes.length).toBeLessThanOrEqual(60);
    // With the middle of every range: straight up, 0.0009 to 0.0005 metres a millisecond by 1.5, then slowly back.
    const far = (age: number) => clock.motes.reduce((a, b) => (Math.abs(b.age - age) < Math.abs(a.age - age) ? b : a));
    expect(far(1000).y).toBeGreaterThan(0.8);
    expect(far(4500).y).toBeLessThan(far(1100).y);
    expect(far(500).size).toBe(3);
    expect(far(4000).size).toBeCloseTo(0.2);
  });
  it("moves its light evenly to a new brightness every three tenths of a second", () => {
    const clock = new PlasmaClock(() => 0.3);
    clock.step(300); // from 0.5 towards 1
    clock.step(150);
    expect(clock.dimness).toBeCloseTo(0.75);
  });
});

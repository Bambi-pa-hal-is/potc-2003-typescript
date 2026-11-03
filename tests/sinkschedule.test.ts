import { describe, expect, it } from "vitest";
import { SINK_EFFECT_TIME, SINK_SLOTS, SINK_SPLASH_LIFE, SinkSchedule } from "../src/engine/sinkeffect";

describe("TSink's schedule", () => {
  it("splashes from 25 places for 122 seconds, each place again after its dome dies away", () => {
    const s = new SinkSchedule(100, 200, 10, () => 0.5);
    const splashes: [number, number][] = [];
    const t = 0.05;
    for (let time = 0; time < SINK_EFFECT_TIME + 5; time += t) s.update(t, (x, z) => splashes.push([x, z]), () => {});
    expect(s.done).toBe(true);
    // Each place: a 1 s wait, then a dome every 4.7 + 1 s.
    const perPlace = Math.floor((SINK_EFFECT_TIME - 1) / (SINK_SPLASH_LIFE + 1)) + 1;
    expect(splashes.length).toBeGreaterThanOrEqual(SINK_SLOTS * (perPlace - 1));
    expect(splashes.length).toBeLessThanOrEqual(SINK_SLOTS * (perPlace + 1));
    for (const [x, z] of splashes) {
      expect(Math.abs(x - 100)).toBeLessThanOrEqual(10);
      expect(Math.abs(z - 200)).toBeLessThanOrEqual(10);
    }
  });

  it("asks each plank place for a plank once its wait is over, and stops at the end", () => {
    const s = new SinkSchedule(0, 0, 5, () => 0.5);
    const asked = new Set<number>();
    for (let i = 0; i < 40; i++) s.update(0.05, () => {}, (slot) => asked.add(slot));
    expect(asked.size).toBe(SINK_SLOTS);
    let late = 0;
    s.time = SINK_EFFECT_TIME + 1;
    s.update(0.05, () => late++, () => late++);
    expect(late).toBe(0);
  });
});

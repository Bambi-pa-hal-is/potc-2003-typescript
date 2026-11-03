import { describe, expect, it } from "vitest";
import { counterDigits, counterSky } from "../src/engine/mapcounter";

const shown = (v: number) => Math.round(v * 10) % 10;

describe("WdmCounter's drums", () => {
  it("shows the date at midnight", () => {
    const d = counterDigits(15, 4, 1630, 0);
    expect([d.d1, d.d2, d.m2].map(([, v]) => shown(v))).toEqual([1, 5, 4]);
    expect(d.m1).toEqual([0.75, expect.closeTo(0.7)]); // the month's tens have their own strip, seven cells down
    expect([d.y1, d.y2, d.y3, d.y4].map(([, v]) => shown(v))).toEqual([1, 6, 3, 0]);
  });

  it("rolls the day drum through the day", () => {
    expect(counterDigits(15, 4, 1630, 12).d2[1]).toBeCloseTo(0.55);
  });

  it("turns the tens drum only over the last day of a ten", () => {
    expect(counterDigits(8, 4, 1630, 12).d1[1]).toBeCloseTo(0);
    expect(counterDigits(9, 4, 1630, 12).d1[1]).toBeCloseTo(0.05);
    expect(counterDigits(10, 4, 1630, 0).d1[1]).toBeCloseTo(0.1);
  });

  it("rolls the month and then the year on the last day of the year", () => {
    const d = counterDigits(30, 12, 1630, 12);
    expect(d.m2[1]).toBeCloseTo(0.25); // December's 2 on its way to 3, which the 30-day drum wraps
    expect(d.y4[1]).toBeCloseTo(0.05);
    expect(counterDigits(29, 12, 1630, 12).y4[1]).toBeCloseTo(0);
  });

  it("uses the right column of numbers.tga for months past September", () => {
    expect(counterDigits(1, 9, 1630, 0).m2[0]).toBe(0);
    expect(counterDigits(1, 10, 1630, 0).m2[0]).toBe(0.75);
  });
});

describe("WdmCounter's sky", () => {
  it("is day at noon and night at midnight, by the day/night order of its textures", () => {
    const noon = counterSky(12, 0);
    const night = counterSky(0, 0);
    // even entries are days, odd are nights
    expect(noon.mix > 0.5 ? noon.two % 2 : noon.one % 2).toBe(0);
    expect(night.mix > 0.5 ? night.two % 2 : night.one % 2).toBe(1);
  });

  it("eases between skies and stays inside 0 to 1", () => {
    for (let h = 0; h < 24; h += 0.25) {
      const s = counterSky(h, 2);
      expect(s.mix).toBeGreaterThanOrEqual(0);
      expect(s.mix).toBeLessThanOrEqual(1);
      expect(s.two).toBe((s.one + 1) & 7);
    }
  });
});

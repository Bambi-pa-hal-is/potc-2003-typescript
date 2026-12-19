import { describe, expect, it } from "vitest";
import { MAX_HOLES, TRIANGLE_HOLES, SailDamage, holesFromDamage } from "../src/engine/sailholes";

const bits = (m: number) => m.toString(2).split("").filter((c) => c === "1").length;

describe("sail holes", () => {
  it("GetNeedHoleFromDmg: makeint of the damage's share of the holes", () => {
    expect(holesFromDamage(0, 50)).toBe(0);
    expect(holesFromDamage(4.1, 50)).toBe(0);
    expect(holesFromDamage(4.2, 50)).toBe(1);
    expect(holesFromDamage(50, 50)).toBe(MAX_HOLES);
    expect(holesFromDamage(80, 50)).toBe(MAX_HOLES);
    expect(holesFromDamage(5, 0)).toBe(0);
  });

  it("puts damage on the sail a ball went through, then spills to others", () => {
    const s = new SailDamage([0.5, 0.25, 0.25], () => 0.3);
    s.sync(90, 100, 2); // 10 lost, sail 2 holds up to 25
    expect(s.damage[2]).toBeCloseTo(10);
    expect(bits(s.masks()[2])).toBe(holesFromDamage(10, 25));
    s.sync(50, 100, 2); // 50 lost: sail 2 fills to 25, the rest elsewhere
    expect(s.damage[2]).toBeCloseTo(25);
    expect(s.total).toBeCloseTo(50);
    expect(s.masks()[2]).toBe((1 << MAX_HOLES) - 1);
  });

  it("mends every sail alike as SP comes back", () => {
    const s = new SailDamage([0.5, 0.5], () => 0.1);
    s.sync(40, 100);
    const before = [...s.damage];
    s.sync(70, 100);
    expect(s.total).toBeCloseTo(30);
    s.damage.forEach((d, i) => expect(d).toBeCloseTo(before[i] * 0.5));
    s.sync(100, 100);
    expect(s.masks().every((m) => m === 0)).toBe(true);
  });

  it("tears more holes as damage grows, keeping the ones it has", () => {
    const s = new SailDamage([1], Math.random);
    let last = 0;
    for (let sp = 100; sp >= 0; sp -= 5) {
      s.sync(sp, 100);
      const m = s.masks()[0];
      expect(m & last).toBe(last);
      last = m;
    }
    expect(bits(last)).toBe(MAX_HOLES);
  });

  it("uses ten regions on triangular sails and twelve on rectangular sails", () => {
    const s = new SailDamage([0.5, 0.5], () => 0.3, [TRIANGLE_HOLES, MAX_HOLES]);
    s.sync(0, 100);
    expect(s.masks().map(bits)).toEqual([10, 12]);
  });
});

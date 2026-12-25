import { expect, it } from "vitest";
import { approach, type Approach } from "../src/engine/approach";

const at = (x: number, y = 0) => ({ x, y, z: 0 });

/** Walks up from this far off and says where each pace began, and where it ended. */
function come(from: number): { paces: string[]; end: number } {
  const way: Approach = {};
  const paces: string[] = [];
  let x = from;
  for (let i = 0; i < 5000; i++) {
    const step = approach(way, at(x), at(0));
    if (step === "there") return { paces, end: x };
    if (paces.at(-1) !== step) paces.push(step);
    x -= 0.01;
  }
  return { paces, end: x };
}

it("someone within 2.5 m talks from where they stand", () => {
  expect(come(2.4)).toEqual({ paces: [], end: 2.4 });
});

it("someone farther off comes to 1.5 m, at a walk from up to 10 m", () => {
  for (const from of [2.6, 7, 9.9]) {
    const { paces, end } = come(from);
    expect(paces).toEqual(["walk"]);
    expect(end).toBeCloseTo(1.5, 1);
  }
});

it("runs from beyond 10 m and walks the last 4", () => {
  const way: Approach = {};
  expect(approach(way, at(12), at(0))).toBe("run");
  expect(approach(way, at(5), at(0))).toBe("run");
  expect(approach(way, at(3.9), at(0))).toBe("walk");
  expect(approach(way, at(6), at(0))).toBe("walk");
});

it("a follower stays until the other is 2.5 m off again, and does not arrive through a floor", () => {
  const way: Approach = {};
  approach(way, at(5), at(0));
  expect(approach(way, at(1.4), at(0))).toBe("there");
  expect(approach(way, at(2.4), at(0))).toBe("there");
  expect(approach(way, at(2.6), at(0))).toBe("walk");
  expect(approach({}, at(0.5, 3), at(0))).toBe("walk");
});

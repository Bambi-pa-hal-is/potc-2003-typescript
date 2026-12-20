import { expect, it } from "vitest";
import { Walker, forwardLocator, type CitizenContext } from "../src/engine/walker";
import type { WalkMesh } from "../src/engine/walkmesh";

const point = (z: number, x = 0) => ({ x, y: 0, z });
const mesh = {
  findNode: () => ({ node: 0, y: 0 }),
  findPath: (_from: number, _at: unknown, _to: number, target: unknown) => target,
  move: (_node: number, to: object, pos: object) => { Object.assign(pos, to); return 0; },
  height: () => 0,
} as unknown as WalkMesh;

function citizen(options: Partial<CitizenContext> = {}) {
  return new Walker(mesh, point(0), 0, [point(0), point(2), point(6)], Math.random, undefined,
    { initialWait: 0, roll: () => 0, occupied: () => false, canRest: () => true, lookTarget: () => undefined, ...options });
}

it("prefers forward alignment over proximity and skips occupied destinations", () => {
  const points = [point(0), point(1, 1), point(10), point(-2)];
  expect(forwardLocator(points, point(0), 0, () => false)).toBe(points[2]);
  expect(forwardLocator(points, point(0), 0, p => p === points[2])).toBe(points[1]);
  expect(forwardLocator(points, point(0), Math.PI, () => false)).toBe(points[3]);
});

it("waits at login and continues past the first waypoint before resting", () => {
  const walker = citizen({ initialWait: 2, occupied: p => Math.abs(p.z - walker.pos.z) < 0.75 });
  walker.update(2, false);
  expect(walker.walking).toBe(false);
  for (let i = 0; i < 40; i++) walker.update(0.1, false);
  expect(walker.pos.z).toBeGreaterThan(3);
  expect(walker.walking).toBe(true);
  for (let i = 0; i < 70; i++) walker.update(0.1, false);
  expect(walker.walking).toBe(false);
});

it("uses the entire group on the random branch", () => {
  const walker = citizen({ roll: max => max === 3 ? 2 : 0 });
  walker.update(0.1, false);
  walker.update(0.1, false);
  expect(walker.pos.z).toBe(0);
});

it("finishes an explicit errand without chaining into ambient walking", () => {
  const walker = citizen();
  walker.update(0.1, false);
  walker.goTo(point(0), 2);
  walker.update(0.1, false);
  expect(walker.walking).toBe(false);
});

it("reselects a destination if another character takes the spot en route", () => {
  let taken = false;
  const walker = citizen({ occupied: p => taken && p.z === 2 });
  walker.update(0.1, false);
  walker.update(0.1, false);
  taken = true;
  const before = walker.pos.z;
  walker.update(0.1, false, p => p.z === 2);
  expect(walker.pos.z).toBe(before);
  for (let i = 0; i < 20; i++) walker.update(0.1, false);
  expect(walker.pos.z).toBeGreaterThan(2);
});

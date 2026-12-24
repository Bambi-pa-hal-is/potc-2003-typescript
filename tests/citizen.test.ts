import { expect, it } from "vitest";
import { Walker, forwardLocator, partBodies, type CitizenContext } from "../src/engine/walker";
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

it("chases on when it stands on the path point itself", () => {
  // Machado in Smugglers_residence: the path's next point was 0.00005 m from where he stood, for ever.
  const onEdge = { ...mesh, findPath: (_from: number, at: { x: number; z: number }) => ({ x: at.x, y: 0, z: at.z + 0.00005 }) } as unknown as WalkMesh;
  const walker = new Walker(onEdge, point(0), 0, []);
  for (let i = 0; i < 10; i++) walker.chase(point(5), 1.5, 0.1);
  expect(walker.pos.z).toBeCloseTo(1.5, 5);
});

it("parts people a quest put on one spot, and leaves those apart alone", () => {
  // PlaceCharacter gives Leborio Drago and two slaves the same locator in Oxbay's canyon.
  const three = [0, 1, 2].map(() => new Walker(mesh, point(0), 0, []));
  for (let round = 0; round < 60; round++) {
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) partBodies(three[i], three[j], 0.64, i + j);
  }
  const apart = (a: Walker, b: Walker) => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
  expect(apart(three[0], three[1])).toBeGreaterThan(0.6);
  expect(apart(three[0], three[2])).toBeGreaterThan(0.6);
  expect(apart(three[1], three[2])).toBeGreaterThan(0.6);
  const far = new Walker(mesh, point(5), 0, []);
  expect(partBodies(three[0], far, 0.64, 0)).toBe(false);
  expect(far.pos.z).toBe(5);
});

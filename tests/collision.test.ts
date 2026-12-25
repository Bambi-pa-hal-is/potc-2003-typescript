import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { boxContour, grind, onStrand, ramShips, strikeLand, traceHull } from "../src/engine/collision";
import { CANNON_12, Warship } from "../src/engine/seabattle";
import { Helm, KNOTS_TO_METRES } from "../src/engine/sailing";

const STATS = { speedRate: 14, turnRate: 50, capacity: 1000, speedDependWeight: 0.2, turnDependWeight: 0.3, turnDependSpeed: 0.7, accelY: 1, brakeY: 1, accelZ: 1, brakeZ: 1 };
const TYPE = { model: "Lugger1", stats: STATS, hp: 1000, broadside: 4, length: 11, beam: 3 };

const moving = (x: number, z: number, yaw: number, speed: number, weight = 1000) => {
  const helm = new Helm(STATS);
  Object.assign(helm, { x, z, yaw, speed });
  return new Warship(helm, { ...TYPE, weight }, 1000, CANNON_12, 1, 1);
};
/** Off the centreline, so that one bow meets a side of the other's rather than its tip. */
const headOn = (speedA: number, speedB: number, weightA = 1000, weightB = 1000) =>
  [moving(0, 0, 0, speedA, weightA), moving(0, TYPE.length * 2 - 1, Math.PI, speedB, weightB)] as const;
/** a's bow into b's side, square on. */
const broadside = (speed: number, weightA = 1000, weightB = 1000) =>
  [moving(0, 0, 0, speed, weightA), moving(2, TYPE.length + TYPE.beam - 0.5, Math.PI / 2, 0, weightB)] as const;

describe("ships running into each other", () => {
  it("leaves ships alone until the hulls meet", () => {
    const a = moving(0, 0, 0, 10);
    const b = moving(0, TYPE.length * 2 + 1, 0, 0);
    expect(ramShips(a, b)).toBeNull();
    expect(a.hp).toBe(1000);
  });

  it("charges (1 - slide) x power x 20 between them, square into the side", () => {
    const [a, b] = broadside(10);
    const touch = ramShips(a, b)!;
    expect(touch.power).toBeCloseTo(10);
    expect(touch.slide).toBeLessThan(0.15);
    expect(2000 - a.hp - b.hp).toBeCloseTo((1 - touch.slide) * 10 * 20);
    expect(a.hp).toBeCloseTo(b.hp);
  });

  it("measures the slide by the edge struck: 45 degrees on takes a third, and along her side next to nothing", () => {
    const b = moving(0, 0, 0, 0);
    b.contour = [{ across: 5, along: 50 }, { across: 5, along: -50 }, { across: -5, along: -50 }, { across: -5, along: 50 }];
    b.type.length = 50;
    const at = (yaw: number) => {
      const a = moving(5 - Math.sin(yaw) * (TYPE.length - 0.2), -Math.cos(yaw) * TYPE.length, yaw, 10);
      return ramShips(a, b)!.slide;
    };
    expect(at(-Math.PI / 4)).toBeCloseTo(Math.SQRT1_2);
    expect(at(-0.1)).toBeCloseTo(Math.cos(0.1));
  });

  it("adds their speeds when both are under way", () => {
    expect(ramShips(...headOn(10, 10))!.power).toBeCloseTo(20);
  });

  it("hurts and moves the lighter ship more", () => {
    const [small, large] = broadside(10, 500, 5000);
    const z = large.helm.z;
    ramShips(small, large);
    expect(1000 - small.hp).toBeGreaterThan((1000 - large.hp) * 4);
    expect(Math.abs(small.helm.z)).toBeGreaterThan(Math.abs(large.helm.z - z));
  });

  it("sets the hulls apart and takes the way off the striker, so one blow is one blow", () => {
    const [a, b] = broadside(10);
    ramShips(a, b);
    const after = a.hp;
    expect(a.helm.speed).toBeLessThan(6);
    expect(ramShips(a, b)).toBeNull();
    expect(a.hp).toBe(after);
  });

  it("does more with the perks of the one who rams, and less with those of the one rammed", () => {
    const plain = broadside(10);
    ramShips(...plain);
    const [a, b] = broadside(10);
    a.perks = { CannonProfessional: true, BasicBattleState: true };
    ramShips(a, b);
    expect((1000 - b.hp) / (1000 - plain[1].hp)).toBeCloseTo(1.3);
    expect((1000 - a.hp) / (1000 - plain[0].hp)).toBeCloseTo(0.85);
  });

  it("sinks a ship with no hull left", () => {
    const [a, b] = broadside(10);
    a.hp = 5;
    ramShips(a, b);
    expect(a.hp).toBe(0);
    expect(a.sinking).toBe(true);
  });

  it("spins a ship struck off her middle, either way by the end struck", () => {
    const swing = (along: number) => {
      const b = moving(0, 0, Math.PI / 2, 0);
      ramShips(moving(along, -TYPE.length - TYPE.beam + 1, 0, 10), b);
      return b.helm.rotate;
    };
    expect(swing(5)).not.toBe(0);
    expect(Math.sign(swing(5))).toBe(-Math.sign(swing(-5)));
  });
});

describe("ships and land", () => {
  it("costs power x 3 bow on, takes her way and sets her clear", () => {
    const a = moving(0, 0, 0, 8);
    const land = (_x: number, z: number) => z > TYPE.length - 0.5;
    const touch = strikeLand(a, land)!;
    expect(touch.power).toBeCloseTo(8);
    expect(1000 - a.hp).toBeCloseTo(24);
    expect(Math.abs(a.helm.speed)).toBeLessThan(0.01);
    expect(strikeLand(a, land)).toBeNull();
  });

  it("hurts as much along her side, but leaves most of her way on", () => {
    const a = moving(0, 0, 0, 8);
    strikeLand(a, (x) => x > TYPE.beam - 0.1);
    expect(1000 - a.hp).toBeCloseTo(24);
    expect(a.helm.speed).toBeGreaterThan(6);
  });

  it("grinds her on a shoal by her speed, unless SandbankManeuver is on", () => {
    const a = moving(0, 0, 0, 7);
    a.keel = [{ y: -3, along: 0 }];
    expect(onStrand(a, 0, () => -12)).toBe(true);
    expect(onStrand(a, 0, () => -14)).toBe(false);
    expect(onStrand(a, 0, () => -9)).toBe(false); // that is land, which strikeLand answers for
    grind(a);
    expect(a.hp).toBeCloseTo(996);
    a.perks = { SandbankManeuver: true };
    grind(a);
    expect(a.hp).toBeCloseTo(996);
  });
});

describe("the hull's contour", () => {
  it("is traced at the waterline every two metres, a tenth wider, with five points along the keel", () => {
    const hull = new THREE.Object3D();
    hull.add(new THREE.Mesh(new THREE.BoxGeometry(6, 8, 20), new THREE.MeshBasicMaterial()));
    const { contour, keel } = traceHull(hull)!;
    expect(contour).toHaveLength(2 + 2 * 9);
    expect(contour[0]).toMatchObject({ across: 0, along: expect.closeTo(10) });
    expect(contour[1]).toMatchObject({ across: expect.closeTo(3.3), along: expect.closeTo(8) });
    expect(contour.at(-1)).toMatchObject({ across: expect.closeTo(-3.3), along: expect.closeTo(8) });
    expect(keel).toHaveLength(5);
    expect(keel[0]).toMatchObject({ y: expect.closeTo(-4), along: expect.closeTo(20 / 3) });
  });

  it("falls back on a hull's rough shape", () => {
    expect(boxContour(10, 3).map((p) => p.across)).toEqual([0, 2.4000000000000004, 3, 2.4000000000000004, -2.4000000000000004, -3, -2.4000000000000004]);
    expect(KNOTS_TO_METRES).toBeCloseTo(0.5147, 4);
  });
});

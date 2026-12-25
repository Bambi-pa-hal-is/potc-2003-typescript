import { describe, expect, it } from "vitest";
import { Battery, cannonDamage, MIN_CANNON_DAMAGE_DISTANCE, type FortCannon } from "../src/engine/fort";
import { Helm, type ShipStats } from "../src/engine/sailing";
import { fallingAim, ROUND_SHOT, Warship, type Gun, type ShipClass } from "../src/engine/seabattle";

const GUN: Gun = { speed: 120, maxAngle: 0.6, reload: 20, multiply: 2 };
const stats = { speedRate: 10, turnRate: 10, capacity: 100, speedDependWeight: 0, turnDependWeight: 0, turnDependSpeed: 0, accelY: 1, brakeY: 1, accelZ: 1, brakeZ: 1 } as ShipStats;
const TYPE: ShipClass = { model: "x", stats, hp: 400, broadside: 1, length: 10, beam: 3, weight: 1000 };
const owner = () => new Warship(new Helm(stats, 0, 1, 0), TYPE, 400, GUN, 5, 5);
const cannon = (): FortCannon => ({ x: 0, y: 30, z: 0, damage: 0, loaded: 0 });
const battery = (n = 4) => new Battery(Array.from({ length: n }, (_, i) => ({ x: i * 10, y: 30, z: 0 })), owner(), ROUND_SHOT, () => 0);

describe("a fort's cannons, by Fort_CannonDamage", () => {
  it("falls off with distance from the cannon", () => {
    const near = cannon();
    const far = cannon();
    cannonDamage(near, 0, GUN, ROUND_SHOT, () => 0.5);
    cannonDamage(far, MIN_CANNON_DAMAGE_DISTANCE, GUN, ROUND_SHOT, () => 0.5);
    expect(near.damage).toBeCloseTo(ROUND_SHOT.hull * GUN.multiply * 0.4);
    expect(far.damage / near.damage).toBeCloseTo(0.035);
  });

  it("takes many hits, and stops at 100", () => {
    const c = cannon();
    let hits = 0;
    while (c.damage < 100 && hits < 500) {
      cannonDamage(c, 0, GUN, ROUND_SHOT, () => 0.5);
      hits++;
    }
    expect(hits).toBeGreaterThan(5);
    expect(c.damage).toBe(100);
  });

  it("opens the fort once half its guns are gone", () => {
    const b = battery(4);
    b.cannons[0].damage = 100;
    expect(b.broken).toBe(false);
    b.cannons[1].damage = 100;
    expect(b.broken).toBe(true);
  });
});

describe("a fort's guns", () => {
  it("aims down from the walls, and lands where it aimed", () => {
    for (const [height, distance] of [[35, 150], [35, 400], [10, 300]]) {
      const speed = 120;
      const angle = fallingAim(height, distance, speed)!;
      const t = distance / (speed * Math.cos(angle));
      expect(height + speed * Math.sin(angle) * t - (9.81 * t * t) / 2).toBeCloseTo(0, 3);
    }
    expect(fallingAim(35, 150, 120)!).toBeLessThan(0);
    expect(fallingAim(0, 1e6, 120)).toBeNull();
  });

  it("fires at a target in range, from each cannon, and then reloads", () => {
    const b = battery();
    const balls = b.fire(0.1, [{ x: 100, z: 0 }], () => 0.5);
    expect(balls.length).toBe(4);
    expect(balls[0].owner).toBe(b.owner);
    expect(b.fire(0.1, [{ x: 100, z: 0 }], () => 0.5).length).toBe(0);
  });

  it("each picks the enemy nearest to itself", () => {
    const b = battery(2);
    b.cannons[1].x = 400;
    const [one, two] = b.fire(0.1, [{ x: 0, z: 100 }, { x: 400, z: -100 }], () => 0.5);
    for (const ball of [one, two]) ball.step(0.5);
    expect(one.z).toBeGreaterThan(20);
    expect(two.z).toBeLessThan(-20);
    expect(battery().fire(0.1, [], () => 0.5)).toEqual([]);
  });

  it("holds fire out of range", () => {
    expect(battery().fire(0.1, [{ x: 100000, z: 0 }], () => 0.5).length).toBe(0);
  });

  it("gets nothing from a destroyed gun", () => {
    const b = battery();
    b.cannons[0].damage = 100;
    expect(b.fire(0.1, [{ x: 100, z: 0 }], () => 0.5).length).toBe(3);
  });

  it("is hurt at every cannon within twenty metres of a hit, and at none beyond", () => {
    const b = battery(4); // ten metres apart
    b.cannons[2].damage = 100;
    const at = b.near({ x: 5, y: 30, z: 0 });
    expect(at.map((n) => n.cannon)).toEqual([b.cannons[0], b.cannons[1]]);
    expect(at[0].distance).toBeCloseTo(5);
    expect(b.near({ x: 5, y: 55, z: 0 })).toEqual([]);
  });
});

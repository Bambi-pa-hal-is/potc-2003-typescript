import { describe, expect, it } from "vitest";
import { brakingDistance, Captain, clearWay, hitShare, swingAngle, type Task, type Waters } from "../src/engine/captain";
import { parseGraph, SeaChart, type SeaPoint } from "../src/engine/seachart";
import { Helm, type ShipStats } from "../src/engine/sailing";
import { CANNON_12, Warship, type ShipClass } from "../src/engine/seabattle";

const STATS: ShipStats = { speedRate: 16.8, turnRate: 60, capacity: 450, speedDependWeight: 0.3, turnDependWeight: 0.8, turnDependSpeed: 0, accelY: 2, brakeY: 8, accelZ: 6, brakeZ: 2 };
const TYPE: ShipClass = { model: "Lugger1", stats: STATS, hp: 500, broadside: 4, length: 13, beam: 3 };
const WIND = { angle: 0, speed: 20 };
const ship = (x = 0, z = 0, yaw = 0) => {
  const helm = new Helm(STATS, 0, 5);
  Object.assign(helm, { x, z, yaw });
  return new Warship(helm, TYPE, TYPE.hp, CANNON_12, 10, 5);
};
/** Repeatable, and spread over 0..1. */
const dice = () => {
  let n = 7;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
};
const waters = (ships: Warship[], over: Partial<Waters> = {}): Waters => ({ ships, isEnemy: (a, b) => a !== b, chart: null, random: dice(), ...over });
const run = (captain: Captain, task: Task, sea: Waters, seconds: number, each?: () => void) => {
  for (let t = 0; t < seconds; t += 0.05) {
    const { rudder, sail } = captain.steer(task, sea, 0.05);
    captain.ship.helm.sail = sail;
    captain.ship.helm.step(0.05, rudder, WIND);
    captain.ship.reloading(0.05);
    each?.();
  }
};
const distance = (a: SeaPoint, b: SeaPoint) => Math.hypot(a.x - b.x, a.z - b.z);

describe("a captain's reckoning", () => {
  it("knows how far she runs on and swings on", () => {
    expect(brakingDistance(0, 2)).toBe(0);
    expect(brakingDistance(10, 2)).toBeCloseTo((10 * 1853) / 3600 / 0.2, 0); // a fifth is lost every second
    expect(swingAngle(0, 8)).toBe(0);
    expect(swingAngle(-0.1, 8)).toBeCloseTo(0.125, 2);
  });

  it("finds where a line meets a hull", () => {
    const box = [{ x: -1, z: 5 }, { x: 1, z: 5 }, { x: 1, z: 7 }, { x: -1, z: 7 }];
    expect(hitShare({ x: 0, z: 0 }, { x: 0, z: 10 }, box)).toBeCloseTo(0.5);
    expect(hitShare({ x: 0, z: 0 }, { x: 0, z: 4 }, box)).toBe(1);
    expect(hitShare({ x: 3, z: 0 }, { x: 3, z: 10 }, box)).toBe(1);
  });

  it("holds her course in open water, and turns to the clearer side with less sail when it is not", () => {
    const open = Array(15).fill(1);
    expect(clearWay(open)).toEqual({ rudder: 0, sail: 1 });
    const right = clearWay(open.map((_, i) => (i <= 2 ? 0.3 : 1)));
    expect(right.rudder).toBe(-2.5);
    expect(right.sail).toBeLessThan(1);
    expect(clearWay(open.map((_, i) => (i === 0 || i >= 13 ? 0.3 : 1))).rudder).toBe(2.5);
  });
});

describe("a captain under orders", () => {
  it("furls everything with nothing to do", () => {
    expect(new Captain(ship(), dice()).steer({ kind: "none" }, waters([]), 0.05)).toEqual({ rudder: 0, sail: 0 });
  });

  it("sails to a point and stops about there", () => {
    const me = ship();
    let near = Infinity;
    run(new Captain(me, dice()), { kind: "move", x: 500, z: -300 }, waters([me]), 400, () => (near = Math.min(near, distance(me.helm, { x: 500, z: -300 }))));
    expect(near).toBeLessThan(40);
  });

  it("runs from an enemy", () => {
    const me = ship();
    const foe = ship(0, 200);
    run(new Captain(me, dice()), { kind: "runaway" }, waters([me, foe]), 200);
    expect(distance(me.helm, foe.helm)).toBeGreaterThan(500);
    expect(me.helm.z).toBeLessThan(0);
  });

  it("comes up with an enemy far off, and fires once her guns bear", () => {
    const me = ship();
    const foe = ship(0, 700, 1);
    const captain = new Captain(me, dice());
    const sea = waters([me, foe]);
    let shots = 0;
    run(captain, { kind: "attack", target: foe }, sea, 300, () => {
      for (const s of captain.aim(sea, 0.05)) {
        shots++;
        me.fire(s.side, s.distance, () => 0.5, s.turn);
      }
    });
    expect(shots).toBeGreaterThan(3);
    expect(distance(me.helm, foe.helm)).toBeLessThan(350);
  });

  it("keeps station on her commander without running aboard", () => {
    const lead = ship(0, 400);
    const me = ship();
    lead.helm.sail = 1;
    const sea = waters([me, lead], { isEnemy: () => false });
    let nearest = Infinity;
    run(new Captain(me, dice()), { kind: "follow", target: lead }, sea, 300, () => {
      lead.helm.step(0.05, 0, WIND);
      nearest = Math.min(nearest, distance(me.helm, lead.helm));
    });
    expect(nearest).toBeGreaterThan(50);
    expect(distance(me.helm, lead.helm)).toBeLessThan(450);
  });

  it("goes round a ship lying in her way", () => {
    const me = ship();
    const other = ship(0, 250, Math.PI / 2);
    let nearest = Infinity;
    run(new Captain(me, dice()), { kind: "move", x: 0, z: 900 }, waters([me, other]), 200, () => (nearest = Math.min(nearest, distance(me.helm, other.helm))));
    expect(me.helm.z).toBeGreaterThan(400);
    expect(nearest).toBeGreaterThan(16);
  });
});

describe("a captain's guns", () => {
  const sure = { random: () => 0.5 };

  it("lay on the nearest enemy each battery bears on, and train to her", () => {
    const me = ship();
    const captain = new Captain(me, () => 0.5);
    const near = ship(150, 40);
    const [shot, ...more] = captain.lay(waters([me, near, ship(250, 0), ship(-200, 0)], sure));
    expect(shot.side).toBe(1);
    expect(shot.turn).toBeCloseTo(Math.atan2(150, 40) - Math.PI / 2, 2);
    expect(more.map((s) => s.side)).toEqual([-1]);
    expect(captain.lay(waters([me, ship(0, 150)], sure))).toEqual([]); // right ahead, with no guns there
    expect(captain.lay(waters([me, ship(600, 0)], sure))).toEqual([]);
  });

  it("fires on the cannons of an enemy fort, as high as they stand, and leaves the broken ones", () => {
    const me = ship();
    const forts = [{ owner: ship(0, 9999), cannons: [{ x: 120, y: 25, z: 0, damage: 100 }, { x: 160, y: 25, z: 0, damage: 40 }] }];
    const [shot, ...more] = new Captain(me, () => 0.5).lay(waters([me], { forts }));
    expect(more).toEqual([]);
    expect(shot).toMatchObject({ side: 1, height: 24 });
    expect(shot.distance).toBeCloseTo(160, 0);
    const balls = me.fire(shot.side, shot.distance, () => 0.5, shot.turn, shot.height);
    for (const ball of balls) {
      while (Math.hypot(ball.x, ball.z) < 160 && ball.y > 0) ball.step(0.01);
      expect(Math.abs(ball.y - 24)).toBeLessThan(4);
    }
    expect(new Captain(me, () => 0.5).lay(waters([me], { forts, isEnemy: () => false }))).toEqual([]);
  });

  it("allow for how far she will have sailed", () => {
    const me = ship();
    const foe = ship(200, 0);
    foe.helm.speed = 10;
    const [shot] = new Captain(me, () => 0.5).lay(waters([me, foe], sure));
    expect(shot.turn).toBeLessThan(-0.05); // ahead of her, who sails north
  });

  it("hold their fire with a friend in the way", () => {
    const me = ship();
    const foe = ship(200, 0);
    const friend = ship(100, 5);
    const sea = waters([me, foe, friend], { ...sure, isEnemy: (_, b) => b === foe });
    expect(new Captain(me, () => 0.5).lay(sea)).toEqual([]);
    friend.helm.x = 300;
    expect(new Captain(me, () => 0.5).lay(sea)).toHaveLength(1);
  });

  it("are asked for every two to three seconds", () => {
    const me = ship();
    const sea = waters([me, ship(150, 0)]);
    const captain = new Captain(me, dice());
    let volleys = 0;
    for (let t = 0; t < 60; t += 0.05) volleys += captain.aim(sea, 0.05).length;
    expect(volleys).toBeGreaterThanOrEqual(19);
    expect(volleys).toBeLessThanOrEqual(31);
  });
});

describe("the chart of an island", () => {
  const INI = ["[Main]", "vBoxSize = 1,0,1", "[GraphPoints]", "pnt0 = -300,-300,2,0,1,0,3,", "pnt1 = -300,300,1,1,2,", "pnt2 = 300,300,1,2,3,", "pnt3 = 300,-300,0,"].join("\r\n");
  // A square island, 200 to a side.
  const land = [{ x: -100, z: -100 }, { x: 100, z: -100 }, { x: 100, z: 100 }, { x: -100, z: 100 }];
  const chart = new SeaChart(parseGraph(INI), { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }, { data: new Uint8Array([0, 2, 255, 53]), width: 2, x: 0, z: 0, sizeX: 200, sizeZ: 200 }, (a, b) => hitShare(a, b, land));

  it("reads its points and joins them both ways", () => {
    expect(chart.points.map((p) => p.links)).toEqual([[1, 3], [0, 2], [1, 3], [0, 2]]);
  });

  it("knows its depths", () => {
    expect([chart.depth(-100, -100), chart.depth(0, -100), chart.depth(-100, 0), chart.depth(5000, 0)]).toEqual([-20, 0, -20, -50]);
    expect(chart.depth(0, 0)).toBeLessThan(-4);
  });

  it("goes straight past the land, and round it by a point when it is in the way", () => {
    const to = { x: 400, z: 0 };
    expect(chart.route({ x: 200, z: -400 }, to)).toBe(to);
    expect(chart.route({ x: -400, z: -50 }, to)).toMatchObject({ x: -300, z: -300 });
    expect(chart.route({ x: -400, z: 50 }, { x: 400, z: 40 })).toMatchObject({ x: -300, z: 300 });
  });

  it("takes a ship to the far side", () => {
    const me = ship(-400, -50);
    let ashore = false;
    let near = Infinity;
    run(new Captain(me, dice()), { kind: "move", x: 400, z: 0 }, waters([me], { chart }), 500, () => {
      ashore ||= Math.abs(me.helm.x) < 100 && Math.abs(me.helm.z) < 100;
      near = Math.min(near, distance(me.helm, { x: 400, z: 0 }));
    });
    expect(ashore).toBe(false);
    expect(near).toBeLessThan(60);
  });
});

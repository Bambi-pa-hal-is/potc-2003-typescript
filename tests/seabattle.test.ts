import { describe, expect, it } from "vitest";
import { Helm, type ShipStats } from "../src/engine/sailing";
import { aimAngle, Ball, branderDistance, detonate, rigDamageFactor, CANNON_12, CHARGE_RULES, fightOrders, fleeOrders, maxRange, ramShips, reloadTime, ROUND_SHOT, sail, Warship, type Charge, type ShipClass } from "../src/engine/seabattle";
import * as THREE from "three";
import { poseMapShip } from "../src/engine/mapscene";
import { EncounterGenerator, fadeEncounter, MapDate, MapShip, rollNation, speedFromPercent, steerEncounter, type EncounterKind, type MapEncounter, type MapIsland } from "../src/engine/worldmap";

const STATS: ShipStats = { speedRate: 16.8, turnRate: 60, capacity: 450, speedDependWeight: 0.3, turnDependWeight: 0.8, turnDependSpeed: 0, accelY: 2, brakeY: 8, accelZ: 6, brakeZ: 2 };
const TYPE: ShipClass = { model: "Lugger1", stats: STATS, hp: 500, broadside: 4, length: 13, beam: 3 };
const steady = () => 0.5;
const ship = (x = 0, z = 0, yaw = 0) => {
  const helm = new Helm(STATS);
  helm.x = x;
  helm.z = z;
  helm.yaw = yaw;
  return new Warship(helm, TYPE, TYPE.hp, CANNON_12, 1, 1);
};

describe("cannon fire", () => {
  it("throws a 12 pounder 350 metres at full elevation", () => {
    expect(CANNON_12.speed).toBeCloseTo(60.7, 1);
    expect(maxRange(CANNON_12)).toBeCloseTo(350, 0);
  });

  it("reloads as Cannon_GetRechargeTime says at skill 1", () => {
    expect(reloadTime(CANNON_12, 1)).toBeCloseTo(11.4);
    expect(reloadTime(CANNON_12, 10)).toBeCloseTo(6);
  });

  it("drops a ball where it was aimed, on level water", () => {
    const angle = aimAngle(CANNON_12, 200);
    const b = new Ball(0, 0, 0, 0, angle, CANNON_12.speed, ship());
    b.step(0.1);
    while (b.y > 0) b.step(0.01);
    expect(b.z).toBeCloseTo(200, -1);
    expect(b.x).toBeCloseTo(0);
  });

  it("never elevates past the gun's limit", () => {
    expect(aimAngle(CANNON_12, 5000)).toBe(CANNON_12.maxAngle);
  });
});

describe("a broadside", () => {
  it("fires out of the side it was ordered to", () => {
    const balls = ship().fire(1, 100, steady);
    expect(balls).toHaveLength(4);
    for (const b of balls) expect(b.x).toBeGreaterThan(0);
    const port = ship().fire(-1, 100, steady);
    for (const b of port) expect(b.x).toBeLessThan(0);
  });

  it("has to reload that side, and only that side", () => {
    const s = ship();
    s.fire(1, 100, steady);
    expect(s.ready(1)).toBe(false);
    expect(s.ready(-1)).toBe(true);
    s.reloading(12);
    expect(s.ready(1)).toBe(true);
  });

  it("does ball damage, with a serious boom one time in 36", () => {
    const s = ship();
    expect(s.hit(CANNON_12, ROUND_SHOT, () => 0.5)).toEqual({ damage: 10, serious: false });
    expect(s.hit(CANNON_12, ROUND_SHOT, () => 0).serious).toBe(true);
    expect(s.hp).toBe(500 - 10 - 40);
  });

  it("sinks at no hull left", () => {
    const s = ship();
    s.hp = 5;
    s.hit(CANNON_12, ROUND_SHOT, steady);
    expect(s.sinking).toBe(true);
    expect(s.ready(1)).toBe(false);
  });

  it("hits inside the hull and nowhere else", () => {
    const s = ship(10, 10, Math.PI / 2);
    expect(s.contains(20, 3, 10)).toBe(true); // along the keel, which now runs along x
    expect(s.contains(10, 3, 20)).toBe(false);
    expect(s.contains(10, 20, 10)).toBe(false);
  });
});

describe("an enemy captain", () => {
  it("closes when far off", () => {
    const hunter = ship(0, 0, 0);
    const prey = ship(0, 300, 0);
    const o = fightOrders(hunter, prey);
    expect(o.rudder).toBe(0);
    expect(o.fire).toBeNull();
  });

  it("fires when side on and in range", () => {
    const hunter = ship(0, 0, 0);
    const prey = ship(150, 0, 0);
    expect(fightOrders(hunter, prey).fire).toBe(1);
  });

  it("holds fire while loading", () => {
    const hunter = ship(0, 0, 0);
    hunter.fire(1, 100, steady);
    expect(fightOrders(hunter, ship(150, 0, 0)).fire).toBeNull();
  });

  it("really does come round to a broadside, and hit", () => {
    const hunter = ship(0, 0, 0);
    const prey = ship(120, 120, 0);
    hunter.helm.sail = 1;
    let fired = false;
    for (let i = 0; i < 60 * 120 && !fired; i++) {
      const o = fightOrders(hunter, prey);
      sail(hunter, o.rudder, 1 / 60, { angle: 0, speed: 20 });
      if (o.fire !== null) fired = true;
    }
    expect(fired).toBe(true);
  });
});

describe("the map's traffic", () => {
  it("keeps the calendar at four hours a second", () => {
    const d = new MapDate();
    expect(d.text).toBe("15 April 1630, 10:24");
    d.advance(1);
    expect(d.text).toBe("15 April 1630, 14:24");
    d.advance(24 * 16 / 4);
    expect(d.month).toBe(5);
  });

  it("spawns merchants and hunters round the player, and no more than five", () => {
    const g = new EncounterGenerator();
    let made: MapEncounter | null = null;
    for (let i = 0; i < 400 && !made; i++) made = g.update(0.05, 0, 0, 0, []);
    expect(made).not.toBeNull();
    const distance = Math.hypot(made!.ship.x, made!.ship.z);
    expect(distance).toBeGreaterThanOrEqual(80); // enemyshipBrnDistMin and Max
    expect(distance).toBeLessThanOrEqual(130);
    const full = new EncounterGenerator();
    for (let i = 0; i < 400; i++) expect(full.update(0.05, 5, 0, 0, [])).toBeNull();
  });

  it("never puts a new ship on land, and sends none if there is no water near", () => {
    const land = (x: number) => x > 0; // everything to the east is island
    for (let i = 0; i < 300; i++) {
      const made = new EncounterGenerator().update(50, 0, 0, 0, [], Math.random, land);
      if (made) expect(made.ship.x).toBeLessThanOrEqual(0);
    }
    expect(new EncounterGenerator().update(50, 0, 0, 0, [], () => 0, () => true)).toBeNull();
  });

  it("turns the script's speed percent into kMaxSpeed", () => {
    expect(speedFromPercent(0)).toBe(1);
    expect(speedFromPercent(30)).toBeCloseTo(1.3);
    expect(speedFromPercent(-20)).toBeCloseTo(1 / 1.2);
  });

  it("runs other ships up to the same top speed as the player", () => {
    const s = new MapShip(0, 0, 0);
    for (let i = 0; i < 600; i++) s.steer(1 / 30, 0, 1);
    expect(s.speed).toBeGreaterThan(17); // the clamp is 20, and each step's drag lands under it
    expect(s.speed).toBeLessThanOrEqual(20);
  });

  it("never lets a ship go astern, even with its target dead behind", () => {
    const s = new MapShip(0, 0, 0);
    for (let i = 0; i < 300; i++) s.steer(1 / 30, 0, 1);
    let least = Infinity;
    const startYaw = s.yaw;
    for (let i = 0; i < 300; i++) {
      s.steer(1 / 30, 0, -1);
      least = Math.min(least, s.speed);
    }
    expect(least).toBeGreaterThanOrEqual(0);
    expect(Math.abs(s.yaw - startYaw)).toBeGreaterThan(1);
  });

  it("travels bow first on every heading", () => {
    for (const yaw of [0, 1, 2.5, -2]) {
      const s = new MapShip(0, 0, yaw);
      s.speed = 10;
      const b = { x: s.x, z: s.z };
      s.steer(1 / 30, Math.sin(yaw), Math.cos(yaw));
      expect((s.x - b.x) * Math.sin(s.yaw) + (s.z - b.z) * Math.cos(s.yaw)).toBeGreaterThan(0);
    }
  });

  const encounter = (ship: MapShip, kind: EncounterKind, goal: MapEncounter["goal"] = null): MapEncounter => ({ kind, ship, life: 100, goal, nation: 3, fadeIn: 0, fade: 1 });

  it("sends a hunter after the player", () => {
    const ship2 = new MapShip(100, 0, 0);
    const e = encounter(ship2, "follow");
    const player = new MapShip(0, 0, 0);
    const before = Math.hypot(ship2.x, ship2.z);
    for (let i = 0; i < 300; i++) steerEncounter(e, player, 1 / 30);
    expect(Math.hypot(ship2.x, ship2.z)).toBeLessThan(before);
  });

  it("only gives way to nearby ships in a world-map battle", () => {
    const player = new MapShip(0, -50, 0);
    const turn = (distance: number) => {
      const ship = new MapShip(0, 0, 0, () => 0);
      steerEncounter(encounter(ship, "warring"), player, 1 / 30, [new MapShip(distance, 0, 0)]);
      return ship.turn;
    };
    expect(turn(20)).toBeLessThan(0);
    expect(turn(36)).toBe(0);
  });

  // The map's bug: a three.js clone of a turned model reads as x and z of pi with y mirrored.
  it("draws a ship along its heading whatever model it was copied from", () => {
    const source = new THREE.Group();
    source.rotation.y = 2.5;
    const copy = source.clone();
    expect(Math.abs(copy.rotation.x)).toBeCloseTo(Math.PI); // what made setting only y wrong
    for (const yaw of [0, 1, 2.5, -2, 4]) {
      const ship = new MapShip(0, 0, yaw, () => 0);
      poseMapShip(copy, ship);
      copy.updateMatrix();
      const bow = new THREE.Vector3(0, 0, 1).applyMatrix4(copy.matrix);
      expect(bow.x).toBeCloseTo(Math.sin(yaw));
      expect(bow.z).toBeCloseTo(Math.cos(yaw));
    }
  });

  it("gives every nation a ship, and hunters only the player's enemies", () => {
    const merchants = new Set<number>();
    const hunters = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      merchants.add(rollNation("merchant"));
      hunters.add(rollNation("follow"));
    }
    expect([...merchants].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...hunters].sort()).toEqual([1, 3]);
  });

  it("takes a merchant round an island in its way, not over it", () => {
    const island: MapIsland = { id: "A", label: "A", x: 0, z: 0, radius: 100, centreX: 0, centreZ: 0, kRadius: 0.75 };
    const ship = new MapShip(0, -250, 0);
    const e = encounter(ship, "merchant", { x: 0, z: 250 });
    let nearest = Infinity;
    for (let i = 0; i < 1800 && Math.hypot(ship.x, ship.z - 250) > 30; i++) {
      steerEncounter(e, new MapShip(900, 900, 0), 1 / 30, [], [island]);
      nearest = Math.min(nearest, Math.hypot(ship.x, ship.z));
    }
    expect(nearest).toBeGreaterThan(Math.sqrt(0.75) * 100 * 0.8);
    expect(Math.hypot(ship.x, ship.z - 250)).toBeLessThan(100);
  });

  it("shows a ship only inside the script's view distances, and fades it out to go", () => {
    const e = encounter(new MapShip(0, 0, 0), "follow");
    expect(fadeEncounter(e, 3, 50, false)).toBeCloseTo(1);
    expect(fadeEncounter(e, 0, 90, false)).toBeCloseTo(0.5);
    expect(fadeEncounter(e, 0, 125, false)).toBe(0);
    expect(e.fade).toBe(1);
    fadeEncounter(e, 0.1, 141, false); // past enemyshipDistKill
    expect(e.fade).toBeLessThan(1);
    fadeEncounter(e, 3, 141, false);
    expect(e.fade).toBe(0);
  });
});

describe("ships running into each other", () => {
  const moving = (x: number, z: number, yaw: number, speed: number, weight = 1000) => {
    const helm = new Helm(STATS);
    helm.x = x;
    helm.z = z;
    helm.yaw = yaw;
    helm.speed = speed;
    return new Warship(helm, { ...TYPE, weight }, 1000, CANNON_12, 1, 1);
  };

  it("leaves ships alone until the hulls meet", () => {
    const a = moving(0, 0, 0, 10);
    const b = moving(0, TYPE.length * 2 + 1, 0, 0);
    expect(ramShips(a, b)).toBeNull();
    expect(a.hp).toBe(1000);
  });

  it("charges (1 - slide) x power x 20 between them, head on", () => {
    const a = moving(0, 0, 0, 10);
    const b = moving(0, TYPE.length * 2 - 1, Math.PI, 10);
    const touch = ramShips(a, b)!;
    expect(touch.power).toBeCloseTo(20);
    expect(touch.slide).toBeCloseTo(0);
    expect(a.hp).toBeCloseTo(1000 - 20 * 0.5 * 20);
    expect(b.hp).toBeCloseTo(a.hp);
  });

  it("does next to nothing on a glancing touch", () => {
    const a = moving(0, 0, 0, 10);
    const b = moving(TYPE.beam * 2 - 0.2, 0, 0.02, 0);
    expect(ramShips(a, b)!.slide).toBeGreaterThan(0.9);
    expect(a.hp).toBeGreaterThan(990);
  });

  it("hurts and moves the lighter ship more", () => {
    const small = moving(0, 0, 0, 10, 500);
    const large = moving(0, TYPE.length * 2 - 1, Math.PI, 0, 5000);
    ramShips(small, large);
    expect(1000 - small.hp).toBeGreaterThan((1000 - large.hp) * 4);
    expect(Math.abs(small.helm.z)).toBeGreaterThan(large.helm.z - (TYPE.length * 2 - 1));
  });

  it("parts the hulls and takes the way off them, so one blow is one blow", () => {
    const a = moving(0, 0, 0, 10);
    const b = moving(0, TYPE.length * 2 - 1, Math.PI, 0);
    ramShips(a, b);
    const after = a.hp;
    expect(a.helm.speed).toBeLessThan(10);
    expect(b.helm.z - a.helm.z).toBeGreaterThanOrEqual(TYPE.length * 2 - 1e-6);
    ramShips(a, b);
    expect(after - a.hp).toBeLessThan(1000 - after);
  });

  it("sinks a ship with no hull left", () => {
    const a = moving(0, 0, 0, 10);
    a.hp = 5;
    ramShips(a, moving(0, TYPE.length * 2 - 1, Math.PI, 10));
    expect(a.hp).toBe(0);
    expect(a.sinking).toBe(true);
  });

  it("spins a ship struck off its middle, either way by the side struck", () => {
    const swing = (x: number) => {
      const a = moving(0, 0, 0, 0);
      ramShips(a, moving(x, TYPE.length * 2 - 1, Math.PI, 10));
      return a.helm.rotate;
    };
    expect(swing(3)).not.toBe(0);
    expect(Math.sign(swing(3))).toBe(-Math.sign(swing(-3)));
  });
});

describe("the charges", () => {
  const GRAPES: Charge = { name: "Grapes", good: 1, speedV0: 0.5, hull: 1, rig: 1, crew: 1.5, ...CHARGE_RULES.grapes };
  const KNIPPELS: Charge = { name: "Knippels", good: 2, speedV0: 0.9, hull: 3, rig: 20, crew: 0.25, ...CHARGE_RULES.knippels };
  const BOMBS: Charge = { name: "Bombs", good: 3, speedV0: 0.8, hull: 15, rig: 5, crew: 0.5, ...CHARGE_RULES.bombs };
  const manned = (crew = 40, sp = 100) => new Warship(new Helm(STATS), TYPE, 500, CANNON_12, 1, 1, { crew, minCrew: 40, sp, maxSp: 100, defence: 0 });

  it("carries shorter with lighter loads", () => {
    expect(maxRange(CANNON_12, GRAPES)).toBeCloseTo(87.5, 0);
    expect(maxRange(CANNON_12, KNIPPELS)).toBeCloseTo(283.5, 0);
    expect(maxRange(CANNON_12, BOMBS)).toBeCloseTo(224, 0);
  });

  it("does each charge's own damage to the hull", () => {
    expect(manned().hit(CANNON_12, GRAPES, () => 0.5).damage).toBe(1);
    expect(manned().hit(CANNON_12, BOMBS, () => 0.5).damage).toBe(15);
  });

  it("scales hull damage by the cannon", () => {
    expect(manned().hit({ ...CANNON_12, multiply: 2 }, ROUND_SHOT, () => 0.5).damage).toBe(20);
  });

  it("never gives a serious boom with grapes or knippels", () => {
    expect(manned().hit(CANNON_12, GRAPES, () => 0).serious).toBe(false);
    expect(manned().hit(CANNON_12, KNIPPELS, () => 0).serious).toBe(false);
  });

  it("kills crew, most of all with grapes", () => {
    const s = manned();
    s.hit(CANNON_12, GRAPES, () => 0.5);
    expect(s.crew).toBeCloseTo(38.5);
  });

  it("never kills the last of the crew", () => {
    const s = manned(1);
    for (let i = 0; i < 20; i++) s.hit(CANNON_12, GRAPES, () => 0.5);
    expect(s.crew).toBeGreaterThanOrEqual(2);
  });

  it("slows the reload as the crew falls short", () => {
    expect(manned(40).reloadSeconds()).toBeCloseTo(11.4);
    expect(manned(10).reloadSeconds()).toBeCloseTo(11.4 * 4);
  });

  it("slows the ship as the sails go", () => {
    const s = manned();
    for (let i = 0; i < 2; i++) s.sailHit(KNIPPELS);
    expect(s.sp).toBe(60);
    expect(s.helm.rigging).toBeCloseTo(0.6);
  });

  it("reloads both sides for a new charge", () => {
    const s = manned();
    s.changeCharge(GRAPES);
    expect(s.ready(1)).toBe(false);
    expect(s.ready(-1)).toBe(false);
    expect(s.charge).toBe(GRAPES);
  });

  it("fires the new charge slower", () => {
    const s = manned();
    s.changeCharge(GRAPES);
    s.loaded[1] = 0;
    const [ball] = s.fire(1, 50, () => 0.5);
    expect(ball.speed).toBeCloseTo(CANNON_12.speed * 0.5);
    expect(ball.charge).toBe(GRAPES);
  });

  describe("fire", () => {
    const burning = (repair = 0) => {
      const s = new Warship(new Helm(STATS), { ...TYPE, rating: 6 }, 500, CANNON_12, 1, 1, { crew: 40, minCrew: 40, sp: 100, maxSp: 100, defence: 0, repair });
      s.firePlaces = [{ x: 0, y: 3, z: 0 }, { x: 0, y: 3, z: 10 }];
      return s;
    };

    it("takes the charge's chance: never with grapes", () => {
      expect(burning().inflame(0, 3, 0, GRAPES, () => 0)).toBe(false);
      expect(burning().inflame(0, 3, 0, BOMBS, () => 0.2)).toBe(true);
      expect(burning().inflame(0, 3, 0, BOMBS, () => 0.5)).toBe(false);
    });

    it("needs a fire place within four metres", () => {
      expect(burning().inflame(5, 3, 5, BOMBS, () => 0)).toBe(false);
    });

    it("lights the nearest place not already alight", () => {
      const s = burning();
      s.inflame(0, 3, 1, BOMBS, () => 0);
      expect(s.fires[0].place).toBe(0);
      expect(s.inflame(0, 3, 1, BOMBS, () => 0)).toBe(false); // the other one is out of reach
      s.inflame(0, 3, 9, BOMBS, () => 0);
      expect(s.fires[1].place).toBe(1);
    });

    it("burns longer with less Repair skill", () => {
      expect(burning(0).fireTime()).toBe(35);
      expect(burning(1).fireTime()).toBe(5);
    });

    it("eats the hull by ship class, then goes out", () => {
      const s = burning();
      s.fires.push({ place: 0, next: 0, left: 2 });
      s.burn(0.1, () => 0);
      expect(s.hp).toBe(499);
      for (let i = 0; i < 40; i++) s.burn(0.1, () => 0);
      expect(s.fires).toHaveLength(0);
      expect(s.hp).toBe(498);
    });

    it("can sink her", () => {
      const s = burning();
      s.hp = 0.5;
      s.fires.push({ place: 0, next: 0, left: 10 });
      s.burn(0.1, () => 0);
      expect(s.sinking).toBe(true);
    });

    it("turns a place in ship space to the world with the ship", () => {
      const s = burning();
      s.helm.x = 100;
      s.helm.yaw = Math.PI / 2;
      s.fires.push({ place: 1, next: 1, left: 1 });
      const [p] = s.burning();
      expect(p.x).toBeCloseTo(110);
      expect(p.z).toBeCloseTo(0);
    });
  });

  it("finds a ball in the rig only above the hull", () => {
    const s = manned();
    s.rigHeight = 30;
    s.rigWidth = 20;
    expect(s.inRigging(0, 20, 0)).toBe(true);
    expect(s.inRigging(0, 5, 0)).toBe(false);
    expect(s.inRigging(0, 40, 0)).toBe(false);
  });
});

describe("perks in a sea fight, as Ship_HullHitEvent and Ship_ApplyHullHitpoints use them", () => {
  const hitWith = (by: object, own: object = {}) => {
    const s = ship();
    s.perks = own;
    const before = s.hp;
    s.hit(CANNON_12, ROUND_SHOT, () => 0.99, by);
    return before - s.hp;
  };

  it("adds 15% for HullDamageUp and 30% for CannonProfessional", () => {
    const plain = hitWith({});
    expect(hitWith({ HullDamageUp: true }) / plain).toBeCloseTo(1.15);
    expect(hitWith({ CannonProfessional: true, HullDamageUp: true }) / plain).toBeCloseTo(1.3);
  });

  it("takes off 15%, 25% or 40% for the defender's BattleState and defence", () => {
    const plain = hitWith({});
    expect(hitWith({}, { BasicBattleState: true }) / plain).toBeCloseTo(0.85);
    expect(hitWith({}, { AdvancedBattleState: true }) / plain).toBeCloseTo(0.75);
    expect(hitWith({}, { ShipDefenseProfessional: true }) / plain).toBeCloseTo(0.6);
  });

  it("lets CriticalShoot make a serious hit, and ShipDefenseProfessional stop it", () => {
    const s = ship();
    expect(s.hit(CANNON_12, ROUND_SHOT, () => 0.01, { CriticalShoot: true }).serious).toBe(true);
    s.perks = { ShipDefenseProfessional: true };
    expect(s.hit(CANNON_12, ROUND_SHOT, () => 0.01, { CriticalShoot: true }).serious).toBe(false);
  });
});

describe("ShipSpeedUp and SailingProfessional", () => {
  it("raise the speed she reaches by their factors", () => {
    const run = (bonus: number) => {
      const h = new Helm(STATS);
      h.sail = 1;
      h.speedBonus = bonus;
      for (let i = 0; i < 2000; i++) h.step(0.05, 0, { angle: 0, speed: 10 } as never);
      return h.speed;
    };
    expect(run(1.15 * 1.2) / run(1)).toBeCloseTo(1.38, 1);
  });
});

describe("the gunnery perks, as AICannon.c has them", () => {
  it("FastReload takes a fifth off the reload, and ImmediateReload half while it runs", () => {
    const s = ship();
    const plain = s.reloadSeconds();
    s.perks = { FastReload: true };
    expect(s.reloadSeconds() / plain).toBeCloseTo(0.8);
    s.perks = { FastReload: true, ImmediateReload: true };
    expect(s.reloadSeconds() / plain).toBeCloseTo(0.4);
  });

  it("LongRangeShoot sends the ball faster and further, and the gunners aim for it", () => {
    const s = ship();
    const plain = maxRange(s.gun, s.shot);
    s.perks = { LongRangeShoot: true };
    expect(maxRange(s.gun, s.shot)).toBeGreaterThan(plain * 1.2);
    const [ball] = s.fire(1, 300, () => 0.5);
    expect(ball.speed).toBeCloseTo(s.gun.speed * 1.15, 0);
  });
});

describe("the bow and stern guns", () => {
  const gun = (x: number, z: number, y = 2) => ({ x, y, z });
  const armed = (x = 0, z = 0, yaw = 0) => {
    const s = ship(x, z, yaw);
    s.guns = { [-1]: [gun(-3, 0), gun(-3, 4)], 1: [gun(3, 0), gun(3, 4)], bow: [gun(-1, 8), gun(1, 8)], stern: [gun(-1, -9, 5), gun(0, -9, 5), gun(1, -9, 5)] };
    return s;
  };

  it("are there and loaded only when the model has them", () => {
    expect(ship().chargeRatio("bow")).toBe(0);
    expect(ship().ready("bow")).toBe(false);
    expect(armed().chargeRatio("bow")).toBe(1);
    expect(armed().ready("stern")).toBe(true);
  });

  it("fire from their own places, ahead and astern", () => {
    const s = armed(10, 20, Math.PI / 2); // sailing along x
    const ahead = s.fire("bow", 100, steady);
    expect(ahead).toHaveLength(2);
    for (const b of ahead) {
      expect(b.x).toBeCloseTo(18);
      expect(Math.sin(b.yaw)).toBeCloseTo(1);
    }
    const astern = s.fire("stern", 100, steady);
    expect(astern).toHaveLength(3);
    for (const b of astern) expect(Math.sin(b.yaw)).toBeCloseTo(-1);
  });

  it("reload apart from the broadsides", () => {
    const s = armed();
    s.fire("bow", 100, steady);
    expect([s.ready("bow"), s.ready("stern"), s.ready(1), s.ready(-1)]).toEqual([false, true, true, true]);
    expect(s.chargeRatio("bow")).toBe(0);
    s.reloading(s.reloadSeconds() / 2);
    expect(s.chargeRatio("bow")).toBeCloseTo(0.5);
    s.reloading(s.reloadSeconds());
    expect(s.ready("bow")).toBe(true);
  });

  it("bear 15 degrees either side, broadsides 40, with gaps between", () => {
    const s = armed();
    const at = (degrees: number) => s.bears((degrees * Math.PI) / 180)?.side ?? null;
    expect([0, 14, -14, 20, 49].map(at)).toEqual(["bow", "bow", "bow", null, null]);
    expect([51, 90, 129, 131].map(at)).toEqual([1, 1, 1, null]);
    expect([170, 180, -170, -90].map(at)).toEqual(["stern", "stern", "stern", -1]);
  });

  it("train no farther than their sector, and a high gun still comes down on the hull", () => {
    expect(armed().fire("bow", 100, steady, 1)[0].yaw).toBeCloseTo((15 * Math.PI) / 180);
    const [ball] = armed().fire("stern", 150, steady);
    while (ball.z > -159) ball.step(0.01);
    expect(ball.y).toBeGreaterThan(0);
    expect(ball.y).toBeLessThan(5);
  });

  it("are used by a captain chasing, and by one fleeing", () => {
    expect(fightOrders(armed(), armed(0, 250)).fire).toBe("bow");
    expect(fleeOrders(armed(), armed(0, -200)).fire).toBe("stern");
    expect(fightOrders(armed(), armed(0, 2000)).fire).toBeNull();
  });

  it("empty with the rest for a new charge", () => {
    const s = armed();
    s.changeCharge({ ...ROUND_SHOT });
    expect(s.loaded.every((t) => t > 0)).toBe(true);
    s.loadAll();
    expect(s.ready("bow")).toBe(true);
  });
});

describe("the sea abilities", () => {
  const has = (...perks: string[]) => rigDamageFactor((p) => perks.includes(p));

  it("SailsDamageUp tears a sixth more or so, and CannonProfessional takes its place", () => {
    expect(has()).toBe(1);
    expect(has("SailsDamageUp")).toBeCloseTo(1.15);
    expect(has("SailsDamageUp", "CannonProfessional")).toBeCloseTo(1.3);
    const s = ship();
    const before = s.sp;
    s.sailHit(ROUND_SHOT, { rig: 1.15 });
    expect(before - s.sp).toBeCloseTo(ROUND_SHOT.rig * 1.15);
  });

  it("keeps the shipped slip: the shooter's own defence perks spare the other's sails", () => {
    expect(has("BasicBattleState")).toBeCloseTo(0.85);
    expect(has("SailsDamageUp", "ShipDefenseProfessional")).toBeCloseTo(1.15 * 0.6);
  });

  it("a fire-ship lights up nearer a small ship than a great one", () => {
    expect(branderDistance({ ...TYPE, rating: 7 })).toBe(30);
    expect(branderDistance({ ...TYPE, rating: 1 })).toBe(270);
  });

  it("a fire-ship goes down and takes with her whoever is near, less with distance", () => {
    const big = (x: number) => {
      const h = new Helm(STATS);
      h.x = x;
      return new Warship(h, { ...TYPE, rating: 6, hp: 5000 }, 5000, CANNON_12, 1, 1);
    };
    const [fire, close, far, away] = [big(0), big(10), big(90), big(200)]; // reach: 2.5 x 70
    expect(detonate(fire, [fire, close, far, away])).toEqual([close, far]);
    expect(fire.sinking).toBe(true);
    expect(close.hp).toBeCloseTo(3000);
    expect(far.hp).toBeCloseTo(5000 - 2000 * (1 - 80 / 165));
    expect(away.hp).toBe(5000);
  });

  it("the defence perks help against a blast too", () => {
    const s = ship();
    s.perks = { ShipDefenseProfessional: true };
    s.strain(100);
    expect(s.hp).toBeCloseTo(440);
  });
});

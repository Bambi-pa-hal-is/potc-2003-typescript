/**
 * A ship under way, from SHIP::Move and ApplyStrength in ship.dll, Ship_UpdateParameters in AIShip.c
 * and SAILONE's speed rule in rigging.dll.
 */

export const WIND_NORMAL_POWER = 20;
export const KNOTS_TO_METRES = 1853 / 3600;
export const MASS_INERTIA = 0.1; // State.fMassInertia
const MIN_SAIL_SPEED = 0.1;
const SAIL_RATE = 0.4; // how fast canvas is set or furled, per second

export interface ShipStats {
  speedRate: number;
  turnRate: number;
  capacity: number;
  speedDependWeight: number;
  turnDependWeight: number;
  turnDependSpeed: number;
  accelY: number;
  brakeY: number;
  accelZ: number;
  brakeZ: number;
}

export interface Wind {
  /** Radians, the way the wind blows, as ship yaw measures. */
  angle: number;
  speed: number;
}

/** Whr_OnWindChange: the wind some seconds after the weather was made, a little stronger or weaker and to either side. */
export function waveringWind(base: Wind, t: number): Wind {
  const sway = Math.sin(t) + Math.sin(0.2 * t) + Math.sin(Math.PI + 0.8 * t) + Math.cos(1.5 * t);
  return { angle: base.angle + 0.02 * sway, speed: base.speed * (1 + (0.1 / 6) * sway) };
}

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Bring2Range in the scripts. */
export const bring2Range = (a: number, b: number, from: number, to: number, v: number) =>
  a + (b - a) * clamp01((v - from) / (to - from));

/** rigging.ini: min, xdep, zdep. */
const SQUARE = [0.4, 0.1, 0.6];
const TRIANGLE = [0.2, 0.6, 0.8];

/**
 * SAILONE's speed rule: how much of a sail's power this wind gives on this heading. Dead astern is
 * strongest, the beam is good for fore and aft sails, and a head wind leaves only the minimum.
 */
export function sailForce(yaw: number, wind: Wind, squareShare = 0.8): number {
  const d = wind.angle - yaw;
  const along = Math.cos(d); // +1 behind the ship
  const across = Math.sin(d);
  const z = Math.min(1, along * 0.5 + 0.5);
  const x = across < 0 ? (z - 1) * across : (1 - z) * across;
  const of = (p: number[]) => p[0] + x * p[1] + z * p[2];
  return Math.min(1, of(SQUARE) * squareShare + of(TRIANGLE) * (1 - squareShare));
}

export function maxSpeedZ(s: ShipStats, wind: Wind, load: number): number {
  const k = clamp01(1 - s.speedDependWeight * clamp01(load / s.capacity));
  return s.speedRate * (wind.speed / WIND_NORMAL_POWER) * k;
}

/** Turn rate in radians per second, as the script works it out. */
export function maxSpeedY(s: ShipStats, load: number, sailing: number, sail: number, speed: number, people = 1): number {
  const fromWeight = clamp01(1 - s.turnDependWeight * clamp01(load / s.capacity));
  const fromSpeed = 1 - s.turnDependSpeed * (1 - clamp01(speed / s.speedRate));
  const fromSkill = bring2Range(0.2, 1, 0, 2, (2 * sailing) / 10);
  const fromSail = [0.3, 1, 0.6][Math.trunc(sail * 2)] ?? 1;
  const result = bring2Range(0.2, 0.85, 0.00001, 1, fromWeight * fromSpeed * fromSkill * people * fromSail);
  return (result * s.turnRate) / 444.444;
}

/** The player sets 0, 0.5 or 1. AIShipSpeedController gives anything between. */
export type SailOrder = number;

export class Helm {
  x = 0;
  z = 0;
  yaw = 0;
  /** Knots. */
  speed = 0;
  /** Radians per second. */
  rotate = 0;
  /** The order given: furled, half or full sail. */
  sail: SailOrder = 0;
  /** How much canvas is actually out, 0..1. */
  deployed = 0;
  /** Her keel is on a shoal, which costs hull but does not hold her. */
  aground = false;
  /** What is left of the sails, 0..1. GetSailSpeed in sail.cpp takes holes off each sail's speed one for one. */
  rigging = 1;
  /** fTRFromPeople: a short crew turns her slowly. */
  people = 1;
  /** Ship_UpdateParameters' fSpeedPerk and fTurnPerk: ShipSpeedUp, ShipTurnRateUp and SailingProfessional. */
  speedBonus = 1;
  turnBonus = 1;

  constructor(
    readonly stats: ShipStats,
    readonly load = 0,
    readonly sailing = 1,
    readonly squareShare = 0.8,
  ) {}

  /** W and S move the sail order a step, as Ship_SailUp and Ship_SailDown. */
  sailUp(): void {
    this.sail = this.sail === 0 ? 0.5 : 1;
  }

  sailDown(): void {
    this.sail = this.sail === 1 ? 0.5 : 0;
  }

  /** rudder: -1 port, 1 starboard, 0 amidships. */
  step(dt: number, rudder: number, wind: Wind): void {
    const { stats } = this;
    const change = SAIL_RATE * dt;
    this.deployed += Math.max(-change, Math.min(change, this.sail - this.deployed));

    let drive = sailForce(this.yaw, wind, this.squareShare) * this.deployed * this.rigging;
    if (this.sail > 0 && drive < MIN_SAIL_SPEED) drive = MIN_SAIL_SPEED;
    const wanted = drive * maxSpeedZ(stats, wind, this.load) * this.speedBonus;
    const k = dt * MASS_INERTIA;
    if (wanted > 0) this.speed += k * (wanted - this.speed) * stats.accelZ;
    else this.speed += k * -this.speed * stats.brakeZ;

    const turn = rudder * maxSpeedY(stats, this.load, this.sailing, this.sail, this.speed, this.people) * this.turnBonus;
    if (turn !== 0) this.rotate += k * (turn - this.rotate) * stats.accelY;
    else this.rotate += k * -this.rotate * stats.brakeY;

    const metres = this.speed * KNOTS_TO_METRES * dt;
    this.x += metres * Math.sin(this.yaw);
    this.z += metres * Math.cos(this.yaw);
    this.yaw += this.rotate * dt;
  }
}

/** Ship_UpdateParameters in a storm, once a second: side-on to the wind costs four times what end-on does. */
export function stormHullDamage(hull: number, yaw: number, wind: Wind): number {
  const side = 1 - Math.abs(Math.cos(wind.angle - yaw));
  return bring2Range(0.25, 1, 0, 1, side) * (hull / 100) * 1.1;
}

/** The same second's MakeSailDmg: a full rig loses up to 1.1% of her sails, half sail 0.55% and bare poles 0.15%. */
export function stormSailDamage(sails: number, yaw: number, wind: Wind, order: SailOrder): number {
  const side = 1 - Math.abs(Math.cos(wind.angle - yaw));
  return bring2Range(0.25, 1, 0, 1, side) * (sails / 100) * (order === 1 ? 1.1 : order === 0.5 ? 0.55 : 0.15);
}

/** The storm's shove on the helm, from arCharShip.Impulse.Rotate: at most 0.07 either way. */
export function stormShove(rotate: number, random: () => number = Math.random): number {
  return Math.max(-0.07, Math.min(0.07, rotate + (random() * 0.08 - 0.04)));
}

import { bring2Range, Helm, type ShipStats, type Wind } from "./sailing";

/** Cannon fire and a fighting ship, from AIBalls and AICannon in sea_ai.dll and AIBalls.c, AICannon.c, AIShip.c. */

const GRAVITY = 9.81;
const DISPERSION_DIR = (10 * Math.PI) / 180; // fTempDispersionY
const DISPERSION_ANG = (5 * Math.PI) / 180; // fTempDispersionX

export interface Gun {
  /** rCannon.SpeedV0 x ball SpeedV0, in m/s. */
  speed: number;
  /** Largest elevation, FireAngMax. */
  maxAngle: number;
  reload: number;
  /** rCannon.DamageMultiply. */
  multiply: number;
}

/** A charge, from Goods[] in initGoods.c and the switch in Ship_HullHitEvent. */
export interface Charge {
  name: string;
  /** Index into Goods[]. */
  good: number;
  speedV0: number;
  hull: number;
  rig: number;
  crew: number;
  /** Chance of a serious boom: rand(35) == 17 for round shot. Grapes and knippels never do. */
  serious: number;
  /** Chance of starting a fire: rand(30) == 15 for round shot, rand(2) == 1 for bombs. */
  inflame: number;
  sound: string;
}

export const ROUND_SHOT: Charge = { name: "Balls", good: 0, speedV0: 1, hull: 10, rig: 5, crew: 0.25, serious: 1 / 36, inflame: 1 / 31, sound: "ball2bort" };

/** The rules Ship_HullHitEvent keeps per ball type. */
export const CHARGE_RULES: Record<string, { serious: number; inflame: number; sound: string }> = {
  balls: { serious: 1 / 36, inflame: 1 / 31, sound: "ball2bort" },
  grapes: { serious: 0, inflame: 0, sound: "grapes2bort" },
  knippels: { serious: 0, inflame: 0, sound: "knippel2bort" },
  bombs: { serious: 1 / 21, inflame: 1 / 3, sound: "bomb2bort" },
};

/** Ship_HullHitEvent: a ball only lights a fire place within this of where it struck. */
const FIRE_REACH = 4;

/** One burning fire place. */
export interface Fire {
  place: number;
  /** Seconds until the next Ship_FireDamage, starting with the iRandStartTime before the first. */
  next: number;
  /** fTotalFireTime: how much longer it burns. */
  left: number;
}

/** AIBalls.SpeedMultiply: the engine runs a ball's clock three times faster than the game's. */
export const BALL_TIME_SCALE = 3;

/** A 12 pounder with round shot: fire range 350 m at FireAngMax 0.6. */
export const CANNON_12: Gun = {
  speed: Math.sqrt((350 * GRAVITY) / Math.sin(1.2)),
  maxAngle: 0.6,
  reload: 12,
  multiply: 1,
};

/** Cannon_GetRechargeTime, for a full crew. cannons is the skill, 0..10. */
export function reloadTime(gun: Gun, cannons: number): number {
  return gun.reload - (cannons / 10) * (gun.reload / 2);
}

/** The elevation that drops a ball at this distance on level water. */
export function aimAngle(gun: Gun, distance: number, charge: Charge = ROUND_SHOT): number {
  const speed = gun.speed * charge.speedV0;
  const s = (distance * GRAVITY) / (speed * speed);
  return Math.min(gun.maxAngle, 0.5 * Math.asin(Math.min(1, s)));
}

/** Cannon_RecalculateParameters: lighter loads leave slower, so the range goes with the square. */
export function maxRange(gun: Gun, charge: Charge = ROUND_SHOT): number {
  const speed = gun.speed * charge.speedV0;
  return (speed * speed * Math.sin(gun.maxAngle * 2)) / GRAVITY;
}

export class Ball {
  x: number;
  y: number;
  z: number;
  time = 0;
  /** The ship whose sails it has gone through: a ball tears canvas and flies on. */
  holed: Warship | null = null;
  private readonly cos: number;
  private readonly sin: number;

  constructor(
    readonly fromX: number,
    readonly fromY: number,
    readonly fromZ: number,
    readonly yaw: number,
    readonly angle: number,
    readonly speed: number,
    readonly owner: Warship,
    readonly charge: Charge = ROUND_SHOT,
  ) {
    this.x = fromX;
    this.y = fromY;
    this.z = fromZ;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
  }

  step(dt: number): void {
    this.time += dt;
    const out = this.speed * this.time * this.cos;
    this.y = this.fromY + this.speed * this.time * this.sin - (GRAVITY * this.time * this.time) / 2;
    this.x = this.fromX + Math.sin(this.yaw) * out;
    this.z = this.fromZ + Math.cos(this.yaw) * out;
  }
}

/** Ship.Cannons.Borts: cannonl, cannonr, cannonf and cannonb. */
export type Side = -1 | 1 | "bow" | "stern"; // port, starboard, and the chasers

/** ShipsTypes[].Cannons.Borts of Ships_init.c: where each battery points off the bow, and half its FireZone. */
const BATTERIES: Record<Side, { slot: 0 | 1 | 2 | 3; dir: number; half: number }> = {
  [-1]: { slot: 0, dir: -Math.PI / 2, half: (40 * Math.PI) / 180 },
  [1]: { slot: 1, dir: Math.PI / 2, half: (40 * Math.PI) / 180 },
  bow: { slot: 2, dir: 0, half: (15 * Math.PI) / 180 },
  stern: { slot: 3, dir: Math.PI, half: (15 * Math.PI) / 180 },
};
export const SIDES: readonly Side[] = [-1, 1, "bow", "stern"];

/** A gun in ship space: x across, y up, z along. */
export interface GunPlace { x: number; y: number; z: number }
export type GunPlaces = Record<Side, GunPlace[]>;

export interface ShipClass {
  model: string;
  stats: ShipStats;
  hp: number;
  /** Cannons on each broadside. */
  broadside: number;
  length: number;
  beam: number;
  /** ShipsTypes[].Weight, which shares out a collision. */
  weight?: number;
  /** ShipsTypes[].Class: 1 is the largest. */
  rating?: number;
  /** Index into ShipsTypes. */
  typeIndex?: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Ship_UpdatePerks' TmpPerks that change a fight: the captain's, as CheckOfficersPerk finds them. */
export interface SeaPerks {
  HullDamageUp?: boolean;
  CannonProfessional?: boolean;
  CriticalShoot?: boolean;
  CrewDamageUp?: boolean;
  BasicBattleState?: boolean;
  AdvancedBattleState?: boolean;
  ShipDefenseProfessional?: boolean;
  /** Cannon_GetRechargeTime: FastReload takes a fifth off, ImmediateReload while it runs half. */
  FastReload?: boolean;
  ImmediateReload?: boolean;
  /** Cannon_RecalculateParameters: SpeedV0 a sixth and a bit faster, and so further. */
  LongRangeShoot?: boolean;
  /** Ship_UpdateParameters: four tenths off what a storm does to the hull and sails. */
  StormProfessional?: boolean;
  /** What her balls do to sails, from rigDamageFactor. */
  rig?: number;
}

/**
 * GetRigDamage's perks. It asks for the captain's own, not an officer's, and it takes the defence perks from the ship
 * that fires, not the one that is hit: a slip in BattleInterface.c that the shipped game plays with.
 */
export function rigDamageFactor(on: (perk: string) => boolean): number {
  const plus = on("CannonProfessional") ? 1.3 : on("SailsDamageUp") ? 1.15 : 1;
  const minus = on("ShipDefenseProfessional") ? 0.6 : on("AdvancedBattleState") ? 0.75 : on("BasicBattleState") ? 0.85 : 1;
  return plus * minus;
}

export class Warship {
  /** The captain's fighting perks. */
  perks: SeaPerks = {};
  /** Developer aid, not in the original: nothing lowers her hull, sails or crew, and she cannot sink. */
  invulnerable = false;
  private hull = 0;
  private sails = 0;
  private men = 0;
  private goingDown = false;
  get hp(): number {
    return this.hull;
  }
  set hp(v: number) {
    this.hull = this.invulnerable ? Math.max(v, this.hull) : v;
  }
  get sinking(): boolean {
    return this.goingDown;
  }
  set sinking(v: boolean) {
    this.goingDown = v && !this.invulnerable;
  }
  /** Seconds until each battery can fire: port, starboard, bow, stern. */
  readonly loaded: [number, number, number, number] = [0, 0, 0, 0];
  /** The model's cannonl, cannonr, cannonf and cannonb locators, which are the guns she has. Without them, only broadsides. */
  guns: GunPlaces | null = null;
  charge: Charge = ROUND_SHOT;
  /** Ship.Crew.Quantity. Kept as a float, as Ship_ApplyCrewHitpoints does. */
  get crew(): number {
    return this.men;
  }
  set crew(v: number) {
    this.men = this.invulnerable ? Math.max(v, this.men) : v;
  }
  /** Ship.SP. */
  get sp(): number {
    return this.sails;
  }
  set sp(v: number) {
    this.sails = this.invulnerable ? Math.max(v, this.sails) : v;
  }
  /** The model's height above the waterline: balls this high go through the rig. */
  rigHeight = 0;
  /** The model's width: square sails reach well past the hull. */
  rigWidth = 0;
  /** The "fireplace" labels, in ship space: x across, y up, z along. */
  firePlaces: { x: number; y: number; z: number }[] = [];
  readonly fires: Fire[] = [];

  constructor(
    readonly helm: Helm,
    readonly type: ShipClass,
    hp: number,
    readonly gun: Gun,
    readonly accuracy: number,
    readonly cannons: number,
    readonly fit: { crew: number; maxCrew?: number; minCrew: number; sp: number; maxSp: number; defence: number; repair?: number } = { crew: 100, minCrew: 100, sp: 100, maxSp: 100, defence: 0 },
  ) {
    this.hp = hp;
    this.crew = fit.crew;
    this.sp = fit.sp;
    this.applyFit();
  }

  /** Crew.MinRatio: a quarter of the minimum crew can barely work the ship. */
  get crewRatio(): number {
    return bring2Range(0, 1, this.fit.minCrew * 0.25, this.fit.minCrew, this.crew);
  }

  private applyFit(): void {
    this.helm.rigging = this.fit.maxSp > 0 ? this.sp / this.fit.maxSp : 1;
    this.helm.people = bring2Range(0.2, 1, 0, 1, this.crewRatio);
  }

  /** Ship_ChangeCharge: AI_MESSAGE_CANNON_RELOAD empties the guns, and every battery loads the new charge. */
  changeCharge(charge: Charge): void {
    this.charge = charge;
    this.loaded.fill(this.reloadSeconds());
  }

  /** Cannon_GetRechargeTime: up to four times as long with too few hands. */
  /** The charge as it leaves the gun: LongRangeShoot's faster ball is aimed and ranged for. */
  get shot(): Charge {
    return this.perks.LongRangeShoot ? { ...this.charge, speedV0: this.charge.speedV0 * 1.15 } : this.charge;
  }

  reloadSeconds(): number {
    const perk = (this.perks.FastReload ? 0.8 : 1) * (this.perks.ImmediateReload ? 0.5 : 1);
    return reloadTime(this.gun, this.cannons) * (4 + (1 - 4) * this.crewRatio) * perk;
  }

  /** Ship_ApplyCrewHitpoints: the Defence skill takes up to 80% off. */
  private loseCrew(amount: number): void {
    const after = this.crew - amount * bring2Range(1, 0.2, 0, 1, this.fit.defence);
    this.crew = Math.max(after, this.fit.minCrew * 0.05, 1);
    this.applyFit();
  }

  /** ProcessSailDamage: GetRigDamage is the ball's DamageRig and the shooter's perks. Cannon size does not come into it. */
  sailHit(charge: Charge, by: SeaPerks = {}): void {
    this.tearSails(charge.rig * (by.rig ?? 1));
  }

  tearSails(amount: number): void {
    this.sp = Math.max(0, this.sp - amount);
    this.applyFit();
  }

  /** How many guns a battery has. */
  gunCount(side: Side): number {
    if (!this.type.broadside) return 0; // CannonsQuantity is none
    if (this.guns) return this.guns[side].length;
    return typeof side === "number" ? this.type.broadside : 0;
  }

  ready(side: Side): boolean {
    return !this.sinking && this.gunCount(side) > 0 && this.loaded[BATTERIES[side].slot] <= 0;
  }

  /** ChargeRatio, which the battle interface shows: 1 is loaded, and a battery with no guns never is. */
  chargeRatio(side: Side): number {
    if (!this.gunCount(side)) return 0;
    return 1 - Math.min(1, this.loaded[BATTERIES[side].slot] / this.reloadSeconds());
  }

  reloading(dt: number): void {
    this.loaded.forEach((t, i) => (this.loaded[i] = Math.max(0, t - dt)));
  }

  /** Every gun ready at once: ImmediateReload. */
  loadAll(): void {
    this.loaded.fill(0);
  }

  /**
   * sea_ai.dll's test of a battery against a heading: which one's FireZone it falls in, and how far off that battery's
   * line it is, clockwise. Null in the gaps between them.
   */
  bears(yaw: number): { side: Side; turn: number } | null {
    for (const side of SIDES) {
      const { dir, half } = BATTERIES[side];
      const turn = wrap(yaw - this.helm.yaw - dir);
      if (this.gunCount(side) && Math.abs(turn) <= half) return { side, turn };
    }
    return null;
  }

  /** A whole battery, each ball with Ball_AddBall's scatter. turn trains the guns off their line, within the FireZone. */
  fire(side: Side, distance: number, random: () => number = Math.random, turn = 0): Ball[] {
    const { helm, type, gun } = this;
    const battery = BATTERIES[side];
    const trained = Math.max(-battery.half, Math.min(battery.half, turn));
    const count = this.gunCount(side);
    const out: Ball[] = [];
    const fromSkill = 1.2 - this.accuracy / 10;
    const spread = bring2Range(0.5, 1.2, 0.2, 1.2, fromSkill);
    const shot = this.shot;
    const aim = aimAngle(gun, distance, shot);
    const flight = gun.speed * shot.speedV0;
    const fx = Math.sin(helm.yaw);
    const fz = Math.cos(helm.yaw);
    for (let i = 0; i < count; i++) {
      const place = this.guns?.[side][i] ?? { x: Number(side) * type.beam, y: GUN_HEIGHT, z: ((i + 0.5) / count - 0.5) * type.length * 1.3 };
      const x = helm.x + fx * place.z + fz * place.x;
      const z = helm.z + fz * place.z - fx * place.x;
      const yaw = helm.yaw + battery.dir + trained + spread * DISPERSION_DIR * (random() - 0.5);
      const speed = flight + fromSkill * (10 * DISPERSION_DIR) * (random() - 0.5);
      // A gun on a high deck points down by its extra height, so its ball still comes to the hull aimed at.
      const drop = Math.atan2(place.y - GUN_HEIGHT, Math.max(distance, 1));
      const angle = aim - drop + fromSkill * DISPERSION_ANG * (random() - 0.5);
      out.push(new Ball(x, place.y, z, yaw, angle, speed, this, this.charge));
    }
    this.loaded[battery.slot] = this.reloadSeconds();
    return out;
  }

  /** Whether a point is inside the hull. */
  contains(x: number, y: number, z: number): boolean {
    const { helm, type } = this;
    if (y > 8 || y < -1) return false;
    const dx = x - helm.x;
    const dz = z - helm.z;
    const along = dx * Math.sin(helm.yaw) + dz * Math.cos(helm.yaw);
    const across = dx * Math.cos(helm.yaw) - dz * Math.sin(helm.yaw);
    return Math.abs(along) < type.length && Math.abs(across) < type.beam;
  }

  /** Ship_GetTotalFireTime: 5 seconds for a full Repair skill, 35 for none. */
  fireTime(): number {
    return 5 + 3 * (10 - Math.trunc((this.fit.repair ?? 0) * 10));
  }

  /**
   * Ship_HullHitEvent's bInflame. ship.dll measures to the nearest fire place not already alight, so a
   * hit next to a burning one lights nothing new unless another is in reach.
   */
  inflame(x: number, y: number, z: number, charge: Charge, random: () => number = Math.random): boolean {
    if (random() >= charge.inflame) return false;
    const { helm } = this;
    const dx = x - helm.x;
    const dz = z - helm.z;
    const across = dx * Math.cos(helm.yaw) - dz * Math.sin(helm.yaw);
    const along = dx * Math.sin(helm.yaw) + dz * Math.cos(helm.yaw);
    let best = -1;
    let bestDistance = Infinity;
    this.firePlaces.forEach((p, i) => {
      if (this.fires.some((f) => f.place === i)) return;
      const d = Math.hypot(p.x - across, p.y - y, p.z - along);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    });
    if (best < 0 || bestDistance >= FIRE_REACH) return false;
    this.fires.push({ place: best, next: random(), left: this.fireTime() });
    return true;
  }

  /** Ship_FireDamage for each fire: a class's worth of hull every second to second and a half. */
  burn(dt: number, random: () => number = Math.random): void {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const fire = this.fires[i];
      fire.next -= dt;
      if (fire.next > 0) continue;
      this.hp = Math.max(0, this.hp - (8 - (this.type.rating ?? 6)) * (0.5 + random() * 0.5));
      const wait = 1 + random() * 0.5;
      fire.left -= wait;
      fire.next = wait;
      if (fire.left <= 0) this.fires.splice(i, 1);
    }
    if (this.hp <= 0) {
      this.sinking = true;
      this.fires.length = 0;
    }
  }

  /** Where each fire is in the world, with y above the ship's waterline. */
  burning(): { x: number; y: number; z: number }[] {
    const { helm } = this;
    const fx = Math.sin(helm.yaw);
    const fz = Math.cos(helm.yaw);
    return this.fires.map((f) => {
      const p = this.firePlaces[f.place];
      return { x: helm.x + fz * p.x + fx * p.z, y: p.y, z: helm.z - fx * p.x + fz * p.z };
    });
  }

  /** Whether a point is up in the rig, over the hull. */
  inRigging(x: number, y: number, z: number): boolean {
    const { helm, type } = this;
    if (y <= 8 || y > this.rigHeight) return false;
    const dx = x - helm.x;
    const dz = z - helm.z;
    const along = dx * Math.sin(helm.yaw) + dz * Math.cos(helm.yaw);
    const across = dx * Math.cos(helm.yaw) - dz * Math.sin(helm.yaw);
    return Math.abs(along) < type.length && Math.abs(across) < this.rigWidth / 2;
  }

  /** Ship_ApplyHullHitpoints' fMinus: what our BattleState or defence perk takes off. */
  private get hullDefence(): number {
    return this.perks.ShipDefenseProfessional ? 0.4 : this.perks.AdvancedBattleState ? 0.25 : this.perks.BasicBattleState ? 0.15 : 0;
  }

  /** Ship_ApplyHullHitpoints for a storm or a blast, with no gun behind it. */
  strain(amount: number): void {
    this.hp = Math.max(0, this.hp - amount * (1 - this.hullDefence));
    if (this.hp <= 0) this.sinking = true;
  }

  /** Ship_HullHitEvent: a serious boom does four to six times the damage and doubles the crew hurt. */
  hit(gun: Gun, charge: Charge = ROUND_SHOT, random: () => number = Math.random, by: SeaPerks = {}): { damage: number; serious: boolean } {
    // Ship_HullHitEvent: CriticalShoot adds one in twenty, CannonProfessional one in ten, and ShipDefenseProfessional
    // takes them all away.
    let serious = (!!by.CriticalShoot && random() < 1 / 20) || (!!by.CannonProfessional && random() < 1 / 10);
    serious = random() < charge.serious || serious;
    if (this.perks.ShipDefenseProfessional) serious = false;
    // Ship_ApplyHullHitpoints: the shooter's HullDamageUp or CannonProfessional, and our BattleState or defence.
    const plus = by.CannonProfessional ? 0.3 : by.HullDamageUp ? 0.15 : 0;
    const minus = this.hullDefence;
    const damage = gun.multiply * charge.hull * (serious ? 4 + random() * 2 : 1) * (1 + plus - minus);
    this.hp = Math.max(0, this.hp - damage);
    if (this.hp <= 0) this.sinking = true;
    const crew = charge.crew * gun.multiply * (by.CrewDamageUp ? 1.15 : 1) * (serious ? 2 : 1);
    if (serious) this.loseCrew(crew * 1.5);
    this.loseCrew(crew);
    return { damage, serious };
  }

  /** Which broadside faces a point, and how far off its line it is. */
  bearing(x: number, z: number): { side: -1 | 1; off: number; distance: number } {
    const { helm } = this;
    const to = Math.atan2(x - helm.x, z - helm.z);
    const relative = wrap(to - helm.yaw);
    const side = relative < 0 ? -1 : 1;
    return { side, off: Math.abs(wrap(relative - (side * Math.PI) / 2)), distance: Math.hypot(x - helm.x, z - helm.z) };
  }
}

const BROADSIDE_RANGE = 180;
const FIRE_ARC = 0.25;
/** Metres above the water: where balls are aimed at a hull, and a gun's height when the model does not say. */
const GUN_HEIGHT = 2;

/** The battery to fire at a ship: the broadside once it bears, or the bow or stern guns when she lies ahead or astern. */
function bearingBattery(ship: Warship, target: Warship): { side: Side; turn: number } | null {
  const { side, off, distance } = ship.bearing(target.helm.x, target.helm.z);
  if (distance >= maxRange(ship.gun, ship.shot) * 0.9) return null;
  if (off < FIRE_ARC) return ship.ready(side) ? { side, turn: 0 } : null;
  const chaser = ship.bears(Math.atan2(target.helm.x - ship.helm.x, target.helm.z - ship.helm.z));
  return chaser && typeof chaser.side === "string" && ship.ready(chaser.side) ? chaser : null;
}

export interface Orders {
  rudder: number;
  fire: Side | null;
  /** How far the battery trains off its line. */
  turn: number;
  distance: number;
}

/** AIShip's attack task, kept simple: close in, turn side on, and fire when the guns bear. */
export function fightOrders(ship: Warship, target: Warship): Orders {
  const { helm } = ship;
  const { x, z } = target.helm;
  const { side, distance } = ship.bearing(x, z);
  const to = Math.atan2(x - helm.x, z - helm.z);
  const heading = distance > BROADSIDE_RANGE ? to : to - (side * Math.PI) / 2;
  const turn = wrap(heading - helm.yaw);
  const rudder = Math.abs(turn) < 0.05 ? 0 : Math.sign(turn);
  const battery = bearingBattery(ship, target);
  return { rudder, fire: battery?.side ?? null, turn: battery?.turn ?? 0, distance };
}

/**
 * A companion's station: AITASK_MOVE in the player's group, kept simple. She keeps abeam-astern of the flagship,
 * each further ship one place farther back and on the other side, and eases her canvas as she closes on it.
 */
export function followOrders(ship: Warship, lead: Warship, slot: number): { rudder: number; sail: 0 | 0.5 | 1 } {
  const { helm } = ship;
  const fx = Math.sin(lead.helm.yaw);
  const fz = Math.cos(lead.helm.yaw);
  const back = 70 + 45 * slot;
  const side = (slot % 2 === 0 ? 1 : -1) * (40 + 20 * Math.floor(slot / 2));
  const x = lead.helm.x - fx * back + fz * side;
  const z = lead.helm.z - fz * back - fx * side;
  const distance = Math.hypot(x - helm.x, z - helm.z);
  // far off: head for the station; on it: lie along the flagship's heading
  const heading = distance > 35 ? Math.atan2(x - helm.x, z - helm.z) : lead.helm.yaw;
  const turn = wrap(heading - helm.yaw);
  const sailing = lead.helm.speed > 0.5 || distance > 60;
  return { rudder: Math.abs(turn) < 0.05 ? 0 : Math.sign(turn), sail: !sailing ? 0 : distance > 120 ? 1 : distance < 25 ? 0.5 : lead.helm.sail >= 1 ? 1 : 0.5 };
}

/** A trade group's way of fighting: away, with a shot astern or abeam if the guns happen to bear. */
export function fleeOrders(ship: Warship, target: Warship): Orders {
  const { helm } = ship;
  const { distance } = ship.bearing(target.helm.x, target.helm.z);
  const away = Math.atan2(helm.x - target.helm.x, helm.z - target.helm.z);
  const turn = wrap(away - helm.yaw);
  const battery = bearingBattery(ship, target);
  return { rudder: Math.abs(turn) < 0.05 ? 0 : Math.sign(turn), fire: battery?.side ?? null, turn: battery?.turn ?? 0, distance };
}

/** fBranderDistance: a fire-ship lights her fuse this near her target, by the target's class. */
export const branderDistance = (target: ShipClass): number => 30 + (7 - (target.rating ?? 6)) * 40;
/** SHIP_BRANDER_DETONATE is posted this long after. */
export const BRANDER_FUSE = 10;

/** Ship_BranderDetonate: every other ship in reach is hurt, friend or foe, less the farther off she is. */
export function detonate(brander: Warship, others: Iterable<Warship>): Warship[] {
  const reach = 2.5 * branderDistance(brander.type);
  const most = 1000 + (7 - (brander.type.rating ?? 6)) * 1000;
  const hurt: Warship[] = [];
  for (const ship of others) {
    if (ship === brander || ship.sinking) continue;
    const distance = Math.hypot(ship.helm.x - brander.helm.x, ship.helm.z - brander.helm.z);
    if (distance > reach) continue;
    const share = bring2Range(1, 0, 10, reach, distance);
    ship.strain(most * share);
    // MSG_SHIP_ADD_MOVE_IMPULSE, away from the blast by her class. The port's ships only move ahead or astern.
    const { helm } = ship;
    const away = ((helm.x - brander.helm.x) * Math.sin(helm.yaw) + (helm.z - brander.helm.z) * Math.cos(helm.yaw)) / (distance || 1);
    helm.speed += (ship.type.rating ?? 6) * share * away;
    hurt.push(ship);
  }
  brander.fires.length = 0;
  brander.hp = 0;
  brander.sinking = true;
  return hurt;
}

/** How the two hull boxes overlap, along the axis that parts them soonest, pointing from a to b. */
function hullOverlap(a: Warship, b: Warship): { depth: number; x: number; z: number; reach: number } | null {
  const box = (s: Warship) => ({ fx: Math.sin(s.helm.yaw), fz: Math.cos(s.helm.yaw), length: s.type.length, beam: s.type.beam });
  const A = box(a);
  const B = box(b);
  const span = (s: typeof A, x: number, z: number) => s.length * Math.abs(s.fx * x + s.fz * z) + s.beam * Math.abs(s.fz * x - s.fx * z);
  const dx = b.helm.x - a.helm.x;
  const dz = b.helm.z - a.helm.z;
  let best: { depth: number; x: number; z: number; reach: number } | null = null;
  for (const [x, z] of [[A.fx, A.fz], [A.fz, -A.fx], [B.fx, B.fz], [B.fz, -B.fx]]) {
    const along = dx * x + dz * z;
    const reach = span(A, x, z);
    const depth = reach + span(B, x, z) - Math.abs(along);
    if (depth <= 0) return null;
    if (!best || depth < best.depth) best = { depth, x: along < 0 ? -x : x, z: along < 0 ? -z : z, reach };
  }
  return best;
}

export interface ShipTouch {
  /** Knots the ships run into each other at, and how much of the blow goes along the hull, 0..1. */
  power: number;
  slide: number;
  x: number;
  z: number;
}

/**
 * TOUCH::Collide and Ship_Ship2ShipCollision: hull damage of (1 - slide) x power x 20, with the blow shared
 * by weight so the lighter ship takes more, then the push and the spin. touch.dll works on the hulls'
 * contours; this works on the boxes the balls already use. Masts are untouched: no module sends ShpMastDamage.
 */
export function ramShips(a: Warship, b: Warship): ShipTouch | null {
  const hit = hullOverlap(a, b);
  if (!hit) return null;
  const ha = a.helm;
  const hb = b.helm;
  const weightA = a.type.weight ?? 1;
  const weightB = b.type.weight ?? 1;
  const biased = (weightB - weightA) / (2 * Math.max(weightA, weightB, 1));
  const shareA = biased + 0.5;
  const shareB = 0.5 - biased;
  ha.x -= hit.x * hit.depth * shareA;
  ha.z -= hit.z * hit.depth * shareA;
  hb.x += hit.x * hit.depth * shareB;
  hb.z += hit.z * hit.depth * shareB;
  // On a's side of the overlap, halfway along it between the two centres.
  const beside = ((hb.x - ha.x) * hit.z - (hb.z - ha.z) * hit.x) / 2;
  const x = ha.x + hit.x * hit.reach + hit.z * beside;
  const z = ha.z + hit.z * hit.reach - hit.x * beside;

  const faceA = Math.sin(ha.yaw) * hit.x + Math.cos(ha.yaw) * hit.z;
  const faceB = Math.sin(hb.yaw) * hit.x + Math.cos(hb.yaw) * hit.z;
  const vx = Math.sin(ha.yaw) * ha.speed - Math.sin(hb.yaw) * hb.speed;
  const vz = Math.cos(ha.yaw) * ha.speed - Math.cos(hb.yaw) * hb.speed;
  const power = Math.hypot(vx, vz);
  const closing = vx * hit.x + vz * hit.z;
  if (closing <= 0) return { power: 0, slide: 1, x, z }; // already parting: only the push
  const slide = 1 - closing / power;
  for (const [ship, share, face] of [[a, shareA, faceA], [b, shareB, -faceB]] as const) {
    const hurt = (1 - slide) * power * share * 20;
    ship.hp = Math.max(0, ship.hp - hurt);
    if (ship.hp <= 0) ship.sinking = true;
    const h = ship.helm;
    h.speed -= closing * share * face;
    // Struck forward of the middle on one side, she swings one way; the other way round, the other.
    const dx = x - h.x;
    const dz = z - h.z;
    const along = dx * Math.sin(h.yaw) + dz * Math.cos(h.yaw);
    const across = dx * Math.cos(h.yaw) - dz * Math.sin(h.yaw);
    const off = Math.max(0, Math.min(1, 1.1 - Math.abs(along) / Math.hypot(along, across || 1)));
    h.rotate += (along * across < 0 ? 1 : -1) * off * power * share * 0.02;
  }
  return { power, slide, x, z };
}

export function sail(ship: Warship, rudder: number, dt: number, wind: Wind): void {
  ship.helm.step(dt, rudder, wind);
  ship.reloading(dt);
}

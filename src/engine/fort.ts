import { aimAngle, Ball, maxRange, type Charge, type Gun, type Warship } from "./seabattle";

/** Forts at sea, from AIFort in sea_ai.dll and AIFort.c. */

export const FORT_NORMAL = 0;
export const FORT_ABORDAGE = 1;
export const FORT_DEAD = 2;

/** MIN_CANNON_DAMAGE_DISTANCE: a ball this far from a cannon does about 3.5% of what a direct hit does. */
export const MIN_CANNON_DAMAGE_DISTANCE = 20;
/** Past this a ball striking the works is too far from any cannon to hurt one. */
const CANNON_REACH = 40;
/** A cannon's turn to fire is spread out so a battery does not fire as one. */
const SCATTER_SECONDS = 4;
const FORT_ACCURACY = 0.05;
const GRAVITY = 9.81;
/** Where on a ship a gunner aims. */
const TARGET_HEIGHT = 3;

export interface FortCannon {
  x: number;
  y: number;
  z: number;
  /** 0 to 100, as Fort_CannonDamage returns it. At 100 it is destroyed. */
  damage: number;
  /** Seconds until it can fire. */
  loaded: number;
}

export interface CannonHit {
  cannon: FortCannon;
  destroyed: boolean;
  crew: number;
}

/** Fort_CannonDamage: what a ball does to the cannon nearest it. */
export function cannonDamage(cannon: FortCannon, distance: number, shooter: Gun, charge: Charge, random: () => number = Math.random): CannonHit {
  const multiply = shooter.multiply * 0.035 ** (distance / MIN_CANNON_DAMAGE_DISTANCE);
  const hull = charge.hull * multiply * 0.4;
  const piece = hull + (random() - 0.5) * hull * 0.4;
  cannon.damage = Math.min(100, cannon.damage + piece);
  return { cannon, destroyed: cannon.damage >= 100, crew: charge.crew * multiply };
}

/**
 * The flatter of the two arcs from a gun this far above its target. aimAngle reckons from the water, which from a wall
 * 40 m up sends everything long. Null if the shot cannot reach.
 */
export function fallingAim(height: number, distance: number, speed: number): number | null {
  const k = (GRAVITY * distance * distance) / (2 * speed * speed);
  const root = distance * distance - 4 * k * (k - height);
  return root < 0 ? null : Math.atan((distance - Math.sqrt(root)) / (2 * k));
}

/** The cannons on one fort's walls. The fort's character keeps its mode, as the scripts read that. */
export class Battery {
  readonly cannons: FortCannon[];

  constructor(
    spots: { x: number; y: number; z: number }[],
    /** Stands for the fort as a ball's owner. It is never on the water. */
    readonly owner: Warship,
    private readonly charge: Charge,
    random: () => number = Math.random,
  ) {
    this.cannons = spots.map((s) => ({ ...s, damage: 0, loaded: random() * SCATTER_SECONDS }));
  }

  get destroyed(): number {
    return this.cannons.filter((c) => c.damage >= 100).length;
  }

  /** Fort_CannonDamage's last check: at half the guns, the fort is open to a landing. */
  get broken(): boolean {
    return this.destroyed >= this.cannons.length / 2;
  }

  /** Whichever cannons are loaded and in range fire at the target. */
  fire(dt: number, x: number, z: number, random: () => number = Math.random): Ball[] {
    const { owner, charge } = this;
    const { gun } = owner;
    const range = maxRange(gun, charge);
    const balls: Ball[] = [];
    for (const c of this.cannons) {
      if (c.damage >= 100) continue;
      c.loaded -= dt;
      if (c.loaded > 0) continue;
      const distance = Math.hypot(x - c.x, z - c.z);
      if (distance > range) {
        c.loaded = random() * SCATTER_SECONDS; // look again soon
        continue;
      }
      c.loaded = owner.reloadSeconds() * (0.8 + random() * 0.4);
      const yaw = Math.atan2(x - c.x, z - c.z) + (random() - 0.5) * FORT_ACCURACY;
      const angle = fallingAim(c.y - TARGET_HEIGHT, distance, gun.speed * charge.speedV0) ?? aimAngle(gun, distance, charge);
      balls.push(new Ball(c.x, c.y, c.z, yaw, angle + (random() - 0.5) * FORT_ACCURACY, gun.speed * charge.speedV0, owner, charge));
    }
    return balls;
  }

  /** The cannon a ball reached, if it came down on the works. */
  struck(ball: Ball): { cannon: FortCannon; distance: number } | null {
    let best: { cannon: FortCannon; distance: number } | null = null;
    for (const cannon of this.cannons) {
      if (cannon.damage >= 100 || ball.y > cannon.y + 8) continue;
      const distance = Math.hypot(ball.x - cannon.x, ball.y - cannon.y, ball.z - cannon.z);
      if (distance < CANNON_REACH && (!best || distance < best.distance)) best = { cannon, distance };
    }
    return best;
  }
}

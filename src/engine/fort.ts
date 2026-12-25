import { aimAngle, Ball, fallingAim, maxRange, type Charge, type Gun, type Warship } from "./seabattle";

/** Forts at sea, from AIFort in sea_ai.dll and AIFort.c. */

export const FORT_NORMAL = 0;
export const FORT_ABORDAGE = 1;
export const FORT_DEAD = 2;

/** MIN_CANNON_DAMAGE_DISTANCE: a ball this far from a cannon does 3.5% of what a direct hit does, and farther off nothing. */
export const MIN_CANNON_DAMAGE_DISTANCE = 20;
/** A cannon's turn to fire is spread out so a battery does not fire as one. */
const SCATTER_SECONDS = 4;
const FORT_ACCURACY = 0.05;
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
  /** How much of the cannon this ball took. */
  piece: number;
  crew: number;
}

/** Fort_CannonDamage: what a ball does to the cannon nearest it. */
export function cannonDamage(cannon: FortCannon, distance: number, shooter: Gun, charge: Charge, random: () => number = Math.random): CannonHit {
  const multiply = shooter.multiply * 0.035 ** (distance / MIN_CANNON_DAMAGE_DISTANCE);
  const hull = charge.hull * multiply * 0.4;
  const piece = hull + (random() - 0.5) * hull * 0.4;
  cannon.damage = Math.min(100, cannon.damage + piece);
  return { cannon, destroyed: cannon.damage >= 100, piece, crew: charge.crew * multiply };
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
    return this.destroyed >= Math.floor(this.cannons.length / 2);
  }

  /** AIFort::Execute: each loaded cannon fires at the enemy nearest to it, if one is in range. */
  fire(dt: number, enemies: readonly { x: number; z: number }[], random: () => number = Math.random): Ball[] {
    const { owner, charge } = this;
    const { gun } = owner;
    const range = maxRange(gun, charge);
    const balls: Ball[] = [];
    for (const c of this.cannons) {
      if (c.damage >= 100) continue;
      c.loaded -= dt;
      if (c.loaded > 0) continue;
      let distance = Infinity;
      let x = 0;
      let z = 0;
      for (const e of enemies) {
        const d = Math.hypot(e.x - c.x, e.z - c.z);
        if (d < distance) [distance, x, z] = [d, e.x, e.z];
      }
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

  /** AIFort's FORT_HIT: every cannon left within MinCannonDamageDistance of where a ball struck the walls. */
  near(at: { x: number; y: number; z: number }): { cannon: FortCannon; distance: number }[] {
    return this.cannons
      .filter((c) => c.damage < 100)
      .map((cannon) => ({ cannon, distance: Math.hypot(at.x - cannon.x, at.y - cannon.y, at.z - cannon.z) }))
      .filter((n) => n.distance < MIN_CANNON_DAMAGE_DISTANCE);
  }
}

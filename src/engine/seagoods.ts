/**
 * AISeaGoods.c and sea_ai.dll's AISeaGoods: part of a sunk ship's cargo floats where she went down. A ship that sails
 * over a piece takes it aboard; after some minutes it goes under by itself.
 */

/** A kind of goods that floats: Goods[].Swim, Units and Weight. */
export interface FloatingKind {
  model: string;
  /** Swim.Time, minutes. */
  minutes: number;
  units: number;
}

export interface FloatingGood {
  good: string;
  model: string;
  /** Packs of it, each `units` of the goods. */
  packs: number;
  x: number;
  z: number;
  /** Seconds afloat still; below nothing it is going under. */
  time: number;
}

/** The engine's rand(n): 0 to n, both ends in. */
const rand = (n: number, random: () => number) => Math.floor(random() * (n + 1));

/** AISeaGoods_ShipDead and AISeaGoods_AddGood. `ship` is where she went down and how she lay. */
export function dropCargo(
  cargo: Iterable<[string, number]>,
  kind: (good: string) => FloatingKind | null,
  ship: { x: number; z: number; yaw: number },
  random: () => number = Math.random,
): FloatingGood[] {
  const out: FloatingGood[] = [];
  for (const [good, quantity] of cargo) {
    const swims = kind(good);
    if (!swims) continue;
    const aboard = Math.trunc(quantity / swims.units);
    if (aboard <= 1 || rand(100, random) > 90) continue;
    // Between a quarter and three quarters of it. The script rolls again on a nought.
    const least = Math.trunc(aboard / 4);
    const packs = Math.max(1, least + rand(Math.trunc(aboard / 2), random));
    const across = (random() - 0.5) * 20;
    const along = (random() - 0.5) * 40;
    const [sin, cos] = [Math.sin(ship.yaw), Math.cos(ship.yaw)];
    out.push({
      good,
      model: swims.model,
      packs,
      x: ship.x + across * cos + along * sin,
      z: ship.z - across * sin + along * cos,
      time: swims.minutes * 60 * (1 + (random() - 0.5) / 2),
    });
  }
  return out;
}

const SINK_SPEED = 0.05;
const SINK_TIME = 20;
/** The DLL looks for ships near a piece once a second. */
export const PICKUP_CHECK_SECONDS = 1;

/** How far below the surface a piece lies, or null once it is gone. */
export function goodDepth(time: number): number | null {
  if (time > 0) return 0;
  return time < -SINK_TIME ? null : -time * SINK_SPEED;
}

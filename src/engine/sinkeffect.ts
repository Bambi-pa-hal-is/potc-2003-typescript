/**
 * SINKEFFECT's TFlotsam (storm-engine's t_flotsam.cpp): when a ship goes down, planks come up out of the water round
 * where she was, drift and turn on the surface for up to half a minute, and go down again.
 */

export const FLOTSAM_COUNT = 25; // MAX_FLOTSAMS
const SINK_TIME = 2; // SINK_TIME: when each piece starts, within the first two seconds
const H_SPEED = 0.8; // FLOTSAM_H_SPEED
const V_SPEED = 1.2; // FLOTSAM_V_SPEED
const TURN_SPEED = 3; // FLOTSAM_TURN_SPEED
const START_DY = 2; // FLOTSAM_START_DELTAY
const FLOAT_TIME = 30; // FLOTSAM_FLOAT_TIME
const DY = 0.3; // FLOTSAM_DY
export const FLOTSAM_MODELS = 4; // palka01 to palka04

const randCentered = (r: number, random: () => number) => r * (random() - 0.5) * 2;
const randUpper = (r: number, random: () => number) => r * (0.5 + random() * 0.5);

export type FlotsamState = "waiting" | "rise" | "float" | "sink" | "gone";

export interface Flotsam {
  state: FlotsamState;
  /** Seconds before it starts. */
  delay: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  turn: number;
  floated: number;
  maxFloat: number;
  model: number;
}

/** TSink::Start and TFlotsam::Start: the pieces of one ship, each to start at its own moment. */
export function startFlotsam(x: number, z: number, radius: number, random: () => number = Math.random): Flotsam[] {
  return Array.from({ length: FLOTSAM_COUNT }, () => oneFlotsam(x, z, radius, random() * SINK_TIME, random));
}

/** TFlotsam::Start for one piece. */
export function oneFlotsam(x: number, z: number, radius: number, delay: number, random: () => number = Math.random): Flotsam {
  return {
    state: "waiting" as FlotsamState,
    delay,
    x: x + randCentered(radius, random),
    y: 0,
    z: z + randCentered(radius, random),
    vx: randCentered(1, random) * H_SPEED,
    vy: randUpper(1, random) * V_SPEED,
    vz: randCentered(1, random) * H_SPEED,
    yaw: random() * Math.PI * 2,
    turn: randCentered(1, random) * TURN_SPEED,
    floated: 0,
    maxFloat: randUpper(FLOAT_TIME, random),
    model: Math.floor(random() * FLOTSAM_MODELS),
  };
}

export const SINK_SLOTS = 25;
export const SINK_EFFECT_TIME = 122; // TSink::Process stops at 0x1dc90 ms
const SINK_WAIT = 2; // each slot's rand(2000) ms
/** A splash dome's life, as BallSplash's: in by 0.7 s and out by 4.7 s. */
export const SINK_SPLASH_LIFE = 4.7;

/**
 * TSink::Start and Process (0x100021c0, 0x10002250): for 122 seconds, 25 splash places and 25 plank places, each
 * waiting up to two seconds at first. A splash place raises a foam dome somewhere within the ship's radius, and
 * once it has died away waits up to two seconds again and raises another. A plank place starts a plank as soon as
 * its last one has gone down.
 */
export class SinkSchedule {
  time = 0;
  private readonly splashWait: number[];
  private readonly splashLeft: number[] = Array(SINK_SLOTS).fill(0);
  private readonly plankWait: number[];

  constructor(
    readonly x: number,
    readonly z: number,
    readonly radius: number,
    private readonly random: () => number = Math.random,
  ) {
    this.splashWait = Array.from({ length: SINK_SLOTS }, () => random() * SINK_WAIT);
    this.plankWait = Array.from({ length: SINK_SLOTS }, () => random() * SINK_WAIT);
  }

  get done(): boolean {
    return this.time > SINK_EFFECT_TIME;
  }

  /** splash(x, z) raises a dome; plank(slot) is asked whether that slot's plank is still about, and starts one if not. */
  update(dt: number, splash: (x: number, z: number) => void, plank: (slot: number) => void): void {
    if (this.done) return;
    this.time += dt;
    if (this.done) return;
    const { random } = this;
    for (let i = 0; i < SINK_SLOTS; i++) {
      if (this.splashWait[i] > 0) {
        this.splashWait[i] -= dt;
      } else if (this.splashLeft[i] > 0) {
        this.splashLeft[i] -= dt;
        if (this.splashLeft[i] <= 0) this.splashWait[i] = random() * SINK_WAIT;
      } else {
        splash(this.x + randCentered(this.radius, random), this.z + randCentered(this.radius, random));
        this.splashLeft[i] = SINK_SPLASH_LIFE;
      }
      if (this.plankWait[i] > 0) this.plankWait[i] -= dt;
      else plank(i);
    }
  }
}

/** TFlotsam::Process: up from two below the surface, along on it, then down to two below again. */
export function stepFlotsam(f: Flotsam, dt: number, sea: (x: number, z: number) => number): void {
  switch (f.state) {
    case "waiting":
      f.delay -= dt;
      if (f.delay <= 0) {
        f.state = "rise";
        f.y = sea(f.x, f.z) - START_DY;
      }
      return;
    case "rise":
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      f.y += f.vy * dt;
      if (f.y > sea(f.x, f.z) + DY) f.state = "float";
      return;
    case "float":
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      // On the surface, riding the swell, as TFlotsam::Realize sets it.
      f.y = sea(f.x, f.z) + DY;
      f.yaw = (f.yaw + f.turn * dt) % (Math.PI * 2);
      f.floated += dt;
      if (f.floated > f.maxFloat) f.state = "sink";
      return;
    case "sink":
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      f.y -= f.vy * dt;
      if (f.y <= sea(f.x, f.z) - START_DY) f.state = "gone";
      return;
  }
}

/**
 * animals.dll's TSeagulls (storm-engine's t_seagulls.cpp) with animals.ini's [seagulls]: flocks that circle high
 * over the sea, each gull now and then taking a new circle that carries on from where it is, sometimes one further off.
 */

export interface GullSettings {
  radius: number;
  addCount: number;
  angleSpeed: number;
  distance: number;
  height: number;
  /** Milliseconds, as the ini gives it. */
  circleTime: number;
  farChoice: number;
}

/** animals.ini's [seagulls], as shipped. */
export const GULL_SETTINGS: GullSettings = { radius: 150, addCount: 15, angleSpeed: 45, distance: 300, height: 20, circleTime: 1000, farChoice: 3 };

const MIN_HEIGHT = 40; // SEAGULL_MIN_HEIGHT
const MIN_RADIUS = 2; // SEAGULL_MIN_RADIUS
const MAX_GULLS = 300; // SEAGULL_COUNT

export interface Gull {
  cx: number;
  cz: number;
  height: number;
  radius: number;
  /** Angle round the circle, and its speed in the engine's units: radians a microsecond times a million. */
  a: number;
  va: number;
  circleTime: number;
  circlePassed: number;
}

const randCentered = (r: number, random: () => number) => r * (random() - 0.5) * 2;
const randUpper = (r: number, random: () => number) => r * (0.5 + random() * 0.5);

export class Seagulls {
  readonly gulls: Gull[] = [];

  constructor(
    readonly settings: GullSettings = GULL_SETTINGS,
    private readonly random: () => number = Math.random,
  ) {}

  /** MSG_ANIMALS_SEAGULLS_ADD: a flock round a point. */
  add(x: number, _y: number, z: number): void {
    const { settings: s, random } = this;
    for (let i = 0; i < s.addCount && this.gulls.length < MAX_GULLS; i++) {
      const va = randUpper(s.angleSpeed, random);
      this.gulls.push({
        cx: randCentered(s.distance, random) + x,
        cz: randCentered(s.distance, random) + z,
        // The engine's startY is 0: the point's own height is not used.
        height: random() * s.height + MIN_HEIGHT,
        radius: randUpper(s.radius, random),
        a: random() * Math.PI * 2,
        va: random() < 0.5 ? va : -va,
        circleTime: Math.floor(random() * s.circleTime),
        circlePassed: 0,
      });
    }
  }

  /** TSeagulls::Execute, with dt in seconds. eyeX and eyeZ are the camera's, which a far choice heads away from. */
  update(dt: number, eyeX: number, eyeZ: number): void {
    const { settings: s, random } = this;
    const ms = dt * 1000;
    for (const g of this.gulls) {
      g.a = (g.a + (g.va / 1e6) * ms) % (Math.PI * 2);
      if (g.circlePassed < g.circleTime) {
        g.circlePassed += ms;
        continue;
      }
      // A new circle, touching the old one where the gull is: inside it or, now and then, outside it.
      const oldR = g.radius;
      g.radius = MIN_RADIUS + random() * s.radius;
      g.circlePassed = 0;
      g.circleTime = Math.max(s.circleTime / 20, Math.floor(random() * s.circleTime));
      const sinA = Math.sin(g.a);
      const cosA = Math.cos(g.a);
      const x1 = g.cx + sinA * (g.radius + oldR);
      const z1 = g.cz + cosA * (g.radius + oldR);
      const x2 = g.cx + sinA * (oldR - g.radius);
      const z2 = g.cz + cosA * (oldR - g.radius);
      const d1 = Math.abs(eyeX - x1) + Math.abs(eyeZ - z1);
      const d2 = Math.abs(eyeX - x2) + Math.abs(eyeZ - z2);
      g.va *= oldR / g.radius;
      const delta = randCentered(s.angleSpeed / 5, random);
      g.va += (g.va + delta) * g.va < 0 ? -delta : delta;
      const least = (s.radius * s.angleSpeed) / g.radius / 2;
      if (Math.abs(g.va) < least) g.va = g.va > 0 ? least : -least;
      if (d1 < d2 && Math.floor(random() * s.farChoice) === 1) {
        g.cx = x1;
        g.cz = z1;
        g.va = -g.va;
        g.a = (g.a + Math.PI) % (Math.PI * 2);
      } else {
        g.cx = x2;
        g.cz = z2;
      }
    }
  }

  /** Where a gull is, and which way it faces: across its circle, the way it flies. */
  pose(g: Gull): { x: number; y: number; z: number; yaw: number } {
    return { x: g.cx + Math.sin(g.a) * g.radius, y: g.height, z: g.cz + Math.cos(g.a) * g.radius, yaw: g.a + (g.va > 0 ? Math.PI / 2 : -Math.PI / 2) };
  }
}

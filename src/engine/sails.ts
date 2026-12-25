/**
 * How the canvas hangs and moves: SAILONE in rigging.dll. Every row of a sail is a parabola from the yard to
 * the foot, and a sine wave running from row to row shakes its free edge about once a second.
 */

type V3 = [number, number, number];

/** [SAILS] in rigging.ini. */
const SQUARE_WIND_DEPEND = 0.3; // fSsailWindDepend
const TRIANGLE_WIND_DEPEND = 0.1; // fTsailWindDepend
const WIND_ADDING = 0.5; // fWindAdding
const FLEX_SPEED = 0.000005 * 1000; // FLEXSPEED, a second
const MAX_SUM_WIND = 0.001; // MAXSUMWIND
const WINDVECTOR_QNT = 200;
const TRIANGLE_STEP = 30; // WINDVECTOR_TINCR
const SQUARE_STEP = 40; // WINDVECTOR_SINCR
const TRIANGLE_RUN = 8 * 0.02 * 1000; // WINDVECTOR_TADD, a second
const SQUARE_RUN = 10 * 0.02 * 1000; // WINDVECTOR_SADD
const TRIANGLE_HOLE_FLEX = 0.02; // fTHoleFlexDepend
const SQUARE_HOLE_FLEX = 0.03; // fSHoleFlexDepend
const ROLL_Z = 0.05; // ROLL_Z_VAL
const ROLL_DELTA = 0.01; // ROLL_Z_DELTA
const ROLL_Y = 0.06; // ROLL_Y_VAL
const ROLLED_SQUARE = [0.2, 0.8, 1, 0.8, 0.4, 1, 1.3, 1, 0.4, 0.8, 1, 0.8, 0.2]; // rollSSailForm
const ROLLED_TRIANGLE = [0.15, 0.5, 0.25, 0.8, 0.15]; // rollTSailForm
const YARD_TRIANGLE = 1.5; // tr_form_mul
export const MAX_TURN = 0.6; // MAXTURNANGL
const TURN_SPEED = 0.002 * 1000; // TURNSTEPANGL, a second
const TURN_DISCRETE = 0.0001; // WINDANGLDISCRETE
/** ROLLINGSPEED: how much of a sail is let out or taken in each second, for a perfect crew. */
export const ROLLING_SPEED = 0.0003 * 1000;
/** The wind speed the sails take for a full one: SAIL::Execute divides the weather's by 12. */
const FULL_WIND = 12;

/** Rows across the yard and points down each, at the original's finest detail. */
export const ROWS = 13;
export const POINTS = 17;

/** A rope from a sail's loose corner: the head it hangs from, and how far the corner is from there and from the far end. */
export interface Sheet {
  corner: number;
  head: V3;
  above: number;
  below: number;
}

/** How far a yard may turn to each side. */
export interface TurnLimits {
  plus: number;
  minus: number;
}

/**
 * 0x100124c0: how far a square sail's yard can turn before its end comes against its own sheet. corner is the sail's
 * first and sheet the far end of the rope, both on the yard's node, and room how far apart they are to keep.
 */
export function turnLimits(corner: V3, sheet: V3, room: number): TurnLimits {
  const [ox, , oz] = sheet;
  const [cx, , cz] = corner;
  const apart = Math.hypot(ox, oz) * room;
  const side = cx * oz - cz * ox >= 0 ? 1 : -1;
  const most = (way: 1 | -1): number => {
    for (let i = 0; i < 60; i++) {
      const a = MAX_TURN - i * 0.01;
      const cos = Math.cos(a);
      const sin = Math.sin(a) * way;
      if (((cx * cos - cz * sin) * oz - (cz * cos + cx * sin) * ox) * side > apart) return a;
    }
    return MAX_TURN;
  };
  return { plus: most(1), minus: most(-1) };
}

/** 0x1000f1e0: the yard's next angle, with the wind blowing this much along it. The angle runs from x towards z. */
export function turnYard(angle: number, windAlong: number, limits: TurnLimits, dt: number): number {
  const change = -windAlong * (windAlong > 0 ? limits.minus : limits.plus) - angle;
  if (Math.abs(change) <= TURN_DISCRETE) return angle;
  const step = TURN_SPEED * dt;
  return angle + Math.max(-step, Math.min(step, change));
}

/** The third letter of the sail's locator group: "sailt" is three-cornered, "sailf" hangs fore and aft. */
export type SailKind = "triangle" | "square" | "gaff";

/** The sail's kind from its group, or null if the group is none of them. */
export function sailKind(group: string): SailKind | null {
  const letter = group.toLowerCase()[4];
  return letter === "t" ? "triangle" : letter === "f" ? "gaff" : letter === "s" || letter === "d" || letter === "g" ? "square" : null;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const size = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unitCross = (a: V3, b: V3): V3 => {
  const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = size(c);
  return l === 0 ? [0, 0, 0] : mul(c, 1 / l);
};

export interface SailWind {
  /** The wind's direction along the yard's own axes. */
  x: number;
  y: number;
  z: number;
  /** The weather's wind speed. */
  speed: number;
}

/** GetSailRollState: which sails an order leaves out. The upper ones behind the first mast come in at half sail. */
export function isSet(level: 1 | 2, order: number): boolean {
  return level <= (order < 0.3 ? 0 : order <= 0.7 ? 1 : 2);
}

/** "rey_a2" on "mast2": the upper yard, on any mast but the first, carries the canvas for full sail only. */
export function sailLevel(node: string, parent: string): 1 | 2 {
  const upper = /^rey.a/i.test(node);
  return upper && !(/^mast/i.test(parent) && parseInt(parent.slice(4), 10) === 1) ? 2 : 1;
}

export class SailCloth {
  /** 0 rolled up on the yard, 1 all out. */
  out = 0;
  holes = 0;
  readonly count: number;
  private readonly width: number;
  private readonly drop: number;
  private readonly belly: number;
  private readonly footBelly: number;
  private readonly lift: number;
  private readonly draw: number;
  private readonly reach: number;
  /** WindVect: where in the wave the sail is. */
  private wave: number;
  /** The slow swing, from -MAXSUMWIND to MAXSUMWIND of the sail's drop. */
  private swing: number;
  private back: boolean;

  /**
   * Corners by locator number: head 1 and 2, foot 3 under 2 and 4 under 1. A triangle has 1 to 3.
   * onYard: the sail hangs from a "rey_" node, not from the mast or a stay.
   */
  constructor(readonly kind: SailKind, private readonly corners: V3[], private readonly onYard = true, random: () => number = Math.random) {
    const [a, b] = corners;
    if (kind === "triangle") {
      const c = corners[2];
      this.count = (POINTS * (POINTS + 1)) / 2;
      this.width = size(sub(c, a));
      this.drop = size(sub(b, c));
      this.belly = this.footBelly = 0.04 + random() * 0.01 * this.drop;
      this.draw = onYard ? 0 : 0.005 + random() * 0.005 * this.width;
      this.lift = 0;
      this.reach = size(sub(a, mul(add(add(a, b), c), 1 / 3)));
    } else {
      const [, , d, c] = corners;
      this.count = ROWS * POINTS;
      this.width = size(sub(add(a, c), add(b, d))) / 2;
      this.drop = size(sub(add(a, b), add(c, d))) / 2;
      if (kind === "gaff") {
        this.belly = 0.01 + random() * 0.01 * this.drop;
        this.footBelly = 0.01 + random() * 0.01 * this.width;
        this.lift = this.draw = 0;
      } else {
        this.belly = (0.06 + random() * 0.02) * this.drop;
        this.footBelly = (0.06 + random() * 0.02) * this.width * 0.6;
        this.lift = this.draw = this.belly * 0.1;
      }
      this.reach = 0;
    }
    this.wave = random() * WINDVECTOR_QNT;
    this.back = random() < 0.5;
    this.swing = random() * MAX_SUM_WIND * this.drop;
  }

  /** The first corner, on the yard. */
  get head(): V3 {
    return this.corners[0];
  }

  /** How much room the canvas takes in front of its yard, rolled up or full. */
  get thickness(): number {
    return ROLL_Z * this.drop * 1.3 + this.belly + this.footBelly;
  }

  /**
   * The sheet at a loose corner: its rope's near end and far end, on the sail's node. Null if the rope ends at a
   * corner on the yard. As the yard turns, trim() puts the corner between the head above it and the sheet's far end.
   */
  sheet(near: V3, far: V3): Sheet | null {
    const p = this.corners;
    let corner = 0;
    for (let i = 1; i < p.length; i++) if (size(sub(p[i], near)) < size(sub(p[corner], near))) corner = i;
    if (corner < 2) return null;
    const below = size(sub(near, far));
    if (this.kind !== "triangle") return { corner, head: p[3 - corner], above: size(sub(near, p[3 - corner])), below };
    const leech = sub(p[2], p[1]);
    const above = size(sub(near, p[0]));
    return { corner, head: sub(near, mul(leech, above / (size(leech) || 1))), above, below };
  }

  /** 0x1000f7a4: moves a lower corner to where its sheet now holds it, and returns where that is. */
  trim(sheet: Sheet, far: V3): V3 {
    const { corner, head, above, below } = sheet;
    const at = this.corners[corner];
    const k = above / (above + below);
    at[0] = head[0] + (far[0] - head[0]) * k;
    if (this.kind === "triangle") at[1] = head[1] + (far[1] - head[1]) * k;
    at[2] = head[2] + (far[2] - head[2]) * k;
    return at;
  }

  /** Lets the sail out or takes it in, and runs the wave on. */
  step(dt: number, set: boolean, rolling: number): void {
    const change = ROLLING_SPEED * rolling * dt;
    this.out = set ? Math.min(1, this.out + change) : Math.max(0, this.out - change);
    this.wave = (this.wave + (this.kind === "triangle" ? TRIANGLE_RUN : SQUARE_RUN) * dt) % WINDVECTOR_QNT;
    // The original changes the swing only while the sail is not being rolled.
    if (this.kind === "triangle" || (this.out > 0 && this.out < 1)) return;
    const most = MAX_SUM_WIND * this.drop;
    this.swing += (this.back ? -1 : 1) * FLEX_SPEED * dt;
    if (this.swing > most) {
      this.swing = most;
      this.back = true;
    } else if (this.swing < -most) {
      this.swing = -most;
      this.back = false;
    }
  }

  private gust(index: number): number {
    return Math.sin(((this.wave + index) / WINDVECTOR_QNT) * Math.PI * 2);
  }

  /** Writes the canvas's points, row after row. */
  shape(out: { [index: number]: number }, wind: SailWind): void {
    const power = Math.min(1, wind.speed / FULL_WIND);
    if (this.out <= 0) this.rolled(out);
    else if (this.kind === "triangle") this.triangle(out, wind, power);
    else this.square(out, wind, power);
  }

  /** 0x1000d7d0, with the vectors 0x1000e040 prepares. */
  private square(out: { [index: number]: number }, wind: SailWind, power: number): void {
    const { corners, out: f } = this;
    const [p0, p1, p3, p2] = corners;
    const across = sub(p1, p0);
    const down = sub(p2, p0);
    const farDown = sub(p3, p1);
    const foot = sub(p3, p2);
    const whole = 1 - this.holes * SQUARE_HOLE_FLEX;
    const head = unitCross(down, across);
    const far = unitCross(farDown, across);
    const low = unitCross(down, foot);
    const belly = mul(head, this.belly * whole);
    const first = mul(add(belly, mul(down, 1 / 16)), f);
    const bend = mul(belly, (-2 / 17) * f);
    const bulge = mul(add(sub(mul(low, this.footBelly), mul(farDown, this.draw)), mul(far, this.lift)), (whole / 16) * f);
    const widen = mul(sub(farDown, down), f / 192);
    const drawn = mul(farDown, this.draw / 18);

    const shake = power * 0.5 + 0.1;
    const gaff = this.kind === "gaff";
    const shakeX = gaff ? shake : shake * 0.2;
    const shakeZ = gaff ? shake * 0.2 : shake;
    const strength = (((power + WIND_ADDING) * SQUARE_WIND_DEPEND * this.drop) / (WIND_ADDING + 1)) * 0.125;
    // The less wind there is in the sail, the more it sags.
    const slack = (1 - ((gaff ? wind.z : wind.x) + 1) * power * 0.5) * 0.2 * f;
    const sagY = -slack - this.swing * f;
    const sagZ = -(this.belly + this.footBelly) * slack;

    let o = 0;
    for (let r = 0; r < ROWS; r++) {
      const middle = Math.min(r, 12 - r) / 13;
      const w = (middle + 1 / 13) * this.gust(SQUARE_STEP * (r >> 1)) * strength;
      const wx = shakeX * w;
      const wz = shakeZ * w;
      const arch = (r * (12 - r)) / 12;
      let x = p0[0] + (across[0] * r) / 12;
      let y = p0[1] + (across[1] * r) / 12;
      let z = p0[2] + (across[2] * r) / 12;
      let vx = first[0] + (bulge[0] + drawn[0]) * arch + widen[0] * r + wx;
      let vy = first[1] + (bulge[1] + drawn[1]) * arch + widen[1] * r + sagY;
      let vz = first[2] + (bulge[2] + drawn[2]) * arch + widen[2] * r + wz + sagZ;
      const ax = bend[0] - (wx * (2 - middle)) / 17;
      const ay = bend[1] - (sagY * 2) / 17;
      const az = bend[2] - (wz * (2 - middle)) / 17 - (sagZ * 2) / 17;
      for (let k = 0; k < POINTS; k++) {
        out[o++] = x;
        out[o++] = y;
        out[o++] = z;
        vx += ax;
        vy += ay;
        vz += az;
        x += vx;
        y += vy;
        z += vz;
      }
    }
  }

  /** 0x1000cd00: row r has r + 1 points, from the stay between 1 and 2 towards the clew. */
  private triangle(out: { [index: number]: number }, wind: SailWind, power: number): void {
    const { corners, out: f } = this;
    const [p0, p1, p2] = corners;
    const stay = sub(p1, p0);
    const leech = sub(p2, p1);
    const whole = 1 - this.holes * TRIANGLE_HOLE_FLEX;
    const normal = mul(unitCross(leech, stay), f);
    const first = mul(leech, f / 16);
    const drawn = mul(leech, (-this.draw / 16) * f);
    const into = wind.x * normal[0] + wind.y * normal[1] + wind.z * normal[2];
    const full = into * (into >= 0 ? this.belly : this.footBelly) * whole;
    const strength = ((power + 0.3) * this.reach * TRIANGLE_WIND_DEPEND * whole) / 256;
    let o = 0;
    for (let r = 0; r < POINTS; r++) {
      const push = full + r * this.gust(TRIANGLE_STEP * r) * strength;
      const hang = r * (1 - (r + 1) / 17);
      let x = p0[0] + (stay[0] * r) / 16;
      let y = p0[1] + (stay[1] * r) / 16;
      let z = p0[2] + (stay[2] * r) / 16;
      const px = normal[0] * push;
      const py = normal[1] * push;
      const pz = normal[2] * push;
      let vx = first[0] + drawn[0] * hang + px;
      let vy = first[1] + drawn[1] * hang + py;
      let vz = first[2] + drawn[2] * hang + pz;
      for (let k = 0; k <= r; k++) {
        out[o++] = x;
        out[o++] = y;
        out[o++] = z;
        vx -= (px * 2) / 17;
        vy -= (py * 2) / 17;
        vz -= (pz * 2) / 17;
        x += vx;
        y += vy;
        z += vz;
      }
    }
  }

  /** 0x1000fda0 and 0x100101f0: a bundle along the yard, thin where it is tied. */
  private rolled(out: { [index: number]: number }): void {
    const triangle = this.kind === "triangle";
    const [p0, p1] = this.corners;
    const along = sub(p1, p0);
    const [n, form, rows] = triangle
      ? [unitCross(sub(this.corners[2], p1), along), ROLLED_TRIANGLE, POINTS]
      : [unitCross(sub(this.corners[3], p0), along), ROLLED_SQUARE, ROWS];
    const bigger = triangle && this.onYard ? YARD_TRIANGLE : 1;
    const thick = ROLL_Z * this.drop * bigger;
    const deep = ROLL_Y * this.drop * bigger;
    const loop: V3[] = [
      [0, 0, 0],
      [n[0] * thick * 0.5, n[1] * thick * 0.5 - deep, n[2] * thick * 0.5],
      [0, deep * -1.2, 0],
      [-n[0] * thick, -n[1] * thick - deep, -n[2] * thick],
      [n[0] * thick * -0.5, n[1] * thick * -0.5, n[2] * thick * -0.5],
    ];
    let o = 0;
    for (let r = 0; r < rows; r++) {
      const u = r / (rows - 1);
      const at = u * (form.length - 1);
      const i = Math.min(form.length - 2, Math.floor(at));
      const fat = (form[i] + (form[i + 1] - form[i]) * (at - i)) * (1 - this.gust((triangle ? TRIANGLE_STEP : SQUARE_STEP) * r) * ROLL_DELTA);
      const points = triangle ? r + 1 : POINTS;
      for (let k = 0; k < points; k++) {
        const s = points === 1 ? 0 : (k / (points - 1)) * 4;
        const j = Math.min(3, Math.floor(s));
        for (let c = 0; c < 3; c++) out[o++] = p0[c] + along[c] * u + (loop[j][c] + (loop[j + 1][c] - loop[j][c]) * (s - j)) * fat;
      }
    }
  }
}

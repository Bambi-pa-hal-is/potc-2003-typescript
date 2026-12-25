import type { AniAction, AniFile, AnFile } from "../formats/an";

/**
 * Skeletal animation, following Storm Engine's Bone and AnimationImp (GPL-3.0). Matrices are 4x4,
 * row-major, used with row vectors as in Direct3D: v * local * parent.
 */
export type Mat = Float32Array;

export function multiply(a: Mat, b: Mat, out: Mat): void {
  for (let r = 0; r < 4; r++) {
    const a0 = a[r * 4];
    const a1 = a[r * 4 + 1];
    const a2 = a[r * 4 + 2];
    const a3 = a[r * 4 + 3];
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] = a0 * b[c] + a1 * b[4 + c] + a2 * b[8 + c] + a3 * b[12 + c];
    }
  }
}

function fromQuaternion(q: ArrayLike<number>, o: number, px: number, py: number, pz: number, m: Mat): void {
  const x = q[o];
  const y = q[o + 1];
  const z = q[o + 2];
  const w = q[o + 3];
  const xx = x * x * 2;
  const xy = x * y * 2;
  const xz = x * z * 2;
  const yy = y * y * 2;
  const yz = y * z * 2;
  const zz = z * z * 2;
  const wx = w * x * 2;
  const wy = w * y * 2;
  const wz = w * z * 2;
  m[0] = 1 - (yy + zz);
  m[1] = xy + wz;
  m[2] = xz - wy;
  m[3] = 0;
  m[4] = xy - wz;
  m[5] = 1 - (xx + zz);
  m[6] = yz + wx;
  m[7] = 0;
  m[8] = xz + wy;
  m[9] = yz - wx;
  m[10] = 1 - (xx + yy);
  m[11] = 0;
  m[12] = px;
  m[13] = py;
  m[14] = pz;
  m[15] = 1;
}

/** Inverse of a rigid transform. */
function invertRigid(m: Mat, out: Mat): void {
  const t = [m[12], m[13], m[14]];
  out[0] = m[0];
  out[1] = m[4];
  out[2] = m[8];
  out[3] = 0;
  out[4] = m[1];
  out[5] = m[5];
  out[6] = m[9];
  out[7] = 0;
  out[8] = m[2];
  out[9] = m[6];
  out[10] = m[10];
  out[11] = 0;
  out[12] = -(t[0] * m[0] + t[1] * m[1] + t[2] * m[2]);
  out[13] = -(t[0] * m[4] + t[1] * m[5] + t[2] * m[6]);
  out[14] = -(t[0] * m[8] + t[1] * m[9] + t[2] * m[10]);
  out[15] = 1;
}

function slerp(a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, t: number, out: Float32Array, o: number) {
  let cos = a[ao] * b[bo] + a[ao + 1] * b[bo + 1] + a[ao + 2] * b[bo + 2] + a[ao + 3] * b[bo + 3];
  const sign = cos < 0 ? -1 : 1;
  cos *= sign;
  let k0 = 1 - t;
  let k1 = t * sign;
  if (cos < 0.9995) {
    const angle = Math.acos(cos);
    const inv = 1 / Math.sin(angle);
    k0 = Math.sin((1 - t) * angle) * inv;
    k1 = Math.sin(t * angle) * inv * sign;
  }
  for (let i = 0; i < 4; i++) out[o + i] = a[ao + i] * k0 + b[bo + i] * k1;
}

/**
 * World-from-weapon matrix for a model locator attached to a bone, as in Storm's Blade::Realize:
 * S * locator * bone * S, where S mirrors x. Skinned vertices get the trailing S, and the leading one
 * stops the weapon model itself being flipped.
 */
export function attachmentMatrix(locator: Mat, bone: Mat, out: Mat): void {
  multiply(locator, bone, out);
  for (let c = 0; c < 4; c++) out[c] = -out[c];
  for (let r = 0; r < 4; r++) out[r * 4] = -out[r * 4];
}

interface Track {
  action: AniAction;
  time: number;
  speed: number;
  loop: boolean;
  done: boolean;
}

export class Animator {
  /** Skinning matrix per bone: bind inverse * current pose. */
  readonly bones: Float32Array[];
  private readonly start: Float32Array[];
  private readonly world: Float32Array[];
  private readonly local = new Float32Array(16);
  private readonly poseA: Float32Array;
  private readonly poseB: Float32Array;
  private rootA = [0, 0, 0];
  private rootB = [0, 0, 0];

  private current: Track | null = null;
  private previous: Track | null = null;
  private blend = 1;
  private blendTime = 0;
  /** Called for each clip event the current action passes. */
  onEvent: ((name: string) => void) | null = null;

  constructor(readonly an: AnFile, readonly ani: AniFile) {
    const n = an.bones;
    this.poseA = new Float32Array(n * 4);
    this.poseB = new Float32Array(n * 4);
    this.start = Array.from({ length: n }, () => new Float32Array(16));
    this.world = Array.from({ length: n }, () => new Float32Array(16));
    this.bones = Array.from({ length: n }, () => new Float32Array(16));

    // Frame 0 is the bind pose.
    const bind = this.start.map(() => new Float32Array(16));
    for (let b = 0; b < n; b++) {
      const q = b * an.frames * 4;
      const [px, py, pz] = this.bonePosition(b);
      fromQuaternion(an.rotations, q, px, py, pz, this.local);
      const parent = an.parents[b];
      if (b > 0 && parent >= 0) multiply(this.local, bind[parent], bind[b]);
      else bind[b].set(this.local);
    }
    for (let b = 0; b < n; b++) invertRigid(bind[b], this.start[b]);
  }

  private bonePosition(b: number): [number, number, number] {
    const p = this.an.bonePositions;
    return [p[b * 3], p[b * 3 + 1], p[b * 3 + 2]];
  }

  has(name: string): boolean {
    return this.ani.actions.has(name.toLowerCase());
  }

  /** Clips begun so far, so that the same one begun again shows. */
  private plays = 0;

  /** What another game needs to show the same. */
  get state(): { clip: string; plays: number; loop: boolean; speed: number } {
    const { current } = this;
    return { clip: current?.action.name ?? "", plays: this.plays, loop: current?.loop ?? true, speed: current?.speed ?? 1 };
  }

  get actionName(): string {
    return this.current?.action.name ?? "";
  }

  /** Seconds of the clip still to come, at the fifteen frames a second Location.dll reckons with (0x1000e720). */
  get remaining(): number {
    return this.current ? Math.abs(this.current.action.end - this.current.time) / 15 : 0;
  }

  get finished(): boolean {
    return !!this.current?.done;
  }

  /** speed multiplies the clip rate, which keeps feet planted when run_speed differs from the clip. */
  play(name: string, options: { loop?: boolean; speed?: number; restart?: boolean; blend?: number } = {}): boolean {
    const action = this.ani.actions.get(name.toLowerCase());
    if (!action) return false;
    const speed = options.speed ?? 1;
    if (this.current?.action === action && !options.restart) {
      this.current.speed = speed;
      return true;
    }
    const reverse = action.type === "reverse" || action.type === "rpingpong";
    this.plays++;
    this.previous = this.current;
    this.current = {
      action,
      time: reverse ? action.end : action.start,
      speed,
      loop: options.loop ?? true,
      done: false,
    };
    const fromData = Number(action.data["blend time"]);
    this.blendTime = options.blend !== undefined ? options.blend : this.previous ? (Number.isFinite(fromData) && fromData > 0 ? Math.min(fromData, 0.3) : 0.2) : 0;
    this.blend = this.blendTime > 0 ? 0 : 1;
    return true;
  }

  /**
   * Location.dll 0x1000e440: standing still is one of several clips, played to its end, and then another is picked, each
   * as likely as its "Probability" in the .ani file says (1 where it says nothing).
   */
  rest(clips: readonly string[], random: () => number = Math.random): void {
    const { current } = this;
    if (current && clips.some((c) => c.toLowerCase() === current.action.name.toLowerCase())) {
      current.loop = false;
      current.speed = 1;
      if (!current.done) return;
    }
    const chance = (clip: string) => {
      const action = this.ani.actions.get(clip.toLowerCase());
      const given = Number.parseFloat(action?.data["probability"] ?? "1");
      return action ? Math.min(1, Math.max(0, Number.isFinite(given) ? given : 1)) : 0;
    };
    let at = random() * clips.reduce((sum, c) => sum + chance(c), 0);
    const pick = clips.find((c) => (at -= chance(c)) < 0) ?? clips.find((c) => this.has(c));
    if (pick) this.play(pick, { loop: false, restart: true });
  }

  private advance(track: Track, dt: number): void {
    const { action } = track;
    const rate = this.an.fps * action.rate * track.speed;
    const reverse = action.type === "reverse" || action.type === "rpingpong";
    const before = track.time;
    track.time += (reverse ? -1 : 1) * rate * dt;
    if (track === this.current && this.onEvent) {
      const lo = Math.min(before, track.time);
      const hi = Math.max(before, track.time);
      for (const e of action.events) {
        if (e.frame > lo && e.frame <= hi) this.onEvent(e.name);
      }
    }
    const length = action.end - action.start;
    if (length <= 0) return;
    if (!reverse && track.time > action.end) {
      if (track.loop) track.time = action.start + ((track.time - action.start) % length);
      else {
        track.time = action.end;
        track.done = true;
      }
    } else if (reverse && track.time < action.start) {
      if (track.loop) track.time = action.end - ((action.end - track.time) % length);
      else {
        track.time = action.start;
        track.done = true;
      }
    }
  }

  private sample(track: Track, pose: Float32Array, root: number[]): void {
    const { an } = this;
    const f0 = Math.min(an.frames - 1, Math.max(0, Math.floor(track.time)));
    const f1 = Math.min(an.frames - 1, f0 + 1);
    const k = track.time - f0;
    for (let b = 0; b < an.bones; b++) {
      const base = b * an.frames * 4;
      slerp(an.rotations, base + f0 * 4, an.rotations, base + f1 * 4, k, pose, b * 4);
    }
    for (let i = 0; i < 3; i++) {
      const a = an.rootPositions[f0 * 3 + i];
      root[i] = a + (an.rootPositions[f1 * 3 + i] - a) * k;
    }
  }

  /** Time goes by with nobody looking: the clip moves on and no bone is posed. */
  pass(dt: number): void {
    if (this.current) this.advance(this.current, dt);
  }

  update(dt: number): void {
    const { current, previous, an } = this;
    if (!current) return;
    this.advance(current, dt);
    this.sample(current, this.poseA, this.rootA);
    let root = this.rootA;

    if (previous && this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / this.blendTime);
      this.advance(previous, dt);
      this.sample(previous, this.poseB, this.rootB);
      for (let b = 0; b < an.bones; b++) slerp(this.poseB, b * 4, this.poseA, b * 4, this.blend, this.poseA, b * 4);
      root = this.rootB.map((v, i) => v + (this.rootA[i] - v) * this.blend);
    }

    for (let b = 0; b < an.bones; b++) {
      const [px, py, pz] = b === 0 ? root : this.bonePosition(b);
      fromQuaternion(this.poseA, b * 4, px, py, pz, this.local);
      if (b > 0) multiply(this.local, this.world[an.parents[b]], this.world[b]);
      else this.world[b].set(this.local);
      multiply(this.start[b], this.world[b], this.bones[b]);
    }
  }
}

import type { Vec3, WalkMesh } from "./walkmesh";

/**
 * The creatures Location.dll lets loose on land, by the numbers of its AddLizards, AddRats, AddEagle and AddFlys. They
 * decide only where they are and what they play; the game draws them.
 */

type Random = () => number;

/** What a creature's body plays: the clip, how fast, and whether it is held still. */
export interface Pose {
  clip: string;
  speed: number;
  loop: boolean;
  paused: boolean;
}

/** 0x10023830: a small animal that runs over the walk mesh from triangle to triangle. */
export abstract class GroundAnimal {
  readonly pos: Vec3 = { x: 0, y: 0, z: 0 };
  angle = 0;
  /** How steep the ground is along its nose, in radians. */
  tilt = 0;
  node = -1;
  protected k = 1;
  protected goal = -1;
  abstract readonly pose: Pose;

  constructor(protected readonly mesh: WalkMesh, private readonly pace: number, protected readonly random: Random) {
    this.dropAnywhere();
  }

  private randomNode(): number {
    return Math.min(this.mesh.ptc.triangleCount - 1, Math.floor(this.random() * this.mesh.ptc.triangleCount));
  }

  private dropAnywhere(): void {
    this.node = this.randomNode();
    Object.assign(this.pos, this.mesh.centre(this.node));
    this.angle = this.random() * Math.PI * 2;
    this.goal = -1;
  }

  protected goSomewhere(): void {
    this.goal = this.randomNode();
  }

  protected get going(): boolean {
    return this.goal >= 0;
  }

  protected abstract still(dt: number, near: number): void;
  protected abstract moving(dt: number, near: number): void;
  protected abstract stopped(): void;

  protected stop(): void {
    this.goal = -1;
    this.stopped();
  }

  update(dt: number, player: { x: number; z: number }): void {
    const near = Math.hypot(player.x - this.pos.x, player.z - this.pos.z);
    if (!this.going) {
      this.still(dt, near);
      return;
    }
    this.moving(dt, near);
    if (this.going) this.walk(dt);
  }

  private walk(dt: number): void {
    const { mesh, pos } = this;
    if (this.node === this.goal) return this.stop();
    const next = mesh.findPath(this.node, pos, this.goal, mesh.centre(this.goal));
    const dx = next ? next.x - pos.x : 0;
    const dz = next ? next.z - pos.z : 0;
    if (!dx && !dz) return this.stop();
    this.angle = Math.atan2(dx, dz);
    const step = this.pace * this.k * dt;
    pos.x += Math.sin(this.angle) * step;
    pos.z += Math.cos(this.angle) * step;
    this.settle();
  }

  /** SetOnPatch: the ground under it and a hand's breadth before and behind, which also tilts it. */
  private settle(): void {
    const { mesh, pos } = this;
    const at = mesh.findNode(pos);
    if (at.node < 0) {
      this.dropAnywhere();
      this.stopped();
      return;
    }
    this.node = at.node;
    const sx = Math.sin(this.angle) * 0.1;
    const sz = Math.cos(this.angle) * 0.1;
    const sample = (x: number, z: number) => {
      const s = mesh.findNode({ x, y: pos.y, z });
      return s.node < 0 ? at.y : s.y;
    };
    const ahead = sample(pos.x + sx, pos.z + sz);
    const behind = sample(pos.x - sx, pos.z - sz);
    pos.y = Math.max(at.y, ahead, behind);
    this.tilt = Math.atan2(ahead - behind, 0.2);
  }
}

/** AddLizards: always eight. They sit still for up to three and a half minutes, and dart off if stepped on. */
export class Lizard extends GroundAnimal {
  readonly pose: Pose = { clip: "run", speed: 1, loop: true, paused: true };
  private timer: number;

  constructor(mesh: WalkMesh, random: Random = Math.random) {
    super(mesh, 0.6, random);
    this.timer = 10 + random() * 200;
  }

  protected still(dt: number, near: number): void {
    this.timer -= dt;
    if (near < 1) this.go(2.4);
    else if (this.timer <= 0) this.go(1.2 + this.random() * 0.8);
  }

  private go(k: number): void {
    this.k = this.pose.speed = k;
    this.pose.paused = false;
    this.goSomewhere();
  }

  protected moving(): void {}

  protected stopped(): void {
    this.pose.paused = true;
    this.timer = 10 + this.random() * 200;
  }
}

/** AddRats: they sniff about, eat, sit up and run, and bolt from whoever comes near. */
export class Rat extends GroundAnimal {
  readonly pose: Pose = { clip: "idle", speed: 1.2, loop: true, paused: false };
  private timer: number;
  private panicked = false;

  constructor(mesh: WalkMesh, random: Random = Math.random) {
    super(mesh, 1.6, random);
    this.k = 1.2;
    this.timer = 1 + random() * 3;
  }

  get panic(): boolean {
    return this.panicked;
  }

  private play(clip: string, loop = true): void {
    Object.assign(this.pose, { clip, loop, speed: this.k, paused: false });
  }

  protected still(dt: number, near: number): void {
    if (near < 1) {
      this.panicked = true;
      this.go();
      return;
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1 + this.random() * 2;
    const pick = this.random();
    if (pick < 0.4) this.play("idle");
    else if (pick < 0.6) this.play("eat");
    else if (pick < 0.7) this.play("idle_stand", false);
    else this.go();
  }

  /** The clip that is not looped has come to its end. */
  ended(): void {
    if (this.going || this.pose.paused) return;
    this.pose.paused = true;
    this.timer = 1 + this.random() * 2;
  }

  private go(): void {
    this.timer = 3 + this.random() * 10;
    this.k = this.panicked ? 2.2 : 1;
    this.play(this.panicked ? "panic_run" : "run");
    this.goSomewhere();
  }

  protected moving(dt: number, near: number): void {
    this.timer -= dt;
    if (!this.panicked && near < 2) {
      this.panicked = true;
      this.k = 2.2;
      this.timer += 2 + this.random() * 3;
      this.play("panic_run");
    } else if (this.panicked && near > 4) {
      this.panicked = false;
      this.k = 1;
      this.play("run");
    }
    if (this.timer <= 0) this.stop();
  }

  protected stopped(): void {
    this.timer = 0.5 + this.random();
    this.k = 1;
    this.panicked = false;
    this.pose.paused = true;
  }
}

/** AddEagle: one, round and round 30 m over the middle of the place, now wide, now tighter, up and down a metre. */
export class Eagle {
  readonly pos: Vec3;
  yaw = 0;
  private t = 1;
  private rate = 1;
  private y = 0;
  private dy = 0;
  private turn = 1;
  private timer = 0;
  private angle: number;

  constructor(private readonly middle: Vec3, private readonly random: Random = Math.random) {
    this.angle = random() * Math.PI * 2;
    this.pos = { ...middle };
  }

  update(dt: number): void {
    const { random } = this;
    this.t += dt * this.rate;
    if (this.t >= 1) {
      this.t = 0;
      this.dy = Math.floor(random() * 16) * 0.13333 - 1 - this.y;
      this.rate = 1 / (2 + random() * 20);
    }
    this.timer -= dt;
    if (this.timer <= 0) {
      if (random() < 0.75) {
        this.turn = 1;
        this.timer = 10 + random() * 10;
      } else {
        this.turn = 0.4;
        this.t = 0;
        this.timer = 1 + random() * 2;
        this.rate = 1 / (1 + random());
        this.dy = -1 - this.y;
      }
    }
    this.angle += 0.1 * this.turn * dt;
    this.y += this.dy * this.rate * dt;
    this.pos.x = this.middle.x + Math.sin(this.angle) * 20;
    this.pos.y = this.middle.y + 30 + this.y;
    this.pos.z = this.middle.z + Math.cos(this.angle) * 20;
    this.yaw = this.angle + 1.57;
  }
}

/** The mean of the walk mesh's corners, which the eagle circles. */
export function middleOf(mesh: WalkMesh): Vec3 {
  const { vertices } = mesh.ptc;
  const n = vertices.length / 3;
  const sum: Vec3 = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < vertices.length; i += 3) {
    sum.x += vertices[i] / n;
    sum.y += vertices[i + 1] / n;
    sum.z += vertices[i + 2] / n;
  }
  return sum;
}

interface Sprite {
  x: number;
  y: number;
  z: number;
  size: number;
  angle: number;
  alpha: number;
  frame: number;
}

const FLY_SIGHT = 20;

/** AddFlys: one to eight round a street lamp, seen within twenty metres. */
export class Flies {
  readonly sprites: Sprite[] = [];
  private readonly flies: { ax: number; ay: number; a: number; kx: number; ky: number; k: number; frame: number; sprite: Sprite }[] = [];

  constructor(readonly x: number, readonly y: number, readonly z: number, random: Random = Math.random) {
    const n = Math.floor(random() * 8) + 1;
    const turn = () => random() * Math.PI * 2;
    const k = () => (0.8 + random() * 0.4) * (random() < 0.5 ? -1 : 1);
    for (let i = 0; i < n; i++) {
      const sprite = { x, y, z, size: 0.03, angle: 0, alpha: 0, frame: 0 };
      this.flies.push({ ax: turn(), ay: turn(), a: turn(), kx: k(), ky: k(), k: k(), frame: 0, sprite });
    }
  }

  update(dt: number, eye: Vec3): void {
    const away = Math.hypot(eye.x - this.x, eye.y - this.y, eye.z - this.z);
    this.sprites.length = 0;
    if (away > FLY_SIGHT) return;
    for (const f of this.flies) {
      f.ax += 1.3 * f.kx * dt;
      f.ay += 1.4 * f.ky * dt;
      f.a += 5.6 * f.k * dt;
      const r = (Math.sin(f.a) * 0.5 + Math.cos(f.a * f.k * 2.1) * 0.2 + 1) * 0.6;
      f.frame = (((f.frame + 25 * f.k * dt) % 4) + 4) % 4;
      const s = f.sprite;
      s.x = this.x + Math.sin(f.ax) * Math.sin(f.ay) * r;
      s.y = this.y + Math.cos(f.ax) * Math.cos(f.ay) * r;
      s.z = this.z + Math.sin(f.ax) * Math.cos(f.ay) * r;
      s.alpha = Math.min(1, 3 * (1 - away / FLY_SIGHT));
      s.frame = Math.floor(f.frame);
      s.angle += 3 * f.k * dt;
      this.sprites.push(s);
    }
  }
}

/** LocCharacterSplashes: what flies up when someone drops into the sea, 64 drops for a little over three quarters of a second. */
export class BodySplash {
  readonly sprites: Sprite[] = [];
  private readonly drops: { vx: number; vy: number; vz: number; spin: number }[] = [];
  private t = 0;

  constructor(x: number, y: number, z: number, random: Random = Math.random) {
    for (let i = 0; i < 64; i++) {
      const a = random() * Math.PI * 2;
      const r = random() * 0.28;
      this.drops.push({ vx: Math.sin(a) * 0.3, vy: 1 + random() * 3, vz: Math.cos(a) * 0.3, spin: (Math.floor(random() * 8) / 7 - 0.5) * 0.2 });
      this.sprites.push({ x: x + Math.sin(a) * r, y, z: z + Math.cos(a) * r, size: 0.5 + random() * 0.5, angle: 0, alpha: 0, frame: 0 });
    }
  }

  get done(): boolean {
    return this.t >= 1;
  }

  update(seconds: number): void {
    const dt = seconds * 0.9;
    const { t } = this;
    const alpha = (t < 0.1 ? t * 10 : t > 0.5 ? 1 - (t - 0.5) * 2 : 1) * (51 / 255);
    this.sprites.forEach((s, i) => {
      const d = this.drops[i];
      s.x += d.vx * dt;
      s.y += d.vy * dt;
      s.z += d.vz * dt;
      s.alpha = Math.max(0, alpha);
      s.angle += d.spin * dt;
      d.vy -= 9.8 * dt;
    });
    this.t += 1.4 * dt;
  }
}

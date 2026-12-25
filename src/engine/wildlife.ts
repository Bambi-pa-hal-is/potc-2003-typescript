import * as THREE from "three";
import type { Lighting } from "./assets";
import { Character } from "./character";
import { Eagle, Flies, type GroundAnimal, Lizard, middleOf, type Pose, Rat } from "./landanimals";
import type { Vec3, WalkMesh } from "./walkmesh";

/** What LoadLocation's block on animals decides for one visit. */
export interface WildlifePlan {
  eagle: boolean;
  lizards: boolean;
  rats: number;
}

export interface WildlifeWeather {
  day: boolean;
  rain: boolean;
  storm: boolean;
  fog: number;
  wind: number;
}

/** The dice of locations_loader.c, by the kind of place. */
export function planWildlife(type: string, w: WildlifeWeather, random: () => number = Math.random): WildlifePlan {
  const rand = (n: number) => Math.floor(random() * (n + 1));
  const calm = !w.storm && w.fog <= 0.008 && w.wind <= 10;
  const plan: WildlifePlan = { eagle: false, lizards: false, rats: 0 };
  const kind = type.toLowerCase(); // the scripts compare without regard to case, and write "dungeon" both ways
  if (kind === "jungle") {
    plan.eagle = rand(100) < 80 && calm && w.day && !w.rain;
    plan.lizards = rand(100) < 95 && calm;
    if (rand(100) < 50) {
      if (!w.day) plan.rats = 1 + rand(4);
      else if (rand(100) < 50) plan.rats = 1 + rand(2);
    }
  } else if (kind === "dungeon") {
    if (rand(100) < 95) plan.rats = 16 + rand(16);
  } else if (kind === "jail") {
    if (rand(100) < 75) plan.rats = 1 + rand(3);
  } else if (kind === "town") {
    if (rand(100) < 35 && calm) plan.rats = w.day ? 1 + rand(2) : 2 + rand(4);
  }
  return plan;
}

const LIZARDS = 8; // AddLizards makes that many, whatever it is told
const MAX_RATS = 32;
/** How far an animal walks before the ground under it is looked for again: the ray through the models is the dear part. */
const GROUND_STEP = 0.15;

interface Body {
  animal: GroundAnimal;
  character: Character;
  pose: string;
  lift: number;
  at: Vec3 | null;
}

export class Wildlife {
  readonly bodies: Body[] = [];
  readonly flies: Flies[] = [];
  eagle: { flight: Eagle; character: Character } | null = null;

  /** `ground`: how much higher or lower than the walk mesh the models themselves are at a point. */
  constructor(private readonly parent: THREE.Object3D, private readonly ground: (at: Vec3) => number) {}

  async release(plan: WildlifePlan, mesh: WalkMesh, lighting: Lighting): Promise<void> {
    const add = async (model: string, make: () => GroundAnimal, count: number) => {
      const made = await Promise.all(Array.from({ length: count }, () => Character.load(model, model, lighting, "Animals")));
      for (const character of made) {
        if (!character) continue;
        character.group.name = model;
        character.group.rotation.order = "YXZ";
        this.parent.add(character.group);
        this.bodies.push({ animal: make(), character, pose: "", lift: 0, at: null });
      }
    };
    if (plan.lizards) await add("lizard", () => new Lizard(mesh), LIZARDS);
    if (plan.rats) await add("rat", () => new Rat(mesh), Math.min(MAX_RATS, plan.rats));
    if (plan.eagle) {
      const character = await Character.load("eagle", "eagle", lighting, "Animals");
      if (character) {
        character.group.name = "eagle";
        character.animator.play("flight");
        this.parent.add(character.group);
        this.eagle = { flight: new Eagle(middleOf(mesh)), character };
      }
    }
  }

  private animate(body: Body, pose: Pose, dt: number): void {
    const { animator } = body.character;
    const key = `${pose.clip}/${pose.loop}`;
    const changed = body.pose !== key;
    if (changed || !pose.paused) animator.play(pose.clip, { loop: pose.loop, speed: pose.speed, restart: changed });
    body.pose = key;
    // One that sits still is posed once and left so.
    if (!pose.paused || changed) body.character.update(pose.paused ? 0 : dt);
    if (!pose.loop && animator.finished && body.animal instanceof Rat) {
      body.animal.ended();
      body.pose = ""; // the next time it sits up is from the start
    }
  }

  update(dt: number, player: Vec3, eye: Vec3): void {
    for (const body of this.bodies) {
      const { animal, character } = body;
      animal.update(dt, player);
      this.animate(body, animal.pose, dt);
      const { pos } = animal;
      if (!body.at || Math.hypot(pos.x - body.at.x, pos.z - body.at.z) > GROUND_STEP) {
        body.at = { ...pos };
        body.lift = this.ground(pos);
      }
      character.group.position.set(pos.x, pos.y + body.lift, pos.z);
      character.group.rotation.set(-animal.tilt, animal.angle, 0);
    }
    if (this.eagle) {
      const { flight, character } = this.eagle;
      flight.update(dt);
      character.update(dt);
      character.group.position.set(flight.pos.x, flight.pos.y, flight.pos.z);
      character.group.rotation.y = flight.yaw;
    }
    for (const f of this.flies) f.update(dt, eye);
  }

  dispose(): void {
    for (const { character } of [...this.bodies, ...(this.eagle ? [this.eagle] : [])]) {
      character.group.removeFromParent();
      character.dispose();
    }
    this.bodies.length = 0;
    this.flies.length = 0;
    this.eagle = null;
  }
}

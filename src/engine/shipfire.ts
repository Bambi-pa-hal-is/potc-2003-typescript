import * as THREE from "three";
import { getTexture } from "./assets";
import { depthCheck } from "./splash";

/** The world's depth and the screen size, for particles drawn after the sea to hide behind nearer things. */
export interface AfterSeaDepth {
  sceneDepth: { value: THREE.Texture | null };
  viewport: { value: THREE.Vector2 };
}

/**
 * A burning ship's flames and smoke, from [ship_fire] and [ship_smoke] in INI/PARTICLES/ship_fire.ini.
 * The original's PARTICLES.dll is not ported: this is a small emitter fed the same texture, emission
 * rate, lifetime and size and alpha keys. Speed is speed x key_pspeed per millisecond.
 */

interface Spec {
  texture: string;
  /** emissiontime, as seconds between particles. */
  every: number;
  life: number;
  /** key_alpha: [value, seconds]. */
  alpha: [number, number][];
  /** key_psize: [metres, seconds]. */
  size: [number, number][];
  /** key_pspeed x speed, as [metres a second, seconds]. */
  rise: [number, number][];
  blending: THREE.Blending;
}

const FLAME: Spec = {
  texture: "fire3.tga",
  every: 0.1,
  life: 3,
  alpha: [[0.7, 0], [0.25, 2], [0, 3]],
  size: [[0, 0], [4, 3]],
  rise: [[0, 0], [1.6, 3]],
  blending: THREE.AdditiveBlending,
};

const SMOKE: Spec = {
  texture: "smoke9.tga",
  every: 0.25,
  life: 10,
  alpha: [[0, 0], [0, 1.5], [0.6, 3], [0, 10]],
  size: [[0, 0], [4, 3], [7, 8]],
  rise: [[0, 0], [0.2, 0.5], [2, 3]],
  blending: THREE.NormalBlending,
};

/** A key track at a time, as the particle system interpolates it. */
export function keyAt(keys: [number, number][], time: number): number {
  for (let i = 1; i < keys.length; i++) {
    const [a, ta] = keys[i - 1];
    const [b, tb] = keys[i];
    if (time <= tb) return a + ((b - a) * (time - ta)) / (tb - ta || 1);
  }
  return keys[keys.length - 1][0];
}

interface Particle {
  sprite: THREE.Sprite;
  age: number;
}

class Emitter {
  private readonly pool: Particle[] = [];
  private next = 0;
  private parent: THREE.Object3D | null = null;

  dispose(): void {
    for (const p of this.pool) {
      this.parent?.remove(p.sprite);
      (p.sprite.material as THREE.Material).dispose();
    }
  }

  constructor(
    private readonly spec: Spec,
    parent: THREE.Object3D,
    count: number,
    depth?: AfterSeaDepth,
  ) {
    for (let i = 0; i < count; i++) {
      const material = new THREE.SpriteMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: !depth, fog: false, blending: spec.blending });
      if (depth) {
        // Drawn after the sea, which otherwise painted over them: hidden only where the world is nearer.
        material.onBeforeCompile = (shader) => {
          shader.uniforms.sceneDepth = depth.sceneDepth;
          shader.uniforms.viewport = depth.viewport;
          shader.fragmentShader = depthCheck + shader.fragmentShader.replace("void main() {", "void main() {\n  hideBehindWorld();");
        };
        material.customProgramCacheKey = () => "fire-after-sea";
      }
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      parent.add(sprite);
      this.pool.push({ sprite, age: spec.life });
      this.parent = parent;
    }
    void getTexture(spec.texture).then((map) => {
      if (!map) return;
      for (const p of this.pool) {
        (p.sprite.material as THREE.SpriteMaterial).map = map;
        (p.sprite.material as THREE.SpriteMaterial).needsUpdate = true;
      }
    });
  }

  emit(x: number, y: number, z: number): void {
    const p = this.pool[this.next];
    this.next = (this.next + 1) % this.pool.length;
    p.age = 0;
    p.sprite.position.set(x, y, z);
    p.sprite.visible = true;
  }

  update(dt: number): void {
    const { spec } = this;
    for (const p of this.pool) {
      if (p.age >= spec.life) {
        p.sprite.visible = false;
        continue;
      }
      p.age += dt;
      p.sprite.position.y += keyAt(spec.rise, p.age) * dt;
      p.sprite.scale.setScalar(keyAt(spec.size, p.age) || 0.01);
      (p.sprite.material as THREE.SpriteMaterial).opacity = keyAt(spec.alpha, p.age);
    }
  }
}

const MAX_BURNING = 4;

export class FireEffects {
  private readonly flame: Emitter;
  private readonly smoke: Emitter;
  private flameClock = 0;
  private smokeClock = 0;

  constructor(parent: THREE.Object3D, depth?: AfterSeaDepth) {
    // particles_num is 30 and 40 for one fire. Four at once is plenty on one screen.
    this.flame = new Emitter(FLAME, parent, 30 * MAX_BURNING, depth);
    this.smoke = new Emitter(SMOKE, parent, 40 * MAX_BURNING, depth);
  }

  dispose(): void {
    this.flame.dispose();
    this.smoke.dispose();
  }

  update(dt: number, burning: { x: number; y: number; z: number }[]): void {
    this.flameClock += dt;
    this.smokeClock += dt;
    const shown = burning.slice(0, MAX_BURNING);
    if (this.flameClock >= FLAME.every) {
      this.flameClock = 0;
      for (const b of shown) this.flame.emit(b.x, b.y, b.z);
    }
    if (this.smokeClock >= SMOKE.every) {
      this.smokeClock = 0;
      for (const b of shown) this.smoke.emit(b.x, b.y, b.z);
    }
    this.flame.update(dt);
    this.smoke.update(dt);
  }
}

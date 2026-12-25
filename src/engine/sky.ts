/**
 * WEATHER.dll's Sky, SunGlow and the rainbow of its Rain: the box that turns, the sun's glow that fades behind a
 * sail, the flares of the lens and the bow after the rain. All stay with the eye.
 */
import * as THREE from "three";
import type { Obj } from "../script/vm";
import { getTexture } from "./assets";
import { skyFragment, skyVertex } from "./shaders";

/** What the "sea_reflection" layer holds, and what is drawn over everything else with no regard to depth. */
export const REFLECTED_LAYER = 2;
export const LAST_LAYER = 3;

/** Half the box as drawn here. The original's is Sky.Size, 1000 in every weather; only its direction shows. */
const BOX = 3000;
/** The fog's dome in SKY's own buffer. */
const DOME = 2000;
/** SKY::Realize sets the sky at a sixth of the eye's height. */
const EYE_SHARE = 1 / 6;
/** What a sail between the eye and the sun leaves of the glow. */
const THROUGH_SAILS = 0.2;
/** The flares come and go in an eighth of a second. */
const FLARE_SPEED = 8;
const RAINBOW = { x: 608, y: 350, z: 1368, size: 1600, color: 0x0f / 255 };

/** One "pos,size,tex,colour" of SunGlow.Flares. */
export interface Flare {
  /** 1 at the sun, down to 0 at Flare.Dist past it. */
  along: number;
  size: number;
  picture: number;
  color: [number, number, number];
}

export interface SkySettings {
  dir: string;
  size: number;
  angle: number;
  /** Radians a second. */
  turn: number;
  glow: { distance: number; size: number; turn: number; decay: number; texture: string } | null;
  flares: { distance: number; scale: number; columns: number; rows: number; texture: string; list: Flare[] } | null;
  rainbow: string | null;
}

export function parseFlare(text: string): Flare | null {
  const [along, size, picture, color] = text.split(",").map((t) => t.trim());
  const rgb = parseInt(color, 16);
  if (![along, size, picture].every((v) => v !== "" && Number.isFinite(Number(v))) || !Number.isFinite(rgb)) return null;
  return { along: Number(along), size: Number(size), picture: Number(picture), color: [((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255] };
}

/** The scripts' own Sky, SunGlow and Rain objects, as WhrSky.c, WhrSun.c and WhrRain.c fill them. */
export function skySettings(dir: string, sky?: Obj, sun?: Obj, rain?: Obj): SkySettings {
  const n = (from: Obj | undefined, key: string, fallback: number) => (from?.has(key) ? Number(from.get(key)) || 0 : fallback);
  const file = (from: Obj, key: string) => from.get(key).replace(/\\/g, "/");
  const flares = sun?.has("Flare.Texture") ? [...(sun.path("Flares", false)?.children.keys() ?? [])].map((k) => parseFlare(sun.get(`Flares.${k}`))) : [];
  return {
    dir,
    size: n(sky, "Size", 1000) || 1000,
    angle: n(sky, "Angle", 0),
    turn: n(sky, "RotateSpeed", 0),
    glow: sun?.has("Glow.Texture")
      ? { distance: n(sun, "Glow.Dist", 3500), size: n(sun, "Glow.Size", 1250), turn: n(sun, "Glow.RotateSpeed", 1), decay: n(sun, "Glow.DecayTime", 8), texture: file(sun, "Glow.Texture") }
      : null,
    flares: sun && flares.length
      ? { distance: n(sun, "Flare.Dist", 3500), scale: n(sun, "Flare.Scale", 2), columns: n(sun, "Flare.TexSizeX", 2), rows: n(sun, "Flare.TexSizeY", 2), texture: file(sun, "Flare.Texture"), list: flares.filter((f) => f !== null) }
      : null,
    rainbow: rain && Number(rain.get("Rainbow.Enable")) ? file(rain, "Rainbow.Texture") : null,
  };
}

/** SunGlow's alpha: it follows whether the sun is seen, and behind a sail alone it keeps a fifth. */
export function glowAlpha(alpha: number, dt: number, decay: number, hidden: { solid: boolean; sails: boolean }): number {
  const seen = !hidden.solid && !hidden.sails;
  const next = Math.max(0, Math.min(1, alpha + (seen ? 1 : -1) * dt * decay));
  return Math.max(next, !hidden.solid && hidden.sails ? THROUGH_SAILS : 0);
}

/**
 * Where a flare hangs: from the sun's glow towards the middle of the view, half a Flare.Dist ahead of the eye, and on
 * past it. The eye, the sun's way and the view's are all in game coordinates.
 */
export function flarePlace(along: number, eye: THREE.Vector3, sun: THREE.Vector3, look: THREE.Vector3, glowDistance: number, distance: number): THREE.Vector3 {
  const from = eye.clone().addScaledVector(sun, glowDistance);
  const way = eye.clone().addScaledVector(look, distance / 2).sub(from).normalize();
  return from.addScaledVector(way, (1 - along) * distance);
}

const additive = (map: THREE.Texture, depthTest: boolean) =>
  new THREE.SpriteMaterial({
    map, depthTest, depthWrite: false, fog: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });

/** One place's sky, in game coordinates. */
export class Heavens {
  readonly group = new THREE.Group();
  private readonly box: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial> | null = null;
  /** sunglow_z, half as bright behind what hides the sun, and sunglow_noz over it all while it is seen. */
  private readonly behind: THREE.Sprite | null = null;
  private readonly front: THREE.Sprite | null = null;
  private readonly flares: { sprite: THREE.Sprite; flare: Flare }[] = [];
  private readonly bow: THREE.Sprite | null = null;
  private angle: number;
  /** m_fAlpha and the flares' own. */
  alpha = 0;
  private flareAlpha = 0;

  private constructor(
    readonly settings: SkySettings,
    private readonly sun: THREE.Vector3,
    fog: { color: THREE.Color; height: number },
    pictures: Record<"side" | "up" | "glow" | "flares" | "rainbow", THREE.Texture | null>,
  ) {
    this.angle = settings.angle;
    const { side, up, glow, flares, rainbow } = pictures;
    if (side && up) {
      this.box = new THREE.Mesh(
        new THREE.BoxGeometry(2 * BOX, 2 * BOX, 2 * BOX),
        new THREE.ShaderMaterial({
          side: THREE.DoubleSide,
          depthWrite: false,
          uniforms: {
            skySide: { value: side }, skyUp: { value: up }, fogColor: { value: fog.color }, fogHeight: { value: fog.height },
            skyAngle: { value: 0 }, fogDrop: { value: 0 }, mirrored: { value: false },
          },
          vertexShader: skyVertex,
          fragmentShader: skyFragment,
        }),
      );
      this.box.frustumCulled = false;
      this.box.renderOrder = -1;
      this.box.layers.enable(REFLECTED_LAYER);
      this.group.add(this.box);
    }
    if (glow && settings.glow) {
      const sprite = (depthTest: boolean) => {
        const s = new THREE.Sprite(additive(glow, depthTest));
        s.scale.setScalar(settings.glow!.size * 2);
        this.group.add(s);
        return s;
      };
      this.behind = sprite(true);
      this.front = sprite(false);
      this.front.layers.set(LAST_LAYER);
      for (const s of [this.behind, this.front]) s.layers.enable(REFLECTED_LAYER);
      this.front.renderOrder = 1000;
    }
    if (flares && settings.flares) {
      const { columns, rows, scale, list } = settings.flares;
      for (const flare of list) {
        const map = flares.clone();
        map.repeat.set(1 / columns, 1 / rows);
        map.offset.set((flare.picture % columns) / columns, 1 - (1 + Math.floor(flare.picture / columns)) / rows);
        const sprite = new THREE.Sprite(additive(map, false));
        sprite.scale.setScalar(flare.size * scale * 2);
        sprite.layers.set(LAST_LAYER);
        sprite.renderOrder = 1001;
        this.group.add(sprite);
        this.flares.push({ sprite, flare });
      }
    }
    if (rainbow) {
      this.bow = new THREE.Sprite(additive(rainbow, true));
      this.bow.material.color.setScalar(RAINBOW.color);
      this.bow.scale.setScalar(RAINBOW.size * 2);
      this.group.add(this.bow);
    }
  }

  static async load(settings: SkySettings, sun: [number, number, number], fog: { color: THREE.Color; height: number }): Promise<Heavens> {
    const { dir, glow, flares, rainbow } = settings;
    const [side, up, glowMap, flareMap, bow] = await Promise.all([
      getTexture(`${dir}sky_side.tga`),
      getTexture(`${dir}sky_up.tga`),
      glow && getTexture(glow.texture),
      flares && getTexture(flares.texture),
      rainbow ? getTexture(rainbow) : null,
    ]);
    for (const t of [side, up]) if (t) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return new Heavens(settings, new THREE.Vector3(...sun), fog, { side, up, glow: glowMap, flares: flareMap, rainbow: bow });
  }

  get hasSun(): boolean {
    return !!this.front || this.flares.length > 0;
  }

  /** eye and look are in game coordinates. inView is whether the sun is within the picture's four sides. */
  update(dt: number, eye: THREE.Vector3, look: THREE.Vector3, inView: boolean, hidden: { solid: boolean; sails: boolean }): void {
    const { settings, sun } = this;
    this.angle += settings.turn * dt;
    if (this.box) this.box.material.uniforms.skyAngle.value = this.angle;
    this.alpha = glowAlpha(this.alpha, dt, settings.glow?.decay ?? FLARE_SPEED, hidden);
    this.flareAlpha = Math.max(0, Math.min(1, this.flareAlpha + (inView ? 1 : -1) * dt * FLARE_SPEED));
    this.place(eye, look);
    if (!this.behind || !this.front || !settings.glow) return;
    this.behind.material.color.setScalar(0.5 * (1 - this.alpha));
    this.front.material.color.setScalar(this.alpha);
    // SunGlow::Realize: the cosine and sine of the camera's yaw against the sun, times RotateSpeed.
    const across = Math.hypot(look.x, look.z) || 1;
    const turn = ((look.z * sun.x + look.x * sun.z) / across) * settings.glow.turn;
    this.behind.material.rotation = this.front.material.rotation = turn;
  }

  private place(eye: THREE.Vector3, look?: THREE.Vector3): void {
    const { settings, sun } = this;
    if (this.box) {
      const drop = eye.y * (1 - EYE_SHARE) * BOX;
      this.box.position.set(eye.x, eye.y - drop / settings.size, eye.z);
      this.box.material.uniforms.fogDrop.value = drop / settings.size - drop / DOME;
    }
    const far = settings.glow?.distance ?? 0;
    for (const s of [this.behind, this.front]) s?.position.copy(eye).addScaledVector(sun, far);
    this.bow?.position.set(eye.x + RAINBOW.x, RAINBOW.y, eye.z + RAINBOW.z);
    if (!look || !settings.flares) return;
    const power = this.alpha * this.flareAlpha;
    for (const { sprite, flare } of this.flares) {
      sprite.visible = power > 0;
      sprite.position.copy(flarePlace(flare.along, eye, sun, look, far, settings.flares.distance));
      sprite.material.color.setRGB(flare.color[0] * power, flare.color[1] * power, flare.color[2] * power);
    }
  }

  /** The sky as the sea's cube map sees it, from as far below the water as the eye is above, and back again. */
  mirror(eye: THREE.Vector3, draw: () => void): void {
    const mirrored = this.box?.material.uniforms.mirrored;
    if (mirrored) mirrored.value = true;
    this.place(new THREE.Vector3(eye.x, -eye.y, eye.z));
    this.group.updateMatrixWorld(true);
    draw();
    if (mirrored) mirrored.value = false;
    this.place(eye);
    this.group.updateMatrixWorld(true);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.box?.geometry.dispose();
    this.box?.material.dispose();
    for (const s of [this.behind, this.front, this.bow]) s?.material.dispose();
    for (const { sprite } of this.flares) {
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
  }
}

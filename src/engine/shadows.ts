import * as THREE from "three";
import { quadVertex, shadowBlurFragment, shadowCasterFragment, shadowCasterVertex, shadowReceiverFragment, shadowReceiverVertex } from "./shaders";

/**
 * A port of Shadow::Realize in shadow.dll. Each character near the camera is drawn into a 128x128 texture
 * from the light, framed on the model, blurred by shadow_smooth, and laid over the collision polygons
 * under it with shadow_draw. Coordinates are the game's unless a name says display.
 */

const TEXTURE_SIZE = 128;
const NEAR_BLEND = 8;
const FAR_BLEND = 16;
const MAX_LIGHT_Y = -0.6; // the sun is never treated as lower than this
const LIGHT_DISTANCE = 100;
const MAX_SHADOWS = 8;
const MAX_VERTICES = 3072;

export type V3 = [number, number, number];

const length = (v: V3) => Math.hypot(v[0], v[1], v[2]);
const unit = (v: V3): V3 => {
  const l = length(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Which way the light travels, from the direction towards the sun, kept from going too shallow. */
export function lightTravel(towardsSun: V3): V3 {
  const d = unit([-towardsSun[0], -towardsSun[1], -towardsSun[2]]);
  return unit([d[0], Math.min(d[1], MAX_LIGHT_Y), d[2]]);
}

/**
 * The sphere of polygons to search. ray is how far along the 100 m from the head the ground lies, as
 * col->Trace returns it, or more than 1 with nothing there.
 */
export function shadowReach(head: V3, travel: V3, ray: number): { center: V3; radius: number } {
  if (ray <= 1) {
    const r = Math.max(0.04, Math.min(0.1, ray));
    return { center: along(head, travel, 0.5 * r * LIGHT_DISTANCE), radius: r * 50 };
  }
  return { center: along(head, travel, 4), radius: 8 };
}

/** Shadow fades as the character stands in the shade of something: from ten rays towards the light. */
export function stepShading(shading: number, sunlit: number, dt: number): number {
  const next = sunlit <= 0.5 ? shading - dt : shading + dt;
  return Math.max(0.2, Math.max(sunlit, Math.min(next, 1)));
}

/** nearBlend and farBlend: how much shows at this distance from the camera, or null past the end. */
export function distanceFade(distance: number): number | null {
  if (distance > FAR_BLEND) return null;
  if (distance <= NEAR_BLEND) return 1;
  return 1 - (distance - NEAR_BLEND) / (FAR_BLEND - NEAR_BLEND);
}

/** AddPoly: a polygon takes the shadow if the camera, the light and the model are all on its one side. */
export function takesShadow(a: V3, b: V3, c: V3, camera: V3, light: V3, model: V3): boolean {
  const n = unit(cross(sub(b, a), sub(c, a)));
  const d = dot(n, a);
  const toLight = dot(n, light) - d;
  if ((dot(n, camera) - d) * toLight < 0) return false;
  return (dot(n, model) - d) * toLight >= 0;
}

interface Slot {
  blurred: THREE.WebGLRenderTarget;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  positions: Float32Array;
}

/** What Shadow needs to know of a character. */
export interface ShadowCaster {
  readonly group: THREE.Group;
  readonly radius: number;
  readonly geometries: THREE.BufferGeometry[];
}

interface Plan {
  caster: ShadowCaster;
  object: V3;
  light: V3;
  travel: V3;
  center: V3;
  radius: number;
  shade: number;
  distance: number;
}

export class ShadowSystem {
  private readonly slots: Slot[] = [];
  private readonly sharp: THREE.WebGLRenderTarget;
  private readonly casterMaterial: THREE.ShaderMaterial;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly casterScene = new THREE.Scene();
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly lightCamera = new THREE.PerspectiveCamera(10, 1, 0.1, 1000);
  private readonly shading = new WeakMap<ShadowCaster, number>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly clear = new THREE.Color();
  private readonly triangle = new THREE.Vector3();

  /** head and foot are Shadow.Density.Head and Foot as 0..1 colours. */
  constructor(
    scene: THREE.Scene,
    private readonly head: V3,
    private readonly foot: V3,
  ) {
    this.raycaster.firstHitOnly = true;
    const options = { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.sharp = new THREE.WebGLRenderTarget(TEXTURE_SIZE, TEXTURE_SIZE, options);
    this.casterMaterial = new THREE.ShaderMaterial({
      vertexShader: shadowCasterVertex,
      fragmentShader: shadowCasterFragment,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      uniforms: { density: { value: new THREE.Vector3(...this.foot) } },
    });
    this.blurMaterial = new THREE.ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: shadowBlurFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        map: { value: this.sharp.texture },
        spacing: { value: 1.5 / (TEXTURE_SIZE - 1) },
        headDensity: { value: new THREE.Vector3(...this.head) },
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blurMaterial);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    for (let i = 0; i < MAX_SHADOWS; i++) {
      const blurred = new THREE.WebGLRenderTarget(TEXTURE_SIZE, TEXTURE_SIZE, options);
      const positions = new Float32Array(MAX_VERTICES * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      const material = new THREE.ShaderMaterial({
        vertexShader: shadowReceiverVertex,
        fragmentShader: shadowReceiverFragment,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        // shadow_draw: SrcBlend zero, DestBlend invsrccolor, ZBias 1.
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.OneMinusSrcColorFactor,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
        uniforms: {
          map: { value: blurred.texture },
          lightMatrix: { value: new THREE.Matrix4() },
          shade: { value: 1 },
          cutPlane: { value: new THREE.Vector4() },
        },
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      this.slots.push({ blurred, mesh, material, positions });
    }
  }

  hide(): void {
    for (const slot of this.slots) slot.mesh.visible = false;
  }

  /** col->Trace: how far along from..to the first polygon lies, or 2 with none. */
  private trace(from: V3, to: V3, colliders: THREE.Mesh[]): number {
    const direction = sub(to, from);
    const distance = length(direction);
    const { raycaster } = this;
    raycaster.set(new THREE.Vector3(...from), new THREE.Vector3(...unit(direction)));
    raycaster.far = distance;
    let best = 2;
    for (const collider of colliders) {
      const hit = raycaster.intersectObject(collider, false)[0];
      if (hit) best = Math.min(best, hit.distance / distance);
    }
    return best;
  }

  private plan(caster: ShadowCaster, towardsSun: V3, eye: V3, fog: number, dt: number, colliders: THREE.Mesh[]): Plan | null {
    const p = caster.group.position;
    const foot: V3 = [p.x, p.y, p.z];
    const object: V3 = [p.x, p.y + caster.radius, p.z];
    const head: V3 = [p.x, p.y + caster.radius * 2, p.z];
    const travel = lightTravel(towardsSun);
    const light = along(object, travel, -LIGHT_DISTANCE);
    const ray = this.trace(head, along(head, travel, LIGHT_DISTANCE), colliders);
    const { center, radius } = shadowReach(head, travel, ray);
    const distance = length(sub(center, eye));
    const fade = distanceFade(distance);
    if (fade === null) return null;
    let sunlit = 0;
    for (let i = 0; i < 10; i++) {
      const point: V3 = [foot[0], foot[1] + caster.radius * 0.111 * i, foot[2]];
      if (this.trace(point, light, colliders) > 1) sunlit += 0.1;
    }
    const shading = stepShading(this.shading.get(caster) ?? 1, sunlit, dt);
    this.shading.set(caster, shading);
    const shade = shading * fade * Math.exp(-fog * 3 * distance);
    return { caster, object, light, travel, center, radius, shade, distance };
  }

  /** The polygons in reach that pass AddPoly, written into the slot in display space. */
  private gather(plan: Plan, slot: Slot, eye: V3, colliders: THREE.Mesh[]): number {
    const { center, radius, light, object } = plan;
    const { positions } = slot;
    const sphere = new THREE.Sphere(new THREE.Vector3(...center), radius);
    const closest = this.triangle;
    let count = 0;
    for (const collider of colliders) {
      const tree = (collider.geometry as THREE.BufferGeometry & { boundsTree?: { shapecast(c: unknown): unknown } }).boundsTree;
      tree?.shapecast({
        intersectsBounds: (box: THREE.Box3) => box.intersectsSphere(sphere),
        intersectsTriangle: (t: THREE.Triangle) => {
          if (count + 3 > MAX_VERTICES) return true;
          t.closestPointToPoint(sphere.center, closest);
          if (closest.distanceToSquared(sphere.center) > radius * radius) return false;
          const v: V3[] = [t.a, t.b, t.c].map((c) => [c.x, c.y, c.z]);
          if (!takesShadow(v[0], v[1], v[2], eye, light, object)) return false;
          for (const c of v) {
            positions[count * 3] = c[0];
            positions[count * 3 + 1] = c[1];
            positions[count * 3 + 2] = -c[2];
            count++;
          }
          return false;
        },
      });
    }
    return count;
  }

  private draw(renderer: THREE.WebGLRenderer, plan: Plan, slot: Slot, eye: V3, colliders: THREE.Mesh[]): void {
    const { caster, object, light, travel } = plan;
    const camera = this.lightCamera;
    const span = length(sub(object, light));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan((1.2 * caster.radius) / span));
    camera.updateProjectionMatrix();
    camera.position.set(light[0], light[1], -light[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(object[0], object[1], -object[2]);
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

    const { casterScene } = this;
    casterScene.clear();
    caster.group.updateWorldMatrix(true, false);
    for (const geometry of caster.geometries) {
      const mesh = new THREE.Mesh(geometry, this.casterMaterial);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(caster.group.matrixWorld);
      casterScene.add(mesh);
    }
    renderer.setRenderTarget(this.sharp);
    renderer.render(casterScene, camera);
    renderer.setRenderTarget(slot.blurred);
    renderer.render(this.quadScene, this.quadCamera);

    const count = this.gather(plan, slot, eye, colliders);
    slot.mesh.visible = count >= 3;
    const { uniforms } = slot.material;
    (uniforms.lightMatrix.value as THREE.Matrix4).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.shade.value = plan.shade;
    // planes[4]: nothing more than half a metre towards the light takes the shadow.
    const toward = unit([-travel[0], 0, -travel[2]]);
    const limit = dot(toward, along(object, toward, 0.5));
    (uniforms.cutPlane.value as THREE.Vector4).set(toward[0], toward[1], -toward[2], limit);
    const attribute = slot.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    attribute.needsUpdate = true;
    slot.mesh.geometry.setDrawRange(0, count);
  }

  update(
    renderer: THREE.WebGLRenderer,
    casters: ShadowCaster[],
    towardsSun: V3,
    eye: V3,
    fog: number,
    dt: number,
    colliders: THREE.Mesh[],
  ): void {
    const plans: Plan[] = [];
    for (const caster of casters) {
      const dx = caster.group.position.x - eye[0];
      const dz = caster.group.position.z - eye[2];
      if (dx * dx + dz * dz > (FAR_BLEND + 8) ** 2) continue; // no point tracing rays for these
      const plan = this.plan(caster, towardsSun, eye, fog, dt, colliders);
      if (plan) plans.push(plan);
    }
    plans.sort((a, b) => a.distance - b.distance);

    renderer.getClearColor(this.clear);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    this.slots.forEach((slot, i) => {
      const plan = plans[i];
      if (plan) this.draw(renderer, plan, slot, eye, colliders);
      else slot.mesh.visible = false;
    });
    renderer.setClearColor(this.clear, alpha);
  }
}

import { dyeShirt } from "./shirt";
import * as THREE from "three";
import { parseAn, parseAni, type AnFile, type AniFile } from "../formats/an";
import { parseGm, vertexLayout, OBJ_VISIBLE, type GmFile, type GmLabel, type GmVertexBuffer } from "../formats/gm";
import { loadStaticModel, makeMaterial, type Lighting } from "./assets";
import { applyPatchActions } from "./patchActions";
import { Animator, attachmentMatrix } from "./skeleton";
import { gameFile, gameText } from "./vfs";

const models = new Map<string, Promise<GmFile | null>>();
const animations = new Map<string, Promise<{ an: AnFile; ani: AniFile } | null>>();
const weapons = new Map<string, Promise<THREE.Group | null>>();

function loadGm(model: string, folder = "Characters"): Promise<GmFile | null> {
  const key = model.toLowerCase();
  let hit = models.get(key);
  if (!hit) {
    hit = gameFile(`RESOURCE/MODELS/${folder}/${model}.gm`).then((b) => (b ? parseGm(b) : null));
    models.set(key, hit);
  }
  return hit;
}

/** Clips run to megabytes per skeleton, so every character of a kind shares one copy. */
function loadAnimation(name: string): Promise<{ an: AnFile; ani: AniFile } | null> {
  const key = name.toLowerCase();
  let hit = animations.get(key);
  if (!hit) {
    hit = (async () => {
      const text = await gameText(`RESOURCE/animation/${name}.ani`);
      if (!text) return null;
      const ani = parseAni(text);
      applyPatchActions(ani, name);
      const buffer = await gameFile(`RESOURCE/animation/${ani.animation}`);
      return buffer ? { an: parseAn(buffer), ani } : null;
    })();
    animations.set(key, hit);
  }
  return hit;
}

function loadWeapon(item: string, lighting: Lighting): Promise<THREE.Group | null> {
  const key = item.toLowerCase();
  let hit = weapons.get(key);
  if (!hit) {
    hit = loadStaticModel(`RESOURCE/MODELS/Ammo/${item}`, "", "Ammo", lighting, "ammo").then((m) => {
      if (!m) return null;
      const point = (name: string) => m.gm.labels.find((l) => l.name.toLowerCase() === name)?.matrix.slice(12, 15);
      const [start, end] = [point("start"), point("end")];
      if (start && end) m.group.userData.edge = [...start, ...end]; // blade.dll's two ends of the edge
      return m.group;
    });
    weapons.set(key, hit);
  }
  return hit;
}

interface SkinTarget {
  vb: GmVertexBuffer;
  view: DataView;
  position: Float32Array;
  normal: Float32Array;
  positions: THREE.BufferAttribute;
  normals: THREE.BufferAttribute;
  normalOffset: number;
}

interface Attachment {
  object: THREE.Object3D;
  label: GmLabel | null;
}

export type WeaponKind = "blade" | "gun";

/** A skinned character. Vertices are transformed on the CPU with the engine's two-bone formula. */
export class Character {
  readonly group = new THREE.Group();
  private readonly targets: SkinTarget[] = [];
  private readonly body: THREE.Mesh[] = [];
  private readonly attachments = new Map<WeaponKind, Attachment>();
  private readonly attachMatrix = new Float32Array(16);

  private constructor(readonly gm: GmFile, readonly animator: Animator) {}

  static async load(model: string, animation: string, lighting: Lighting, folder = "Characters", textures = folder): Promise<Character | null> {
    const [gm, clips] = await Promise.all([loadGm(model, folder), loadAnimation(animation)]);
    if (!gm || !clips) return null;
    const character = new Character(gm, new Animator(clips.an, clips.ani));
    await character.build(lighting, textures);
    return character;
  }

  private async build(lighting: Lighting, folder: string): Promise<void> {
    const { gm } = this;
    for (let v = 0; v < gm.vertexBuffers.length; v++) {
      const vb = gm.vertexBuffers[v];
      if (!vb.animated) continue;
      const layout = vertexLayout(vb);
      const view = new DataView(vb.data.buffer, vb.data.byteOffset, vb.data.byteLength);
      const n = vb.vertexCount;
      const uv = new Float32Array(n * 2);
      const color = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) {
        // Animated GM vertices store diffuse colour in BGRA order.
        const c = i * vb.stride + layout.color;
        color[i * 3] = view.getUint8(c + 2);
        color[i * 3 + 1] = view.getUint8(c + 1);
        color[i * 3 + 2] = view.getUint8(c);
        uv[i * 2] = view.getFloat32(i * vb.stride + layout.uv0, true);
        uv[i * 2 + 1] = view.getFloat32(i * vb.stride + layout.uv0 + 4, true);
      }
      const position = new Float32Array(n * 3);
      const normal = new Float32Array(n * 3);
      const positions = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
      const normals = new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", positions);
      geometry.setAttribute("normal", normals);
      geometry.setAttribute("color", new THREE.BufferAttribute(color, 3, true));
      geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

      const objects = gm.objects.filter((o) => o.vertexBuffer === v && o.flags & OBJ_VISIBLE);
      const total = objects.reduce((sum, o) => sum + o.triangleCount * 3, 0);
      const indices = new Uint32Array(total);
      const materials: THREE.Material[] = [];
      let out = 0;
      for (const o of objects) {
        const start = out;
        for (let i = o.triangleStart * 3; i < (o.triangleStart + o.triangleCount) * 3; i++) {
          indices[out++] = gm.indices[i] + o.vertexStart;
        }
        geometry.addGroup(start, out - start, materials.length);
        materials.push(await makeMaterial(gm, o.material, folder, "lit", false, lighting));
      }
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      const mesh = new THREE.Mesh(geometry, materials);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.body.push(mesh);
      this.targets.push({ vb, view, position, normal, positions, normals, normalOffset: layout.normal });
    }
  }

  /** Dresses the model in a whole texture laid out like its own, or puts its own back with null. */
  setSkin(texture: THREE.Texture | null): void {
    for (const mesh of this.body) {
      for (const material of mesh.material as THREE.ShaderMaterial[]) {
        const base = material.uniforms.base;
        const original = (base.value.userData.undyed as THREE.Texture | undefined) ?? (base.value as THREE.Texture);
        if (texture) texture.userData.undyed = original;
        base.value = texture ?? original;
      }
    }
  }

  /** Dyes the white shirt by code, for when there is no painted image. Only for the default player model. */
  setShirt(colour: readonly [number, number, number]): void {
    for (const mesh of this.body) {
      for (const material of mesh.material as THREE.ShaderMaterial[]) {
        const base = material.uniforms.base;
        const original = (base.value.userData.undyed as THREE.DataTexture | undefined) ?? (base.value as THREE.DataTexture);
        const image = original.image as { data: Uint8Array; width: number; height: number };
        const dyed = new THREE.DataTexture(dyeShirt(image.data, image.width, image.height, colour), image.width, image.height, THREE.RGBAFormat);
        dyed.wrapS = dyed.wrapT = THREE.RepeatWrapping;
        dyed.magFilter = THREE.LinearFilter;
        dyed.minFilter = THREE.LinearMipmapLinearFilter;
        dyed.generateMipmaps = true;
        dyed.anisotropy = original.anisotropy;
        dyed.colorSpace = THREE.NoColorSpace;
        dyed.userData.undyed = original;
        dyed.needsUpdate = true;
        base.value = dyed;
      }
    }
  }

  private findLabel(name: string): GmLabel | null {
    const lower = name.toLowerCase();
    return this.gm.labels.find((l) => l.name.toLowerCase() === lower) ?? null;
  }

  /** Puts a weapon model on the character, at the locator of `slot`. */
  async equip(kind: WeaponKind, item: string, slot: string, lighting: Lighting): Promise<void> {
    const model = await loadWeapon(item, lighting);
    if (!model) return;
    const object = model.clone();
    object.matrixAutoUpdate = false;
    this.group.add(object);
    this.attachments.set(kind, { object, label: this.findLabel(slot) });
  }

  unequip(kind: WeaponKind): void {
    const attachment = this.attachments.get(kind);
    if (attachment) this.group.remove(attachment.object);
    this.attachments.delete(kind);
  }

  /** Moves a weapon between the character's locators, such as belt to hand. */
  setSlot(kind: WeaponKind, slot: string): void {
    const attachment = this.attachments.get(kind);
    if (attachment) attachment.label = this.findLabel(slot);
  }

  /** GEOS::INFO radius, which frames and places the shadow. */
  get radius(): number {
    return this.gm.radius;
  }

  get geometries(): THREE.BufferGeometry[] {
    return this.body.map((mesh) => mesh.geometry);
  }

  /** The model can hide while its weapons stay, which is how first person shows them. */
  setVisible(body: boolean, weapons: boolean): void {
    for (const mesh of this.body) mesh.visible = body;
    for (const a of this.attachments.values()) a.object.visible = weapons && !!a.label;
  }

  /** Both ends of the drawn blade's edge, where the character stands. */
  bladeEdge(): [THREE.Vector3, THREE.Vector3] | null {
    const blade = this.attachments.get("blade");
    const edge = blade?.object.userData.edge as number[] | undefined;
    if (!blade?.label || !edge) return null;
    this.group.updateMatrix();
    const place = (i: number) => new THREE.Vector3(edge[i], edge[i + 1], edge[i + 2]).applyMatrix4(blade.object.matrix).applyMatrix4(this.group.matrix);
    return [place(0), place(3)];
  }

  private placeAttachments(): void {
    const m = this.attachMatrix;
    for (const { object, label } of this.attachments.values()) {
      if (!label) continue;
      attachmentMatrix(label.matrix, this.animator.bones[label.bones[0]], m);
      // Row-vector layout to three.js column vectors.
      object.matrix.set(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], 0, 0, 0, 1);
      object.matrixWorldNeedsUpdate = true;
    }
  }

  update(dt: number): void {
    this.animator.update(dt);
    this.placeAttachments();
    const bones = this.animator.bones;
    for (const s of this.targets) {
      const { vb, view, position, normal, normalOffset } = s;
      for (let i = 0; i < vb.vertexCount; i++) {
        const o = i * vb.stride;
        const x = view.getFloat32(o, true);
        const y = view.getFloat32(o + 4, true);
        const z = view.getFloat32(o + 8, true);
        const stored = view.getFloat32(o + 12, true);
        // A few shipped vertices hold NaN here, which would ruin their triangles.
        const w = Number.isNaN(stored) ? 1 : stored;
        const id = view.getUint32(o + 16, true);
        const a = bones[id & 0xff];
        const b = bones[(id >> 8) & 0xff];
        const u = 1 - w;
        const m0 = a[0] * w + b[0] * u;
        const m1 = a[1] * w + b[1] * u;
        const m2 = a[2] * w + b[2] * u;
        const m4 = a[4] * w + b[4] * u;
        const m5 = a[5] * w + b[5] * u;
        const m6 = a[6] * w + b[6] * u;
        const m8 = a[8] * w + b[8] * u;
        const m9 = a[9] * w + b[9] * u;
        const m10 = a[10] * w + b[10] * u;
        // Storm mirrors skinned models in x.
        position[i * 3] = -(x * m0 + y * m4 + z * m8 + a[12] * w + b[12] * u);
        position[i * 3 + 1] = x * m1 + y * m5 + z * m9 + a[13] * w + b[13] * u;
        position[i * 3 + 2] = x * m2 + y * m6 + z * m10 + a[14] * w + b[14] * u;
        const nx = view.getFloat32(o + normalOffset, true);
        const ny = view.getFloat32(o + normalOffset + 4, true);
        const nz = view.getFloat32(o + normalOffset + 8, true);
        normal[i * 3] = -(nx * m0 + ny * m4 + nz * m8);
        normal[i * 3 + 1] = nx * m1 + ny * m5 + nz * m9;
        normal[i * 3 + 2] = nx * m2 + ny * m6 + nz * m10;
      }
      s.positions.needsUpdate = true;
      s.normals.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const mesh of this.body) mesh.geometry.dispose();
  }
}

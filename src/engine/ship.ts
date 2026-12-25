import type { GunPlaces, Side } from "./seabattle";
import * as THREE from "three";
import { addRiggingLabel, emptyRigging, ropeGeometry, vantGeometry } from "./rigging";
import { collisionGeometry, getTexture, loadStaticModel, type Lighting } from "./assets";
import { sailFragment, sailVertex } from "./shaders";
import { MAX_HOLES, TRIANGLE_HOLES, SailDamage } from "./sailholes";
import { parseGm, type GmLabel } from "../formats/gm";
import { gameFile } from "./vfs";

/**
 * A ship from RESOURCE/MODELS/Ships. The hull names its masts in "geometry" labels and the masts their
 * yards, each a model of its own, and "sail" labels mark the corners of the canvas. Ropes and flags are
 * not built yet.
 */

const GRID = 8;
const deckPathMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

interface Sail {
  mesh: THREE.Mesh;
  corners: THREE.Vector3[];
  /** Which way the canvas fills, towards the bow. */
  belly: THREE.Vector3;
  phase: number;
  /** The middle of the canvas in ship space, to tell which sail a ball went through. */
  centre: THREE.Vector3;
}

function position(label: GmLabel): THREE.Vector3 {
  return new THREE.Vector3(label.matrix[12], label.matrix[13], label.matrix[14]);
}

function makeSail(corners: THREE.Vector3[], toShip: THREE.Matrix4, material: THREE.Material): Sail {
  const quad = corners.length >= 4;
  const count = (GRID + 1) * (GRID + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const uv = new Float32Array(count * 2);
  const damageUv = new Float32Array(count * 2);
  const index: number[] = [];
  for (let j = 0; j <= GRID; j++) {
    for (let i = 0; i <= GRID; i++) {
      const o = (j * (GRID + 1) + i) * 2;
      uv[o] = i / GRID;
      uv[o + 1] = j / GRID;
      // Triangular hardpoints map to (0, 1), (1, 0), (1, 1) in SAILONE's texture grid.
      damageUv[o] = quad ? uv[o] : uv[o] * (1 - uv[o + 1]) + uv[o + 1];
      damageUv[o + 1] = quad ? uv[o + 1] : 1 - uv[o] * (1 - uv[o + 1]);
      if (i < GRID && j < GRID) {
        const a = j * (GRID + 1) + i;
        const b = a + 1;
        const c = a + GRID + 1;
        const d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("damageUv", new THREE.BufferAttribute(damageUv, 2));
  geometry.setAttribute("triangular", new THREE.BufferAttribute(new Float32Array(count).fill(quad ? 0 : 1), 1));
  geometry.setAttribute("holes", new THREE.BufferAttribute(new Float32Array(count), 1));
  geometry.setIndex(index);
  const a = corners[1].clone().sub(corners[0]);
  const b = corners[quad ? 3 : 2].clone().sub(corners[0]);
  const belly = a.cross(b).normalize();
  // Fill towards the bow whichever way the corners run.
  const forward = belly.clone().transformDirection(toShip);
  if (forward.z < 0) belly.negate();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const centre = corners.reduce((s, c) => s.add(c), new THREE.Vector3()).divideScalar(corners.length).applyMatrix4(toShip);
  return { mesh, corners, belly, phase: Math.random() * 6, centre };
}

/** Ship.Cannons.Borts, by the name of its locators. */
const BATTERY_GROUPS: Record<string, Side | undefined> = { cannonl: -1, cannonr: 1, cannonf: "bow", cannonb: "stern" };

export class ShipModel {
  /** DECK_CAMERA traces only the path node, in ship-local coordinates. */
  deckPath: THREE.Mesh | null = null;
  deckStart: THREE.Vector3 | null = null;
  readonly group = new THREE.Group();
  private readonly sails: Sail[] = [];
  /** Fire places in ship space. */
  readonly firePlaces: THREE.Vector3[] = [];
  /** The guns, by the model's cannonl, cannonr, cannonf and cannonb locators, in ship space. */
  readonly guns: GunPlaces = { [-1]: [], 1: [], bow: [], stern: [] };
  /** Each flag group's f1 to f4 locators in ship space: a pennant has no f4. */
  readonly flags: Record<string, THREE.Vector3>[] = [];
  /** Rope ends and shroud corners, gathered from every node. */
  private readonly rigging = emptyRigging();
  /** Sail area in square sails, for sailForce. */
  squareShare = 0.8;
  /** The holes the ship's lost SP tears in her sails. */
  private sailDamage = new SailDamage([]);
  /** The sail a ball last went through, which takes the next damage. */
  private sailHit = -1;

  /** The hull: the first model loaded, node 0 of the ship, without masts or sails. */
  get hull(): THREE.Object3D {
    return this.group.children[0];
  }

  static async load(name: string, sailTexture: string, lighting: Lighting): Promise<ShipModel | null> {
    const ship = new ShipModel();
    const [map, holeMap] = await Promise.all([
      getTexture(sailTexture, "Ships"),
      getTexture("parus_hole.tga", "Ships"),
    ]);
    const material = new THREE.ShaderMaterial({
      vertexShader: sailVertex,
      fragmentShader: sailFragment,
      side: THREE.DoubleSide,
      uniforms: {
        base: { value: map },
        holeMap: { value: holeMap },
        hasHoleMap: { value: !!holeMap },
        alphaCut: { value: 0.3 },
        ambient: { value: lighting.ambient },
        sunColor: { value: lighting.sunColor },
        sunDirection: { value: lighting.sunDirection },
        fogColor: { value: lighting.fogColor },
        fogDensity: lighting.fogDensity,
      },
    });
    const stem = name.toLowerCase();
    const dir = `RESOURCE/MODELS/Ships/${name}`;
    const root = await ship.addNode(`${dir}/${stem}`, dir, stem, ship.group, new THREE.Matrix4(), material, lighting);
    if (!root) return null;
    await ship.addRigging(lighting);
    const area = (s: Sail) => s.corners[0].distanceTo(s.corners[1]) * s.corners[0].distanceTo(s.corners[s.corners.length >= 4 ? 3 : 2]);
    const total = ship.sails.reduce((n, s) => n + area(s), 0);
    const square = ship.sails.filter((s) => s.corners.length >= 4).reduce((n, s) => n + area(s), 0);
    if (total > 0) ship.squareShare = square / total;
    ship.sailDamage = new SailDamage(
      ship.sails.map((s) => (total > 0 ? area(s) / total : 1 / ship.sails.length)),
      Math.random,
      ship.sails.map((s) => s.corners.length >= 4 ? MAX_HOLES : TRIANGLE_HOLES),
    );
    return ship;
  }

  /** ROPE and VANT: the rigging between the nodes, once they are all in place. */
  private async addRigging(lighting: Lighting): Promise<void> {
    const ropes = ropeGeometry(this.rigging);
    const vants = vantGeometry(this.rigging);
    const [ropeMap, vantMap] = await Promise.all([ropes ? getTexture("sail_rope.tga") : null, vants ? getTexture("vant.tga") : null]);
    for (const [geometry, map] of [[ropes, ropeMap], [vants, vantMap]] as const) {
      if (!geometry || !map) continue;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      // Lit by the hour's ambient, which the material shares, so the rigging darkens at night with everything else.
      const material = new THREE.MeshBasicMaterial({ map, color: lighting.ambient, side: THREE.DoubleSide, alphaTest: 0.5 });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "rigging";
      this.group.add(mesh);
    }
  }

  private async addNode(
    path: string,
    dir: string,
    stem: string,
    parent: THREE.Group,
    toShip: THREE.Matrix4,
    sailMaterial: THREE.Material,
    lighting: Lighting,
  ): Promise<boolean> {
    const model = await loadStaticModel(path, "", "Ships", lighting, "lit");
    if (!model) return false;
    parent.add(model.group);
    const sailGroups = new Map<string, THREE.Vector3[]>();
    const flagGroups = new Map<string, Record<string, THREE.Vector3>>();
    const camera = model.gm.labels.find((label) => /^camera/i.test(label.name));
    if (!this.deckStart && camera) this.deckStart = position(camera).applyMatrix4(toShip);
    for (const label of model.gm.labels) {
      const group = label.groupName.toLowerCase();
      if (group.startsWith("sail") && /^sail\d/i.test(label.name)) {
        const list = sailGroups.get(group) ?? [];
        list[Number(label.name.slice(4)) - 1] = position(label);
        sailGroups.set(group, list);
      }
      if (group === "fireplace" || group === "fireplaces") this.firePlaces.push(position(label).applyMatrix4(toShip)); // ScanShipForFirePlaces
      const battery = BATTERY_GROUPS[group];
      if (battery) this.guns[battery].push(position(label).applyMatrix4(toShip));
      addRiggingLabel(this.rigging, label.name, position(label).applyMatrix4(toShip));
      if (/^flag[0-9]*$/.test(group) && /^f[1-4]$/i.test(label.name)) {
        const key = `${path}|${group}`;
        let flag = flagGroups.get(key);
        if (!flag) flagGroups.set(key, (flag = {}));
        flag[label.name.toLowerCase()] = position(label).applyMatrix4(toShip);
      }
      if (group !== "geometry") continue;
      if (/^path$/i.test(label.name)) {
        const buffer = await gameFile(`${dir}/${stem}_path.gm`);
        const geometry = buffer && collisionGeometry(parseGm(buffer));
        if (geometry) {
          const mesh = new THREE.Mesh(geometry, deckPathMaterial);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(toShip).multiply(new THREE.Matrix4().fromArray(label.matrix));
          mesh.updateMatrixWorld(true);
          this.deckPath = mesh;
        }
        continue;
      }
      const child = new THREE.Group();
      child.matrixAutoUpdate = false;
      child.matrix.fromArray(label.matrix);
      parent.add(child);
      const next = toShip.clone().multiply(child.matrix);
      await this.addNode(`${dir}/${stem}_${label.name.toLowerCase()}`, dir, stem, child, next, sailMaterial, lighting);
    }
    for (const flag of flagGroups.values()) if (flag.f1 && flag.f2 && flag.f3) this.flags.push(flag);
    for (const corners of sailGroups.values()) {
      const points = corners.filter(Boolean);
      if (points.length < 3) continue;
      const sail = makeSail(points, toShip, sailMaterial);
      parent.add(sail.mesh);
      this.sails.push(sail);
    }
    return true;
  }

  /** A ball went through the rigging here, in the level's frame: the nearest sail takes the damage. */
  sailStruck(x: number, y: number, z: number): void {
    this.group.updateMatrix();
    const at = new THREE.Vector3(x, y, z).applyMatrix4(this.group.matrix.clone().invert());
    let best = Infinity;
    this.sails.forEach((s, i) => {
      const d = s.centre.distanceToSquared(at);
      if (d < best) {
        best = d;
        this.sailHit = i;
      }
    });
  }

  /** Tears or mends the sails to match the ship's SP. */
  updateSailHoles(sp: number, maxSp: number): void {
    const before = this.sailDamage.total;
    const changed = this.sailDamage.sync(sp, maxSp, this.sailHit);
    if (this.sailDamage.total > before) this.sailHit = -1;
    if (!changed) return;
    this.sailDamage.masks().forEach((mask, i) => {
      const holes = this.sails[i].mesh.geometry.getAttribute("holes") as THREE.BufferAttribute;
      (holes.array as Float32Array).fill(mask);
      holes.needsUpdate = true;
    });
  }

  /** Reshapes the canvas: rolled up to the yard as deployed falls, and full of wind as it rises. */
  /** SHIP::CalcRealBoxsize's x: the whole model's width, Ship.BoxSize.x in the scripts. Read before it is posed. */
  get width(): number {
    const box = new THREE.Box3().setFromObject(this.group);
    return box.max.x - box.min.x;
  }

  /** The same box's z: her whole length. */
  get length(): number {
    const box = new THREE.Box3().setFromObject(this.group);
    return box.max.z - box.min.z;
  }

  /** The top of the masts. */
  get height(): number {
    return new THREE.Box3().setFromObject(this.group).max.y;
  }

  update(deployed: number, windPower: number, time: number): void {
    const p = new THREE.Vector3();
    const top = new THREE.Vector3();
    const bottom = new THREE.Vector3();
    for (const sail of this.sails) {
      const { corners, belly, mesh, phase } = sail;
      mesh.visible = deployed > 0.02;
      if (!mesh.visible) continue;
      const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const quad = corners.length >= 4;
      const span = corners[0].distanceTo(corners[quad ? 3 : 2]);
      const fill = deployed * (0.06 + 0.1 * Math.min(1, windPower * 2)) * span;
      for (let j = 0; j <= GRID; j++) {
        const v = (j / GRID) * deployed;
        for (let i = 0; i <= GRID; i++) {
          const u = i / GRID;
          top.lerpVectors(corners[0], corners[1], u);
          if (quad) bottom.lerpVectors(corners[3], corners[2], u);
          else bottom.copy(corners[2]);
          p.lerpVectors(top, bottom, v);
          const shape = Math.sin(Math.PI * u) * Math.sin((Math.PI * j) / GRID);
          const flutter = 1 + 0.08 * Math.sin(time * 1.7 + phase + u * 3 + v * 2);
          p.addScaledVector(belly, shape * fill * flutter);
          pos.setXYZ(j * (GRID + 1) + i, p.x, p.y, p.z);
        }
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }
}

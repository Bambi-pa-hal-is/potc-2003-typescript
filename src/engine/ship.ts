import type { GunPlaces, Side } from "./seabattle";
import * as THREE from "three";
import { REFLECTED_LAYER } from "./sky";
import { addRiggingLabel, emptyRigging, Ropes, vantGeometry, type RopeEnd } from "./rigging";
import { collisionGeometry, getTexture, loadStaticModel, type Lighting } from "./assets";
import { sailFragment, sailVertex } from "./shaders";
import { POINTS, ROWS, SailCloth, isSet, sailKind, sailLevel, MAX_TURN, turnLimits, turnYard, type SailKind, type Sheet, type TurnLimits } from "./sails";
import type { Wind } from "./sailing";
import { MAX_HOLES, TRIANGLE_HOLES, SailDamage } from "./sailholes";
import { parseGm, type GmLabel } from "../formats/gm";
import { gameFile } from "./vfs";

/**
 * A ship from RESOURCE/MODELS/Ships. The hull names its masts in "geometry" labels and the masts their
 * yards, each a model of its own, and "sail" labels mark the corners of the canvas.
 */

const deckPathMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

interface Sail {
  mesh: THREE.Mesh;
  cloth: SailCloth;
  /** GetSailRollState's level: 2 comes in at half sail. */
  level: 1 | 2;
  corners: THREE.Vector3[];
  /** The middle of the canvas in ship space, to tell which sail a ball went through. */
  centre: THREE.Vector3;
  yard: Yard | null;
}

/** A "rey_" node, which turns on its mast with the wind, carrying its sail. */
interface Yard {
  group: string;
  node: THREE.Group;
  /** Its matrix in the model, before it turns. */
  rest: THREE.Matrix4;
  mast: THREE.Matrix4;
  toShip: THREE.Matrix4;
  /** The yard model's own size fore and aft. */
  depth: number;
  angle: number;
  limits: TurnLimits;
  sheets: { near: RopeEnd; far: RopeEnd; sheet: Sheet }[];
}

function position(label: GmLabel): THREE.Vector3 {
  return new THREE.Vector3(label.matrix[12], label.matrix[13], label.matrix[14]);
}

function makeSail(kind: SailKind, corners: THREE.Vector3[], node: string, parent: string, toShip: THREE.Matrix4, material: THREE.Material): Sail {
  const cloth = new SailCloth(kind, corners.map((c) => [c.x, c.y, c.z]), /^rey_/i.test(node));
  const triangle = kind === "triangle";
  const { count } = cloth;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const uv = new Float32Array(count * 2);
  const damageUv = new Float32Array(count * 2);
  const index: number[] = [];
  let o = 0;
  const rows = triangle ? POINTS : ROWS;
  const start = (r: number) => (triangle ? (r * (r + 1)) / 2 : r * POINTS);
  for (let r = 0; r < rows; r++) {
    const points = triangle ? r + 1 : POINTS;
    for (let k = 0; k < points; k++, o += 2) {
      const v = k / (POINTS - 1);
      uv[o] = triangle ? (k === POINTS - 1 ? 0.5 : (r - k) / (POINTS - 1 - k)) : r / (ROWS - 1);
      uv[o + 1] = v;
      // Triangular hardpoints map to (0, 1), (1, 0), (1, 1) in SAILONE's texture grid.
      damageUv[o] = triangle ? r / (POINTS - 1) : uv[o];
      damageUv[o + 1] = triangle ? 1 - (r - k) / (POINTS - 1) : v;
      if (r + 1 >= rows) continue;
      const a = start(r) + k;
      const b = start(r + 1) + k;
      if (triangle) index.push(a, b + 1, b);
      if (k + 1 < points) index.push(...(triangle ? [a, a + 1, b + 1] : [a, a + 1, b, b, a + 1, b + 1]));
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("damageUv", new THREE.BufferAttribute(damageUv, 2));
  geometry.setAttribute("triangular", new THREE.BufferAttribute(new Float32Array(count).fill(triangle ? 1 : 0), 1));
  geometry.setAttribute("holes", new THREE.BufferAttribute(new Float32Array(count), 1));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.enable(REFLECTED_LAYER);
  const centre = corners.reduce((s, c) => s.add(c), new THREE.Vector3()).divideScalar(corners.length).applyMatrix4(toShip);
  return { mesh, cloth, level: sailLevel(node, parent), corners, centre, yard: null };
}

/** Ship.Cannons.Borts, by the name of its locators. */
const BATTERY_GROUPS: Record<string, Side | undefined> = { cannonl: -1, cannonr: 1, cannonf: "bow", cannonb: "stern" };

export class ShipModel {
  /** DECK_CAMERA traces only the path node, in ship-local coordinates. */
  deckPath: THREE.Mesh | null = null;
  deckStart: THREE.Vector3 | null = null;
  readonly group = new THREE.Group();
  private readonly dye = new THREE.Color(1, 1, 1);

  /** Sails in a player's colour. */
  setSails([r, g, b]: readonly [number, number, number]): void {
    this.dye.setRGB((r + 60) / 255, (g + 60) / 255, (b + 60) / 255);
  }

  private readonly sails: Sail[] = [];
  /** When the canvas was last moved. */
  private sailTime: number | null = null;
  /** Fire places in ship space. */
  readonly firePlaces: THREE.Vector3[] = [];
  /** The guns, by the model's cannonl, cannonr, cannonf and cannonb locators, in ship space. */
  readonly guns: GunPlaces = { [-1]: [], 1: [], bow: [], stern: [] };
  /** Each flag group's f1 to f4 locators in ship space: a pennant has no f4. */
  readonly flags: Record<string, THREE.Vector3>[] = [];
  /** Rope ends and shroud corners, gathered from every node. */
  private readonly rigging = emptyRigging();
  private ropes: Ropes | null = null;
  /** Sail area in square sails, for sailForce. */
  squareShare = 0.8;
  /** The holes the ship's lost SP tears in her sails. */
  private sailDamage = new SailDamage([]);
  private timber: THREE.Mesh[] | null = null;
  /** The sail a ball last went through, which takes the next damage. */
  private sailHit = -1;

  /** The hull: the first model loaded, node 0 of the ship, without masts or sails. */
  get hull(): THREE.Object3D {
    return this.group.children[0];
  }

  /** What SAIL traces, and what SHIP does: her sails, and her hull, masts and yards. */
  get canvas(): THREE.Mesh[] {
    return this.sails.map((s) => s.mesh);
  }

  get solids(): THREE.Mesh[] {
    if (this.timber) return this.timber;
    const sails = new Set<THREE.Object3D>(this.canvas);
    const timber: THREE.Mesh[] = [];
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh && !sails.has(o) && o.name !== "rigging") timber.push(o);
    });
    return (this.timber = timber);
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
        dye: { value: ship.dye },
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
    ship.tieSheets();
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

  /** 0x10005e80: ropes whose ends are in a yard's sail group are its sheets, two at most, and the first limits its turn. */
  private tieSheets(): void {
    const at = new THREE.Vector3();
    const onNode = (yard: Yard, end: RopeEnd): [number, number, number] =>
      at.copy(end.at).applyMatrix4(end.toShip).applyMatrix4(yard.toShip.clone().invert()).toArray();
    for (const { cloth, yard } of this.sails) {
      if (!yard) continue;
      for (const { b, e } of this.rigging.ropes.values()) {
        if (!b || !e) continue;
        for (const [near, far] of [[b, e], [e, b]]) {
          if (near.toShip !== yard.toShip || near.group !== yard.group || yard.sheets.length === 2) continue;
          const sheet = cloth.sheet(near.at.toArray(), onNode(yard, far));
          if (sheet) yard.sheets.push({ near, far, sheet });
        }
      }
      if (cloth.kind === "triangle" || !yard.sheets.length) continue;
      yard.limits = turnLimits(cloth.head, onNode(yard, yard.sheets[0].far), cloth.thickness + yard.depth);
    }
  }

  /** SAILONE's turn: the yards swing towards square with the wind, and the sheets hold the sails' loose corners. */
  private turnYards(dt: number, east: number, north: number): void {
    const turned: Sail[] = [];
    for (const sail of this.sails) {
      const { yard } = sail;
      if (!yard) continue;
      const m = yard.node.parent!.matrixWorld.elements;
      const angle = turnYard(yard.angle, m[0] * east + m[2] * north, yard.limits, dt);
      if (angle === yard.angle) continue;
      yard.angle = angle;
      turned.push(sail);
      const { node, rest } = yard;
      const [x, y, z] = [rest.elements[12], rest.elements[13], rest.elements[14]];
      node.matrix.makeRotationY(-angle).multiply(rest).setPosition(x, y, z);
      node.matrixWorldNeedsUpdate = true;
      yard.toShip.multiplyMatrices(yard.mast, node.matrix);
    }
    const at = new THREE.Vector3();
    const back = new THREE.Matrix4();
    for (const { yard, cloth } of turned) {
      back.copy(yard!.toShip).invert();
      for (const { near, far, sheet } of yard!.sheets) {
        at.copy(far.at).applyMatrix4(far.toShip).applyMatrix4(back);
        near.at.fromArray(cloth.trim(sheet, at.toArray()));
      }
    }
  }

  /** ROPE and VANT: the rigging between the nodes, once they are all in place. */
  private async addRigging(lighting: Lighting): Promise<void> {
    const hung = new Ropes(this.rigging);
    const ropes = hung.ropes.length ? hung.geometry : null;
    if (ropes) this.ropes = hung;
    const vants = vantGeometry(this.rigging);
    const [ropeMap, vantMap] = await Promise.all([ropes ? getTexture("sail_rope.tga") : null, vants ? getTexture("vant.tga") : null]);
    for (const [geometry, map] of [[ropes, ropeMap], [vants, vantMap]] as const) {
      if (!geometry || !map) continue;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      // Lit by the hour's ambient, which the material shares, so the rigging darkens at night with everything else.
      const material = new THREE.MeshBasicMaterial({ map, color: lighting.ambient, side: THREE.DoubleSide, alphaTest: 0.5 });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "rigging";
      mesh.frustumCulled = geometry !== ropes;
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
    node = "",
    above = "",
    mast = toShip,
  ): Promise<boolean> {
    const model = await loadStaticModel(path, "", "Ships", lighting, "lit");
    if (!model) return false;
    const depth = /^rey_/i.test(node) ? new THREE.Box3().setFromObject(model.group).getSize(new THREE.Vector3()).z : 0;
    parent.add(model.group);
    const sailGroups = new Map<string, THREE.Vector3[]>();
    const flagGroups = new Map<string, Record<string, THREE.Vector3>>();
    const camera = model.gm.labels.find((label) => /^camera/i.test(label.name));
    if (!this.deckStart && camera) this.deckStart = position(camera).applyMatrix4(toShip);
    for (const label of model.gm.labels) {
      const group = label.groupName.toLowerCase();
      if (group.startsWith("sail") && /^sail\d/i.test(label.name)) {
        const list = sailGroups.get(group) ?? [];
        // sail.cpp reads one digit: the battleships' "sail13" is corner 1.
        list[Number(label.name[4]) - 1] = position(label);
        sailGroups.set(group, list);
      }
      if (group === "fireplace" || group === "fireplaces") this.firePlaces.push(position(label).applyMatrix4(toShip)); // ScanShipForFirePlaces
      const battery = BATTERY_GROUPS[group];
      if (battery) this.guns[battery].push(position(label).applyMatrix4(toShip));
      addRiggingLabel(this.rigging, label.name, position(label), toShip, label.groupName);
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
      await this.addNode(`${dir}/${stem}_${label.name.toLowerCase()}`, dir, stem, child, next, sailMaterial, lighting, label.name, node, toShip);
    }
    for (const flag of flagGroups.values()) if (flag.f1 && flag.f2 && flag.f3) this.flags.push(flag);
    for (const [group, corners] of sailGroups) {
      const kind = sailKind(group);
      const points = corners.filter(Boolean);
      if (!kind || points.length < (kind === "triangle" ? 3 : 4)) continue;
      const sail = makeSail(kind, points, node, above, toShip, sailMaterial);
      if (/^rey_/i.test(node)) {
        const rest = parent.matrix.clone();
        sail.yard = { group, node: parent, rest, mast, toShip, depth, angle: 0, limits: { plus: MAX_TURN, minus: MAX_TURN }, sheets: [] };
      }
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
      this.sails[i].cloth.holes = mask.toString(2).replace(/0/g, "").length;
      holes.needsUpdate = true;
    });
  }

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

  /** GetBoxSize, as she lies on an even keel whatever the swell and her heading make of her. */
  get box(): THREE.Vector3 {
    const { group } = this;
    const [at, turn, parent] = [group.position.clone(), group.rotation.clone(), group.parent];
    group.removeFromParent();
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    const size = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
    group.position.copy(at);
    group.rotation.copy(turn);
    parent?.add(group);
    group.updateMatrixWorld(true);
    return size;
  }

  /** The top of the masts. */
  get height(): number {
    return new THREE.Box3().setFromObject(this.group).max.y;
  }

  /**
   * Lets out the sails the order asks for, rolls up the others, and hangs the canvas in the wind.
   * rolling: GetRSRollSpeed, how fast this crew works.
   */
  update(order: number, wind: Wind, time: number, rolling = 1): void {
    const dt = this.sailTime === null ? 0 : Math.max(0, Math.min(0.2, time - this.sailTime));
    const first = this.sailTime === null;
    this.sailTime = time;
    const east = Math.sin(wind.angle);
    const north = Math.cos(wind.angle);
    // A ship just built has had her yards trimmed already.
    this.turnYards(first ? 1 : dt, east, north);
    this.ropes?.update(dt);
    for (const { mesh, cloth, level, yard } of this.sails) {
      const set = isSet(level, order);
      if (first) cloth.out = set ? 1 : 0;
      cloth.step(dt, set, rolling);
      // The wind is taken along the mast's axes, not the turned yard's (0x100114e0).
      const m = (yard ? yard.node.parent! : mesh).matrixWorld.elements;
      const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      cloth.shape(pos.array as Float32Array, {
        x: m[0] * east + m[2] * north,
        y: m[4] * east + m[6] * north,
        z: m[8] * east + m[10] * north,
        speed: wind.speed,
      });
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.boundingSphere = null; // for whoever traces her canvas next
    }
  }
}

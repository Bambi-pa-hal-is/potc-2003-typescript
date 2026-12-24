import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parseAn, parseAni } from "../src/formats/an";
import { parseGm } from "../src/formats/gm";
import { parseGrs } from "../src/formats/grs";
import { parsePtc } from "../src/formats/ptc";
import { parseLocations } from "../src/engine/locations";
import { isOnDuty, parsePeople, type PersonDef } from "../src/engine/people";
import { Obj } from "../src/script/vm";
import { Animator, attachmentMatrix } from "../src/engine/skeleton";
import { Walker, WALK_SPEED } from "../src/engine/walker";
import { WalkMesh, type Vec3 } from "../src/engine/walkmesh";
import { parseScript } from "../src/script/parser";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const RES = path.join(GAME, "RESOURCE");
const PORT = path.join(RES, "MODELS/Locations/town_Oxbay/port");
const read = (...p: string[]) => readFileSync(path.join(...p));

function seededRandom(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function loadAnimator() {
  const ani = parseAni(read(RES, "animation/man.ani").toString("latin1"));
  return new Animator(parseAn(read(RES, "animation", ani.animation)), ani);
}

describe("clip events", () => {
  it("reads the sword and pistol events from man.ani", () => {
    const ani = parseAni(read(RES, "animation/man.ani").toString("latin1"));
    expect(ani.actions.get("normal to fight")!.events).toContainEqual({ name: "Blade to hand", frame: 2975 });
    expect(ani.actions.get("fight to normal")!.events).toContainEqual({ name: "Blade to belt", frame: 3912 });
    expect(ani.actions.get("shot")!.events).toContainEqual({ name: "To hand", frame: 3126 });
  });

  it("fires them as the clip plays, once each", () => {
    const animator = loadAnimator();
    const fired: string[] = [];
    animator.onEvent = (name) => fired.push(name);
    animator.play("Normal to fight", { loop: false });
    for (let i = 0; i < 300 && !animator.finished; i++) animator.update(1 / 60);
    expect(animator.finished).toBe(true);
    expect(fired.filter((n) => n === "Blade to hand")).toHaveLength(1);
  });
});

describe("weapon attachment", () => {
  /** Where a vertex ends up, the way character.ts skins it. */
  function skin(bones: Float32Array[], view: DataView, o: number): Vec3 {
    const [x, y, z, w] = [0, 4, 8, 12].map((b) => view.getFloat32(o + b, true));
    const id = view.getUint32(o + 16, true);
    const a = bones[id & 0xff];
    const b = bones[(id >> 8) & 0xff];
    const blend = (i: number) => a[i] * w + b[i] * (1 - w);
    return {
      x: -(x * blend(0) + y * blend(4) + z * blend(8) + blend(12)),
      y: x * blend(1) + y * blend(5) + z * blend(9) + blend(13),
      z: x * blend(2) + y * blend(6) + z * blend(10) + blend(14),
    };
  }

  const nearestVertex = (gm: ReturnType<typeof parseGm>, bones: Float32Array[], p: Vec3) => {
    const vb = gm.vertexBuffers[0];
    const view = new DataView(vb.data.buffer, vb.data.byteOffset, vb.data.byteLength);
    let best = Infinity;
    for (let i = 0; i < vb.vertexCount; i++) {
      const v = skin(bones, view, i * vb.stride);
      best = Math.min(best, Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z));
    }
    return best;
  };

  it.each([
    ["Saber_belt", "run"],
    ["Saber_hand", "fight stand_1"],
    ["Gun_Belt", "run"],
    ["Gun_Hand", "fight stand_1"],
  ])("keeps %s on the body during %s", (locator, clip) => {
    const gm = parseGm(read(RES, "MODELS/Characters/Blaze.gm"));
    const label = gm.labels.find((l) => l.name.toLowerCase() === locator.toLowerCase())!;
    expect(label).toBeDefined();
    const animator = loadAnimator();
    animator.play(clip);
    for (let i = 0; i < 20; i++) animator.update(1 / 30);
    const m = new Float32Array(16);
    attachmentMatrix(label.matrix, animator.bones[label.bones[0]], m);
    expect(nearestVertex(gm, animator.bones, { x: m[12], y: m[13], z: m[14] })).toBeLessThan(0.15);
  });

  it("stays a rotation, so the model is neither scaled nor flipped", () => {
    const gm = parseGm(read(RES, "MODELS/Characters/Blaze.gm"));
    const label = gm.labels.find((l) => l.name === "Saber_hand")!;
    const animator = loadAnimator();
    animator.play("run");
    animator.update(0.2);
    const m = new Float32Array(16);
    attachmentMatrix(label.matrix, animator.bones[label.bones[0]], m);
    const det =
      m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
    expect(det).toBeCloseTo(1, 2);
  });
});

describe("townspeople", () => {
  let people: PersonDef[];

  beforeAll(() => {
    const index = parseScript(read(GAME, "PROGRAM/Characters/characters_init.c").toString("latin1"), "init");
    const files = index.includes
      .filter((i) => /init[\\/]/i.test(i))
      .map((name) => ({ name, source: read(GAME, "PROGRAM", name.replace(/\\/g, "/")).toString("latin1") }));
    people = parsePeople(files, read(GAME, "PROGRAM/Items/items.h").toString("latin1"));
  });

  it("finds the people of Oxbay port by name", () => {
    const port = people.filter((p) => p.location === "Oxbay_port");
    expect(port.length).toBeGreaterThan(3);
    const bartholomew = port.find((p) => p.id === "Bartholomew Pardner")!;
    expect(bartholomew).toMatchObject({ model: "bocman1", group: "goto", locator: "goto9", type: "Citizen" });
  });

  it("arms soldiers from the item table", () => {
    const soldier = people.find((p) => p.id === "Ox_soldier_1")!;
    expect(soldier.blade).toBe("blade1");
  });

  it("has a model file for nearly everyone", () => {
    const missing = people.filter((p) => !existsSync(path.join(RES, "MODELS/Characters", `${p.model}.gm`)));
    expect(people.length).toBeGreaterThan(300);
    expect(missing.length / people.length).toBeLessThan(0.02);
  });

  it("has the clips the crowd plays on both skeletons", () => {
    for (const name of ["man", "towngirl"]) {
      const ani = parseAni(read(RES, `animation/${name}.ani`).toString("latin1"));
      expect(ani.actions.has("walk"), `${name} walk`).toBe(true);
      expect(ani.actions.has("idle_2") || ani.actions.has("idle_1"), `${name} idle`).toBe(true);
    }
  });

  it("gives every animation a skeleton the models can use", () => {
    const woman = people.find((p) => p.animation === "towngirl")!;
    const gm = parseGm(read(RES, "MODELS/Characters", `${woman.model}.gm`));
    const ani = parseAni(read(RES, "animation/towngirl.ani").toString("latin1"));
    const an = parseAn(read(RES, "animation", ani.animation));
    const vb = gm.vertexBuffers.find((v) => v.animated)!;
    const view = new DataView(vb.data.buffer, vb.data.byteOffset, vb.data.byteLength);
    for (let i = 0; i < vb.vertexCount; i++) {
      const id = view.getUint32(i * vb.stride + 16, true);
      expect(id & 0xff).toBeLessThan(an.bones);
      expect((id >> 8) & 0xff).toBeLessThan(an.bones);
    }
  });

  it("respects working hours that cross midnight", () => {
    const night = { loginFrom: 22, loginTo: 5.98 } as PersonDef;
    expect(isOnDuty(night, 23)).toBe(true);
    expect(isOnDuty(night, 3)).toBe(true);
    expect(isOnDuty(night, 12)).toBe(false);
    // The live sheet wins: LAi_RemoveLoginTime has Danielle out at any hour, and a quest can change the hours.
    const sheet = new Obj();
    expect(isOnDuty(night, 12, sheet)).toBe(true);
    sheet.set("location.stime", 6);
    sheet.set("location.etime", 21.98333);
    expect(isOnDuty(night, 12, sheet)).toBe(true);
    expect(isOnDuty(night, 23, sheet)).toBe(false);
  });
});

describe("walking townspeople", () => {
  let mesh: WalkMesh;
  let gotos: Vec3[];

  beforeAll(() => {
    mesh = new WalkMesh(parsePtc(read(PORT, "OXport_pd.ptc")));
    gotos = parseGm(read(PORT, "OXport_l.gm"))
      .labels.filter((l) => l.groupName === "goto")
      .map((l) => ({ x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] }));
  });

  it("finds paths between the goto points", () => {
    let connected = 0;
    for (const a of gotos) {
      const from = mesh.findNode(a);
      for (const b of gotos) {
        const to = mesh.findNode(b);
        if (mesh.findPath(from.node, a, to.node, b)) connected++;
      }
    }
    expect(connected).toBeGreaterThan(gotos.length * gotos.length * 0.9);
  });

  it("walks to a goal along the mesh at walking speed, staying on it", () => {
    const walker = new Walker(mesh, gotos[0], 0, gotos, seededRandom(3));
    let visited = 0;
    let wasWalking = false;
    let furthest = 0;
    for (let i = 0; i < 60 * 300; i++) {
      const before = { ...walker.pos };
      walker.update(1 / 60, false);
      const moved = Math.hypot(walker.pos.x - before.x, walker.pos.z - before.z);
      furthest = Math.max(furthest, moved * 60);
      if (wasWalking && !walker.walking) visited++;
      wasWalking = walker.walking;
      expect(mesh.findNode({ ...walker.pos, y: walker.pos.y + 0.5 }).node).toBeGreaterThanOrEqual(0);
    }
    expect(visited).toBeGreaterThanOrEqual(5);
    expect(furthest).toBeLessThanOrEqual(WALK_SPEED * 1.02);
  });

  it("waits when blocked", () => {
    const walker = new Walker(mesh, gotos[0], 0, gotos, seededRandom(3));
    for (let i = 0; i < 600 && !walker.walking; i++) walker.update(1 / 60, false);
    expect(walker.walking).toBe(true);
    const held = { ...walker.pos };
    for (let i = 0; i < 60; i++) walker.update(1 / 60, true);
    expect(walker.pos).toEqual(held);
  });
});

describe("the town crowd", () => {
  const TOWN = path.join(RES, "MODELS/Locations/town_Oxbay/town");

  it("really travels on the town mesh, not just plays the walk clip", () => {
    const files = readdirSync(TOWN);
    const patch = files.find((f) => /_pd\.ptc$/i.test(f) || /_p\.ptc$/i.test(f))!;
    const locators = files.find((f) => /_l\.gm$/i.test(f))!;
    const town = new WalkMesh(parsePtc(read(TOWN, patch)));
    const gotos = parseGm(read(TOWN, locators))
      .labels.filter((l) => l.groupName === "goto")
      .map((l) => ({ x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] }));
    expect(gotos.length).toBeGreaterThan(10);

    gotos.forEach((start, n) => {
      const walker = new Walker(town, start, 0, gotos, seededRandom(n + 1), { waitMin: 1, waitRange: 2 });
      let travelled = 0;
      let walkingFrames = 0;
      for (let i = 0; i < 60 * 120; i++) {
        const before = { ...walker.pos };
        walker.update(1 / 60, false);
        travelled += Math.hypot(walker.pos.x - before.x, walker.pos.z - before.z);
        if (walker.walking) walkingFrames++;
      }
      // While the walk clip plays they must cover ground at walking pace.
      const walkingSeconds = walkingFrames / 60;
      expect(walkingSeconds, `goto ${n}`).toBeGreaterThan(20);
      expect(travelled / walkingSeconds, `goto ${n}`).toBeGreaterThan(WALK_SPEED * 0.8);
    });
  });
});

describe("grass", () => {
  it("places Oxbay's grass on real ground", () => {
    const grs = parseGrs(read(PORT, "OXport_g.grs"));
    const mesh = new WalkMesh(parsePtc(read(PORT, "OXport_pd.ptc")));
    expect(grs.count).toBeGreaterThan(100);
    expect(Math.max(...grs.blades.filter((_, i) => i % 4 === 2))).toBeLessThanOrEqual(15);
    const { min, max } = mesh.ptc;
    for (let i = 0; i < grs.count; i++) {
      expect(grs.positions[i * 3]).toBeGreaterThan(min[0] - 40);
      expect(grs.positions[i * 3]).toBeLessThan(max[0] + 40);
      expect(grs.positions[i * 3 + 2]).toBeGreaterThan(min[2] - 40);
      expect(grs.positions[i * 3 + 2]).toBeLessThan(max[2] + 40);
    }
  });
});

describe("what the location scripts say about each model", () => {
  const dir = path.join(GAME, "PROGRAM/Locations/init");
  const table = parseLocations(readdirSync(dir).map((name) => ({ name, source: readFileSync(path.join(dir, name), "latin1") })));

  it("reads a river's layers, in order, with their sliding textures", () => {
    const { setups } = table.get("redmond_town_01")!;
    expect(setups.get("Red01_rt01")).toMatchObject({ tech: "LocationRiver", level: 98, slide: [0, -0.1, 0.15, 0] });
    expect(setups.get("Red01_rb01")).toMatchObject({ tech: "LocationRiverFloorBlend", level: 97 });
    expect(setups.get("Red01_re01")).toMatchObject({ tech: "", level: 96 });
  });

  it("reads where a model stands and how it is turned", () => {
    const artifact = table.get("treasure_alcove")!.setups.get("artifact")!;
    expect(artifact.locator).toEqual({ group: "gm", name: "artifact" });
    expect(artifact.rotate).toEqual([0, 0.777, 0]);
    expect(artifact.reflection).toBeCloseTo(0.4);
  });

  it("leaves a plain model plain", () => {
    expect(table.get("oxbay_town")!.setups.get("OXtown")).toMatchObject({ tech: "", level: null, locator: null, rotate: null });
    expect(table.get("oxbay_town")!.setups.get("oxtown_b04")).toMatchObject({ tech: "LocationModelBlend", level: 6 });
  });
});

describe("reload radii", () => {
  it("reads the boat's reach from locators_radius, as a shore needs", async () => {
    const dir = path.join(GAME, "PROGRAM/Locations/init");
    const table = parseLocations(readdirSync(dir).map((name) => ({ name, source: readFileSync(path.join(dir, name), "latin1") })));
    const boat = table.get("oxbay_shore_01")!.reloads.find((r) => r.name === "boat")!;
    expect(boat).toMatchObject({ go: "Oxbay", emerge: "reload_5", radius: 9 });
  });
});

describe("talking heads", () => {
  it("has a head and its clips for the player, with the actions the dialog plays", () => {
    const text = readFileSync(path.join(GAME, "RESOURCE/animation/Heads/h_Blaze.ani"), "latin1");
    const ani = parseAni(text);
    expect(ani.actions.has("dialog_idle")).toBe(true);
    expect(ani.actions.has("dialog_all")).toBe(true);
    expect(existsSync(path.join(GAME, "RESOURCE/animation", ani.animation))).toBe(true);
    expect(existsSync(path.join(GAME, "RESOURCE/MODELS/Heads/h_Blaze.gm"))).toBe(true);
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parseGm } from "../src/formats/gm";
import { parsePtc } from "../src/formats/ptc";
import { config } from "../src/engine/config";
import { cameraReach, followRadius, emptyInput, Player, zoomBy, ZOOM_MAX, ZOOM_MIN, type PlayerInput } from "../src/engine/player";
import { WalkMesh } from "../src/engine/walkmesh";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const PORT = path.join(GAME, "RESOURCE/MODELS/Locations/town_Oxbay/port");
const DT = 1 / 60;

let mesh: WalkMesh;
let start: { x: number; y: number; z: number };

/** A spot with clear ground in every direction, so speed tests never touch a boundary. */
function openGround(m: WalkMesh) {
  const p = m.ptc;
  const reach = 7;
  for (let t = 0; t < p.triangleCount; t++) {
    const v = p.indices[t * 3] * 3;
    const c = { x: p.vertices[v], y: p.vertices[v + 1], z: p.vertices[v + 2] };
    const clear = [0, 1, 2, 3, 4, 5, 6, 7].every((i) => {
      const a = (i * Math.PI) / 4;
      const pt = { x: c.x + Math.sin(a) * reach, y: c.y, z: c.z + Math.cos(a) * reach };
      const f = m.findNode(pt);
      return f.node >= 0 && Math.abs(f.y - c.y) < 1.5;
    });
    if (clear) return c;
  }
  throw new Error("no open ground");
}

function spawn(): Player {
  const player = new Player();
  player.place(mesh, start, 0);
  return player;
}

function run(player: Player, seconds: number, input: Partial<PlayerInput>, each?: () => void) {
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i++) {
    player.update(mesh, { ...emptyInput(), ...input }, DT);
    each?.();
  }
}

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

beforeAll(() => {
  mesh = new WalkMesh(parsePtc(readFileSync(path.join(PORT, "OXport_pd.ptc"))));
  start = openGround(mesh);
});

describe("ground speed matches potc_patch.ini", () => {
  it.each([
    ["forward", { forward: true }],
    ["backward", { backward: true }],
    ["strafe left", { left: true }],
    ["strafe right", { right: true }],
    ["diagonal", { forward: true, right: true }],
  ])("runs at run_speed going %s", (_name, input) => {
    const player = spawn();
    run(player, 1, input);
    expect(dist(player.pos, start)).toBeCloseTo(config.runSpeed, 0);
    expect(player.speed).toBeCloseTo(config.runSpeed, 1);
  });

  it("sprints at run_speed times sprint_multiplier", () => {
    const player = spawn();
    run(player, 1, { forward: true, sprint: true });
    expect(player.speed).toBeCloseTo(config.runSpeed * config.sprintMultiplier, 1);
  });

  it("moves at combat speed during an action", () => {
    const player = spawn();
    player.fighting = player.acting = true;
    run(player, 0.5, { forward: true });
    expect(player.speed).toBeCloseTo(config.combatMoveSpeed, 1);
  });
});

describe("look", () => {
  it("keeps the body on the camera heading while strafing", () => {
    const player = spawn();
    run(player, 0.2, { left: true, lookX: 20 });
    expect(player.bodyYaw).toBeCloseTo(player.viewYaw, 2);
  });

  it("clamps pitch to the stock range, and a wider one in first person", () => {
    const player = spawn();
    run(player, 1, { lookY: 500 });
    expect(player.pitch).toBeCloseTo(0.75);
    player.firstPerson = true;
    run(player, 1, { lookY: 500 });
    expect(player.pitch).toBeCloseTo(1.5);
  });
});

describe("jump", () => {
  it("peaks just under a metre, as the ini describes", () => {
    const player = spawn();
    const ground = player.pos.y;
    let peak = 0;
    run(player, 0.05, {});
    player.update(mesh, { ...emptyInput(), jumpPressed: true, jumpHeld: true }, DT);
    run(player, 1, {}, () => (peak = Math.max(peak, player.pos.y - ground)));
    expect(peak).toBeGreaterThan(0.8);
    expect(peak).toBeLessThan(1);
    expect(player.air).toBe(false);
  });

  it("keeps speed through a running jump", () => {
    const player = spawn();
    run(player, 0.5, { forward: true });
    player.update(mesh, { ...emptyInput(), forward: true, jumpPressed: true, jumpHeld: true }, DT);
    const speeds: number[] = [];
    run(player, 0.5, { forward: true }, () => player.air && speeds.push(player.speed));
    expect(speeds.length).toBeGreaterThan(10);
    expect(Math.min(...speeds)).toBeGreaterThan(config.runSpeed * 0.95);
  });

  it("rehops while jump is held", () => {
    const player = spawn();
    player.update(mesh, { ...emptyInput(), jumpPressed: true, jumpHeld: true }, DT);
    let takeoffs = 0;
    let wasAir = player.air;
    run(player, 3, { jumpHeld: true }, () => {
      if (player.air && !wasAir) takeoffs++;
      wasAir = player.air;
    });
    expect(takeoffs).toBeGreaterThanOrEqual(2);
  });

  it("stops firmly on landing with no input", () => {
    const player = spawn();
    run(player, 0.5, { forward: true });
    player.update(mesh, { ...emptyInput(), forward: true, jumpPressed: true, jumpHeld: true }, DT);
    run(player, 0.3, {});
    run(player, 1.5, {});
    expect(player.speed).toBeLessThan(0.05);
  });
});

describe("walk mesh", () => {
  it("never lets a long run leave the mesh", () => {
    const player = spawn();
    for (let i = 0; i < 8; i++) {
      run(player, 4, { forward: true, sprint: true, lookX: 40 });
      const here = mesh.findNode({ ...player.pos, y: player.pos.y + 0.5 });
      expect(here.node).toBeGreaterThanOrEqual(0);
    }
  });

  it("loads the locators the port spawns on", () => {
    const gm = parseGm(readFileSync(path.join(PORT, "OXport_l.gm")));
    expect(gm.labels.some((l) => l.groupName === "reload" && l.name === "reload1")).toBe(true);
  });
});

describe("the follow camera", () => {
  it("eases in at 10 per second and out at 7, as ChangeRadius does", () => {
    expect(followRadius(3, 1, 0.01)).toBeCloseTo(2.8);
    expect(followRadius(1, 3, 0.01)).toBeCloseTo(1.14);
  });

  it("never goes through the wall behind the character", () => {
    expect(cameraReach(2, 0.25)).toBeCloseTo(1.75);
    for (const hit of [0.05, 0.2, 0.4, 0.6, 1]) expect(cameraReach(hit, 0.25)).toBeLessThan(hit);
  });

  it("zooms with the wheel, in to first person and out to a limit", () => {
    expect(zoomBy(3, 100)).toBeCloseTo(3.6);
    expect(zoomBy(3, -100)).toBeCloseTo(2.5);
    let zoom = 3;
    for (let i = 0; i < 50; i++) zoom = zoomBy(zoom, 100);
    expect(zoom).toBe(ZOOM_MAX);
    for (let i = 0; i < 50; i++) zoom = zoomBy(zoom, -100);
    expect(zoom).toBe(0);
    expect(zoomBy(zoom, 100)).toBe(ZOOM_MIN);
  });

  it("never quite snaps, however long the frame", () => {
    expect(followRadius(3, 1, 1)).toBeCloseTo(1.02);
  });
});

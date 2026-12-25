import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PtcFile } from "../src/formats/ptc";
import { BladeTrail } from "../src/engine/bladetrail";
import { BodySplash, Eagle, Flies, Lizard, middleOf, Rat } from "../src/engine/landanimals";
import { WalkMesh } from "../src/engine/walkmesh";
import { planWildlife } from "../src/engine/wildlife";

/** A flat strip of `n` squares of two metres, two triangles each, that all lead to one another. */
function strip(n: number): WalkMesh {
  const vertices: number[] = [];
  for (let i = 0; i <= n; i++) vertices.push(i * 2, 1, 0, i * 2, 1, 2);
  const indices: number[] = [];
  const neighbours: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 3];
    const t = i * 2;
    indices.push(a, b, c, c, b, d);
    neighbours.push(t - 1, t + 1, -1, t, -1, i + 1 < n ? t + 2 : -1);
  }
  const count = n * 2;
  const lineSize = Math.ceil(count / 4);
  const pathTable = new Uint8Array(count * lineSize);
  for (let from = 0; from < count; from++)
    for (let to = 0; to < count; to++) {
      const edge = from === to ? 3 : from % 2 === 0 ? (to > from ? 1 : 0) : to > from ? 2 : 0;
      pathTable[from * lineSize + (to >> 2)] |= edge << ((to & 3) * 2);
    }
  return new WalkMesh({
    min: [0, 1, 0], max: [n * 2, 1, 2], mapWidth: 1, mapLength: 1, triangleCount: count,
    vertices: new Float32Array(vertices), indices: new Uint16Array(indices), neighbours: new Int16Array(neighbours),
    normals: new Float32Array([0, 1, 0]), normalIndex: new Uint16Array(count),
    materials: ["snd_ground"], materialIndex: new Uint8Array(count),
    map: new Uint32Array([0, count]), mapIndices: new Uint16Array(Array.from({ length: count }, (_, i) => i)),
    lineSize, pathTable,
  } as unknown as PtcFile);
}

/** The same numbers every run. */
function dice(seed: number): () => number {
  let x = seed;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
}
const AWAY = { x: 1000, z: 1000 };
const fine = { day: true, rain: false, storm: false, fog: 0, wind: 3 };

describe("animals on land", () => {
  it("a lizard sits still until stepped on, then runs and settles again", () => {
    const l = new Lizard(strip(10), dice(5));
    const from = { ...l.pos };
    for (let i = 0; i < 90; i++) l.update(0.1, AWAY);
    expect(l.pos).toEqual(from);
    expect(l.pose.paused).toBe(true);
    let far = 0;
    let ran = false;
    for (let i = 0; i < 20 && !ran; i++) {
      l.update(0.05, { x: l.pos.x, z: l.pos.z });
      ran = !l.pose.paused;
    }
    expect(ran).toBe(true);
    expect(l.pose.speed).toBe(2.4);
    for (let i = 0; i < 1000 && !l.pose.paused; i++) {
      const x = l.pos.x;
      l.update(0.05, AWAY);
      far = Math.max(far, Math.abs(l.pos.x - x));
    }
    expect(far).toBeLessThanOrEqual(0.6 * 2.4 * 0.05 + 1e-6);
    expect(l.pose.paused).toBe(true);
  });

  it("a rat does all it can, keeps to the floor, and calms down once the player is four metres off", () => {
    const mesh = strip(12);
    const r = new Rat(mesh, dice(11));
    const clips = new Set<string>();
    for (let i = 0; i < 6000; i++) {
      r.update(0.05, AWAY);
      clips.add(r.pose.clip);
      expect(mesh.findNode(r.pos).node).toBeGreaterThanOrEqual(0);
      expect(r.pos.y).toBeCloseTo(1, 2);
    }
    expect([...clips].sort()).toEqual(["eat", "idle", "idle_stand", "run"]);
    r.update(0.05, r.pos);
    for (let i = 0; i < 40 && !r.panic; i++) r.update(0.05, r.pos);
    expect(r.panic).toBe(true);
    expect(r.pose).toMatchObject({ clip: "panic_run", speed: 2.2 });
    r.update(0.05, AWAY);
    expect(r.panic).toBe(false);
  });

  it("the eagle circles twenty metres out, thirty up, facing where it goes", () => {
    const mesh = strip(10);
    const middle = middleOf(mesh);
    expect(middle.x).toBeCloseTo(10);
    const e = new Eagle(middle, dice(3));
    for (let i = 0; i < 4000; i++) {
      const before = { ...e.pos };
      e.update(0.05);
      expect(Math.hypot(e.pos.x - middle.x, e.pos.z - middle.z)).toBeCloseTo(20);
      expect(Math.abs(e.pos.y - middle.y - 30)).toBeLessThan(1.2);
      if (i) expect(Math.sin(e.yaw) * (e.pos.x - before.x) + Math.cos(e.yaw) * (e.pos.z - before.z)).toBeGreaterThan(0);
    }
  });

  it("flies keep within a metre or so of their lamp and are not drawn from afar", () => {
    const f = new Flies(5, 3, 5, dice(8));
    for (let i = 0; i < 500; i++) f.update(0.05, { x: 5, y: 2, z: 8 });
    expect(f.sprites.length).toBeGreaterThan(0);
    for (const s of f.sprites) {
      expect(Math.hypot(s.x - 5, s.y - 3, s.z - 5)).toBeLessThan(1.7);
      expect(s.alpha).toBe(1);
      expect([0, 1, 2, 3]).toContain(s.frame);
    }
    f.update(0.05, { x: 5, y: 3, z: 23 });
    expect(f.sprites[0].alpha).toBeCloseTo(0.3);
    f.update(0.05, { x: 5, y: 3, z: 26 });
    expect(f.sprites.length).toBe(0);
  });

  it("the scripts' dice let them out by place, weather and hour", () => {
    const always = () => 0;
    expect(planWildlife("jungle", fine, always)).toEqual({ eagle: true, lizards: true, rats: 1 });
    expect(planWildlife("jungle", { ...fine, day: false }, always).eagle).toBe(false);
    expect(planWildlife("jungle", { ...fine, storm: true }, always)).toEqual({ eagle: false, lizards: false, rats: 1 });
    expect(planWildlife("Dungeon", { ...fine, storm: true }, always).rats).toBe(16);
    expect(planWildlife("dungeon", fine, always).rats).toBe(16);
    expect(planWildlife("town", { ...fine, wind: 12 }, always).rats).toBe(0);
    expect(planWildlife("tavern", fine, always)).toEqual({ eagle: false, lizards: false, rats: 0 });
    const never = () => 0.999;
    expect(planWildlife("Dungeon", fine, never).rats).toBe(0);
  });
});

describe("a body into the sea, and a blade through the air", () => {
  it("throws up drops that fall back and fade", () => {
    const s = new BodySplash(0, 0, 0, dice(2));
    let top = 0;
    let t = 0;
    let brightest = 0;
    while (!s.done && t < 5) {
      s.update(0.02);
      t += 0.02;
      top = Math.max(top, ...s.sprites.map((d) => d.y));
      brightest = Math.max(brightest, s.sprites[0].alpha);
    }
    expect(t).toBeCloseTo(0.8, 1);
    expect(top).toBeGreaterThan(0.4);
    expect(top).toBeLessThan(0.9);
    expect(brightest).toBeCloseTo(0.2);
    expect(s.sprites[0].alpha).toBeLessThan(0.02);
  });

  it("the streak is the last 0.1 s of the edge's way, and only while the blade swings", () => {
    const trail = new BladeTrail({ sceneDepth: { value: null }, viewport: { value: new THREE.Vector2() } });
    const at = (x: number) => [{ x, y: 0, z: 0 }, { x, y: 1, z: 0 }] as const;
    for (let i = 0; i < 30; i++) trail.update(0.02, ...at(i), true);
    expect(trail.mesh.visible).toBe(true);
    const range = trail.mesh.geometry.drawRange.count / 6;
    expect(range).toBeGreaterThanOrEqual(4);
    expect(range).toBeLessThanOrEqual(5);
    expect(trail.mesh.geometry.getAttribute("position").getX(0)).toBe(29);
    const glow = trail.mesh.geometry.getAttribute("glow");
    expect([glow.getX(0), glow.getY(0), glow.getZ(0), glow.getW(0)].map((v) => Math.round(v * 255))).toEqual([64, 64, 64, 64]); // grey, as every blade in initItems.c
    trail.update(0.02, ...at(30), false);
    expect(trail.mesh.visible).toBe(false);
  });
});

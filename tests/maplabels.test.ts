import { describe, expect, it } from "vitest";
import { fadeLocationLabels, separateLabels, type LabelBox } from "../src/engine/worldmap";

const overlap = (a: LabelBox, b: LabelBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("world map labels, as WdmIslands lays them out", () => {
  it("leaves the first label where it is and moves the next off it by the shorter way", () => {
    const boxes = [
      { x: 100, y: 100, w: 120, h: 20 },
      { x: 110, y: 110, w: 100, h: 20 },
    ];
    separateLabels(boxes);
    expect(boxes[0]).toEqual({ x: 100, y: 100, w: 120, h: 20 });
    expect(boxes[1].x).toBe(110);
    expect(boxes[1].y).toBe(120); // ten down beats a hundred and ten across
    expect(overlap(boxes[0], boxes[1])).toBe(false);
  });

  it("moves up when the label sits above the other's middle", () => {
    const boxes = [
      { x: 0, y: 100, w: 100, h: 20 },
      { x: 0, y: 95, w: 100, h: 20 },
    ];
    separateLabels(boxes);
    expect(boxes[1].y).toBe(80);
  });

  it("does not touch labels that are clear of each other", () => {
    const boxes = [
      { x: 0, y: 0, w: 50, h: 10 },
      { x: 60, y: 0, w: 50, h: 10 },
    ];
    separateLabels(boxes);
    expect(boxes[1]).toEqual({ x: 60, y: 0, w: 50, h: 10 });
  });

  it("fades town labels in below heightViewLabel and out above it, at 1.5 a second", () => {
    expect(fadeLocationLabels(0, 150, 250, 0.2)).toBeCloseTo(0.3);
    expect(fadeLocationLabels(0.9, 150, 250, 1)).toBe(1);
    expect(fadeLocationLabels(1, 300, 250, 0.2)).toBeCloseTo(0.7);
    expect(fadeLocationLabels(0.1, 300, 250, 1)).toBe(0);
  });
});

import { MapShip, trackStrip, updateTrack, TRACK_LINES } from "../src/engine/worldmap";

describe("a map ship's wake, as WdmShip::UpdateWaterMark draws it", () => {
  const sail = (speed: number, seconds: number) => {
    const ship = new MapShip(0, 0, 0, () => 0.5);
    for (let t = 0; t < seconds; t += 0.02) {
      ship.speed = speed;
      ship.z += speed * 0.02;
      updateTrack(ship, 0.02);
    }
    return ship;
  };

  it("trails behind a ship under way, each line further back", () => {
    const ship = sail(20, 5);
    for (let i = 1; i < TRACK_LINES; i++) expect(ship.track[i].z).toBeLessThan(ship.track[i - 1].z);
    expect(ship.z - ship.track[TRACK_LINES - 1].z).toBeGreaterThan(10);
    expect(ship.track[TRACK_LINES - 1].size).toBeGreaterThan(ship.track[0].size);
  });

  it("is nothing at rest", () => {
    const ship = sail(0, 5);
    expect(ship.track.every((l) => l.size < 1e-6)).toBe(true);
  });

  it("fades along its length and with the ship", () => {
    const ship = sail(20, 5);
    const strip = trackStrip(ship, 1);
    expect(strip[2]).toBe(1);
    expect(strip[(TRACK_LINES * 2) * 5 + 2]).toBeCloseTo(0);
    expect(trackStrip(ship, 0.5)[2]).toBe(0.5);
  });
});

import { EncounterGenerator, warringPair, WarSmoke } from "../src/engine/worldmap";

describe("warring ships on the map, as WorldMap::CreateWarringShips makes them", () => {
  it("are two ships either side of a point, each the other's", () => {
    let n = 0;
    const random = () => [0.3, 0.6, 0.2, 0.9][n++ % 4];
    const one = warringPair(100, 50, 90, random);
    const two = one.partner!;
    expect(two.partner).toBe(one);
    expect((one.ship.x + two.ship.x) / 2).toBeCloseTo(100);
    expect((one.ship.z + two.ship.z) / 2).toBeCloseTo(50);
    const apart = Math.hypot(one.ship.x - two.ship.x, one.ship.z - two.ship.z);
    expect(apart).toBeGreaterThan(9);
    expect(apart).toBeLessThan(14);
    expect(one.kind).toBe("warring");
    expect(one.life).toBe(two.life);
  });

  it("come up from the generator now and then", () => {
    const g = new EncounterGenerator();
    let n = 0;
    // Rolls: merchant fails, warring passes, then the spot and the pair.
    const rolls = [0.999, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    const hit = g.update(1, 0, 0, 0, [], () => rolls[Math.min(n++, rolls.length - 1)]);
    expect(hit?.kind).toBe("warring");
    expect(hit?.partner).toBeTruthy();
  });

  it("fire broadsides of twelve puffs a side, which burst out sideways, then fade", () => {
    const smoke = new WarSmoke();
    const ship = { x: 0, z: 0, yaw: 0 } as never;
    for (let t = 0; t < 20 && !smoke.puffs.length; t += 0.05) smoke.update(0.05, ship, 1, () => 0.5);
    expect(smoke.puffs.length).toBe(24);
    for (let t = 0; t < 1; t += 0.05) smoke.update(0.05, ship, 1, () => 0.99);
    const xs = smoke.puffs.map((p) => p.x);
    expect(Math.max(...xs)).toBeGreaterThan(1);
    expect(Math.min(...xs)).toBeLessThan(-1);
    for (let t = 0; t < 5; t += 0.05) smoke.update(0.05, ship, 1, () => 0.99);
    expect(smoke.puffs.length).toBe(0);
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parsePtc } from "../src/formats/ptc";
import { emptyInput, Player } from "../src/engine/player";
import { WalkMesh } from "../src/engine/walkmesh";
import { parseBumpZap } from "../src/formats/bumpzap";
import { parseWeather, seaAttenuation, seaFresnel, shadowSunDirection, sunDirection, interiorAmbient } from "../src/engine/weather";
import { CYCLE_TO_RADIANS, rideWaves, harmonicsOf, LOCATION_MAX_SEA_HEIGHT, parseHarmonic, SeaWaves } from "../src/engine/waves";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const init = (file: string) => readFileSync(path.join(GAME, "PROGRAM/Weather/Init", file), "latin1");

describe("harmonics", () => {
  it("loads what sea.dll stores for each field", () => {
    const h = parseHarmonic("1.87,12.0,0.202,82.28,78.00");
    expect(Math.hypot(h.dirX, h.dirZ)).toBeCloseTo(48, 3); // frequency x 4
    expect(h.dirX).toBeCloseTo(Math.cos(1.87) * 48, 3);
    expect(h.dirZ).toBeCloseTo(Math.sin(1.87) * 48, 3);
    expect(h.amplitude).toBe(0.202); // not scaled
    expect(h.phase).toBeCloseTo(329.12, 3);
    expect(h.speed).toBe(312);
  });

  it("reads each weather's own list", () => {
    expect(harmonicsOf(init("Day.c"), "Blue Sky")).toHaveLength(3);
    expect(harmonicsOf(init("DayStorm.c"), "Day Storm")).toHaveLength(10);
  });

  it("gives Blue Sky a long, slow swell", () => {
    const [first] = harmonicsOf(init("Day.c"), "Blue Sky");
    const wavelength = 2048 / Math.hypot(first.dirX, first.dirZ);
    const period = 2048 / Math.abs(first.speed);
    expect(wavelength).toBeCloseTo(51.2, 1);
    expect(period).toBeCloseTo(6.56, 1);
  });
});

describe("sea surface", () => {
  it("rests above zero in a calm location, as sea.dll lifts it", () => {
    const sea = new SeaWaves(harmonicsOf(init("Day.c"), "Blue Sky"));
    expect(sea.total).toBeCloseTo(0.5824, 4);
    expect(sea.offset).toBeCloseTo(0.5824, 4);
    expect(sea.scale).toBeCloseTo(LOCATION_MAX_SEA_HEIGHT / (0.5824 * 2), 4);

    let lowest = Infinity;
    let highest = -Infinity;
    for (let t = 0; t < 120; t += 0.25) {
      sea.update(t, 0, 0);
      for (let x = -200; x <= 200; x += 7) {
        for (let z = -200; z <= 200; z += 7) {
          const { y } = sea.sample(x, z);
          lowest = Math.min(lowest, y);
          highest = Math.max(highest, y);
        }
      }
    }
    expect(lowest).toBeGreaterThan(0);
    expect(highest).toBeLessThanOrEqual(0.5824 + LOCATION_MAX_SEA_HEIGHT / 2 + 0.001);
    expect(highest - lowest).toBeGreaterThan(0.7);
  });

  it("squeezes a storm into MaxSeaHeight in a location", () => {
    const sea = new SeaWaves(harmonicsOf(init("DayStorm.c"), "Day Storm"));
    expect(sea.total).toBeCloseTo(5.362, 2);
    expect(sea.offset).toBeCloseTo(LOCATION_MAX_SEA_HEIGHT / 2, 4); // past the limit, half of it
    sea.update(10, 0, 0);
    for (let x = -200; x <= 200; x += 11) {
      const { y } = sea.sample(x, 30);
      expect(y).toBeGreaterThan(-0.01);
      expect(y).toBeLessThan(LOCATION_MAX_SEA_HEIGHT + 0.01);
    }
  });

  it("matches the decompiled sum", () => {
    const harmonics = harmonicsOf(init("Day.c"), "Blue Sky");
    const sea = new SeaWaves(harmonics);
    sea.update(3.5, 0, 0);
    const [x, z] = [41.3, -17.8];
    let sum = 0;
    for (const h of harmonics) {
      const index = Math.round(h.dirZ * z + sea.phaseOf(h) + h.dirX * x) & 2047;
      sum += h.amplitude * Math.cos(index * CYCLE_TO_RADIANS);
    }
    const k = (1 - Math.hypot(x, z) / 10000) * sea.scale;
    expect(sea.sample(x, z).y).toBeCloseTo(sum * k + sea.offset, 4);
  });

  it("has a normal that matches its slope", () => {
    const sea = new SeaWaves(harmonicsOf(init("Day.c"), "Blue Sky"));
    sea.update(7, 0, 0);
    const e = 1.5;
    for (const [x, z] of [[12, 30], [-60, 8], [101, -44]]) {
      const n = sea.sample(x, z);
      const dx = (sea.sample(x + e, z).y - sea.sample(x - e, z).y) / (2 * e);
      const dz = (sea.sample(x, z + e).y - sea.sample(x, z - e).y) / (2 * e);
      expect(n.nx / n.ny).toBeCloseTo(-dx, 2);
      expect(n.nz / n.ny).toBeCloseTo(-dz, 2);
    }
  });

  it("is flat with no harmonics, as WaveXZ returns zero", () => {
    expect(new SeaWaves([]).sample(5, 5)).toEqual({ y: 0, nx: 0, ny: 1, nz: 0 });
  });
});

describe("standing in the sea", () => {
  let mesh: WalkMesh;

  beforeAll(() => {
    const ptc = path.join(GAME, "RESOURCE/MODELS/Locations/town_Oxbay/port/OXport_pd.ptc");
    mesh = new WalkMesh(parsePtc(readFileSync(ptc)));
  });

  const spot = () => {
    const p = mesh.ptc;
    for (let t = 0; t < p.triangleCount; t++) {
      const v = p.indices[t * 3] * 3;
      const c = { x: p.vertices[v], y: p.vertices[v + 1], z: p.vertices[v + 2] };
      if (c.y < -2.6) return c;
    }
    throw new Error("no deep ground");
  };

  const still = (level: number) => ({ sample: () => ({ y: level, nx: 0, nz: 0 }) });

  it("swims only past 0.8 of body height, and holds the change for 0.8 seconds", () => {
    const player = new Player();
    player.place(mesh, spot(), 0);
    const floor = player.pos.y;

    player.water = still(floor + 1.8 * 0.8 - 0.1);
    for (let i = 0; i < 30; i++) player.update(mesh, emptyInput(), 1 / 60);
    expect(player.isSwim).toBe(false);

    player.water = still(floor + 1.8 * 0.8 + 0.1);
    for (let i = 0; i < 6; i++) player.update(mesh, emptyInput(), 1 / 60);
    expect(player.isSwim).toBe(true);
    expect(player.pos.y).toBeCloseTo(floor + 0.1, 1);

    player.water = still(floor);
    for (let i = 0; i < 24; i++) player.update(mesh, emptyInput(), 1 / 60);
    expect(player.isSwim).toBe(true); // still inside the lockout
    for (let i = 0; i < 60; i++) player.update(mesh, emptyInput(), 1 / 60);
    expect(player.isSwim).toBe(false);
  });

  it("stays on the walk mesh while waves push it", () => {
    const player = new Player();
    player.place(mesh, spot(), 0);
    const sea = new SeaWaves(harmonicsOf(init("Day.c"), "Blue Sky"));
    player.water = sea;
    for (let i = 0; i < 60 * 30; i++) {
      sea.update(i / 60, player.pos.x, player.pos.z);
      player.update(mesh, emptyInput(), 1 / 60);
      expect(player.node).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(player.pos.y)).toBe(true);
    }
  });
});


describe("sea shading data", () => {
  const blue = () => parseWeather(init("Day.c"), "Blue Sky");
  it("projects the morning shadow across the pier without changing the sun", () => {
    const morning = parseWeather(init("Morning.c"), "Morning");
    const [x, y, z] = sunDirection(morning);
    expect(z).toBeGreaterThan(0);
    expect(shadowSunDirection(morning)).toEqual([x, y, -z]);
    for (const w of [blue(), parseWeather(init("Evening.c"), "Red Sky")]) {
      expect(shadowSunDirection(w)).toEqual(sunDirection(w));
    }
  });


  it("reads Blue Sky from the script", () => {
    const w = blue();
    expect(w.sea.fresnel).toBe(0.7);
    expect(w.sea.reflection).toBe(0.7);
    expect(w.sea.attenuation).toBe(0.8);
    expect(w.sea.transparency).toBe(0.9);
    expect(w.sea.waterColor[0]).toBeCloseTo(30 / 255, 4);
    expect(w.sea.roadStart).toBe(0.99);
    expect(w.sunAzimuth).toBeCloseTo(Math.PI / 2, 4);
    expect(w.skyDir).toBe("weather/skies/8/");
  });

  it("puts the sun where sea.dll does", () => {
    const [x, y, z] = sunDirection(blue());
    expect(x).toBeCloseTo(0, 3);
    expect(y).toBeCloseTo(Math.sin(0.95), 3);
    expect(z).toBeCloseTo(-Math.cos(0.95), 3);
  });

  it("makes water mirror-like at grazing angles and weak looking straight down", () => {
    expect(seaFresnel(0, 0.7)).toBeCloseTo(0.9, 3);
    expect(seaFresnel(1, 0.7)).toBeLessThan(0.05);
    expect(seaFresnel(0.3, 0.7)).toBeGreaterThan(seaFresnel(0.8, 0.7));
  });

  it("lets more through looking straight down", () => {
    expect(seaAttenuation(0, 0.8)).toBe(0);
    expect(seaAttenuation(1, 0.8)).toBeCloseTo(Math.exp(-0.8), 2);
  });

  it("gives each interior its technique's ambient", () => {
    expect(interiorAmbient("residence")[0]).toBeCloseTo(0x85 / 255, 4);
    expect(interiorAmbient("jail")[2]).toBeCloseTo(0x1c / 255, 4);
    expect(interiorAmbient(null)[0]).toBeCloseTo(0x30 / 255, 4);
  });

  it("decodes bump.zap as normals that rest along -y", () => {
    const file = path.join(GAME, "RESOURCE/Textures/WEATHER/SEA/BUMP_G3/bump.zap");
    const bump = parseBumpZap(readFileSync(file));
    expect(bump.frames).toHaveLength(31);
    expect(bump.width).toBe(128);
    let sum = 0;
    const frame = bump.frames[0];
    for (let i = 0; i < frame.length; i += 4) sum += frame[i + 1] / 255;
    expect(sum / (frame.length / 4)).toBeLessThan(0.15); // green near 0, so y near -1 after _bx2
  });
});

describe("a ship in a storm", () => {
  const storm = () => new SeaWaves(harmonicsOf(readFileSync(path.join(GAME, "PROGRAM/Weather/Init/DayStorm.c"), "latin1"), "Day Storm"), 1000);

  it("sits on the water at every moment, with no lag", () => {
    const waves = storm();
    let lowest = Infinity;
    let highest = -Infinity;
    for (let t = 0; t < 30; t += 0.1) {
      waves.update(t, 0, 0);
      const { y } = rideWaves(waves, 0, 0, 0.7, 22, 6);
      lowest = Math.min(lowest, y);
      highest = Math.max(highest, y);
      expect(Math.abs(y - waves.sample(0, 0).y)).toBeLessThan(1.5); // the hull's middle, near that one point
    }
    expect(highest - lowest).toBeGreaterThan(2);
  });

  it("tips the bow up as a crest passes under it, on any heading", () => {
    const crest = new SeaWaves([{ dirX: 0, dirZ: 8, amplitude: 3, phase: 0, speed: 0 }], 1000);
    crest.update(0, 0, 0);
    // A long swell rising to +z: the sum is largest at z = 0, so stand on its near slope, climbing.
    const quarter = -2048 / 8 / 4;
    const bowUp = rideWaves(crest, 0, quarter, 0, 22, 6);
    expect(bowUp.pitch).toBeLessThan(-0.01); // rotation about x is negative with the bow high
    expect(Math.abs(bowUp.roll)).toBeLessThan(0.001);
    const turned = rideWaves(crest, 0, quarter, Math.PI, 22, 6);
    expect(turned.pitch).toBeCloseTo(-bowUp.pitch, 5);
    const beamOn = rideWaves(crest, 0, quarter, Math.PI / 2, 22, 6);
    expect(Math.abs(beamOn.pitch)).toBeLessThan(0.001);
    expect(Math.abs(beamOn.roll)).toBeGreaterThan(0.01);
  });
});

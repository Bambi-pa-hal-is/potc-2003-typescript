import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { stormHullDamage, stormSailDamage, stormShove } from "../src/engine/sailing";
import { harmonicsOf } from "../src/engine/waves";
import { parseWeather } from "../src/engine/weather";
import { EncounterGenerator, StormGenerator } from "../src/engine/worldmap";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const script = () => readFileSync(path.join(GAME, "PROGRAM/Weather/Init/DayStorm.c"), "latin1");

describe("storm weather", () => {
  it("reads Day Storm from the game", () => {
    const w = parseWeather(script(), "Day Storm");
    expect(w.fogDensity).toBeCloseTo(0.03);
    expect(w.skyDir.toLowerCase()).toContain("skies/7");
    expect(w.windMax).toBeGreaterThan(w.windMin);
    expect(harmonicsOf(script(), "Day Storm").length).toBeGreaterThanOrEqual(10);
  });

  it("hurts a ship more side-on to the wind", () => {
    const wind = { angle: 0, speed: 20 };
    expect(stormHullDamage(500, 0, wind)).toBeCloseTo(0.25 * 5 * 1.1);
    expect(stormHullDamage(500, Math.PI / 2, wind)).toBeCloseTo(5 * 1.1);
  });

  it("shoves the helm, within limits", () => {
    expect(stormShove(0, () => 1)).toBeCloseTo(0.04);
    expect(stormShove(0.06, () => 1)).toBe(0.07);
    expect(stormShove(-0.06, () => 0)).toBe(-0.07);
  });
});

describe("map rolls", () => {
  it("rolls for ships once a second, not every frame", () => {
    const g = new EncounterGenerator();
    let rolls = 0;
    const random = () => {
      rolls++;
      return 0.999;
    };
    for (let i = 0; i < 60; i++) g.update(1 / 60, 0, 0, 0, [], random);
    expect(rolls).toBeLessThanOrEqual(3);
  });

  it("brews one storm at a time", () => {
    const g = new StormGenerator();
    expect(g.update(2, 1, 0, 0, () => 0)).toBeNull();
    expect(g.update(2, 0, 0, 0, () => 0)).not.toBeNull();
  });
});

describe("a storm on the sails", () => {
  it("tears a full spread most, and bare poles hardly at all", () => {
    const wind = { angle: 0, speed: 20 };
    const side = Math.PI / 2;
    expect(stormSailDamage(200, side, wind, 1)).toBeCloseTo(2.2);
    expect(stormSailDamage(200, side, wind, 0.5)).toBeCloseTo(1.1);
    expect(stormSailDamage(200, side, wind, 0)).toBeCloseTo(0.3);
    expect(stormSailDamage(200, 0, wind, 1)).toBeCloseTo(0.55);
  });
});

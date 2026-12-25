import { describe, expect, it } from "vitest";
import { ALONE, FIELDS, readRules, TOGETHER } from "../src/net/rules";

describe("the rules of a game with others", () => {
  it("differ from the original only with others", () => {
    expect([ALONE.fastEnemies, ALONE.attackOnTheMove, ALONE.officers]).toEqual([false, false, true]);
    expect([TOGETHER.fastEnemies, TOGETHER.attackOnTheMove, TOGETHER.officers]).toEqual([true, true, false]);
  });

  it("have each a place in the host's form, and the defaults keep to their bounds", () => {
    expect(FIELDS.map((f) => f.key).sort()).toEqual(Object.keys(TOGETHER).sort());
    expect(readRules(TOGETHER)).toEqual(TOGETHER);
  });

  it("are held to their bounds, and nonsense is left out", () => {
    const rules = readRules({ maxPlayers: 99, reviveHealth: -3, gatherSeconds: 12, downSeconds: "long", fastEnemies: false, friendlyFire: "yes", extra: 1 });
    expect(rules).toMatchObject({ maxPlayers: 4, reviveHealth: 0.1, gatherSeconds: 10, downSeconds: 30, fastEnemies: false, friendlyFire: false });
    expect("extra" in rules).toBe(false);
    expect(readRules(null)).toEqual(TOGETHER);
    expect(readRules({ maxPlayers: NaN })).toEqual(TOGETHER);
  });
});

import { describe, expect, it } from "vitest";
import { comparePeople, positions } from "../tools/sbs/ai-compare";
import { GameplayRandom } from "../src/dev/ai-random";
import { trajectories, repeatability } from "../tools/sbs/ai-report";

describe("NPC comparison", () => {
  it("compares identity case insensitively and includes vertical separation", () => {
    expect(comparePeople(["Guard@1,2,3"], ["guard@1,2,6"], 2)[0]).toMatchObject({ distance: 3, status: "position differs" });
  });
  it("does not silently drop NPCs present in only one game", () => {
    expect(comparePeople(["a@0,0,0"], ["b@0,0,0"], 2).map(r => r.status)).toEqual(["missing in port", "extra in port"]);
  });
  it("rejects malformed or duplicate telemetry", () => {
    expect(() => positions(["a@NaN,0,0"])).toThrow();
    expect(() => positions(["a@0,0,0", "A@0,0,0"])).toThrow();
  });
  it("accepts the tolerance boundary and empty scenes", () => {
    expect(comparePeople(["a@0,0,0"], ["a@2,0,0"], 2)[0].status).toBe("within tolerance");
    expect(comparePeople([], [], 2)).toEqual([]);
  });
});

describe("seeded gameplay randomness", () => {
  it("matches the MSVC rand15 reference sequence", () => {
    const rng = new GameplayRandom(1);
    expect(Array.from({ length: 5 }, () => rng.next15())).toEqual([41, 18467, 6334, 26500, 19169]);
    expect(rng.draws).toBe(5);
  });
  it("reproduces a stream and clamps the original integer upper endpoint", () => {
    const a = new GameplayRandom(0xffffffff), b = new GameplayRandom(0xffffffff);
    expect(Array.from({ length: 100 }, a.next15)).toEqual(Array.from({ length: 100 }, b.next15));
    a.next15 = () => 32767;
    expect(a.integer(5)).toBe(5);
  });
});

describe("trajectories", () => {
  const row = (a: number[] | null, b: number[] | null) => comparePeople(a ? [`a@${a}`] : [], b ? [`a@${b}`] : [], 2);
  it("measures accumulated travel, separation and first divergence", () => {
    const samples = [
      { elapsed: 0, rows: row([0, 0, 0], [0, 0, 0]) },
      { elapsed: 1, rows: row([3, 0, 0], [0, 0, 0]) },
      { elapsed: 2, rows: row([0, 0, 0], [0, 0, 0]) },
    ];
    expect(trajectories(samples, 2)[0]).toMatchObject({ originalTravel: 6, portTravel: 0, maxError: 3, firstDivergence: 1 });
  });
  it("does not connect a path through missing samples", () => {
    const samples = [
      { elapsed: 0, rows: row([0, 0, 0], [0, 0, 0]) },
      { elapsed: 1, rows: row(null, [0, 0, 0]) },
      { elapsed: 2, rows: row([100, 0, 0], [0, 0, 0]) },
    ];
    expect(trajectories(samples, 2)[0]).toMatchObject({ originalTravel: 0, missingSamples: 1 });
  });
  it("checks each game's reproducibility independently", () => {
    const runs = [
      { location: "port", entry: "gate", repeat: 1, samples: [{ elapsed: 0, rows: row([0, 0, 0], [0, 0, 0]) }] },
      { location: "port", entry: "gate", repeat: 2, samples: [{ elapsed: 0, rows: row([3, 0, 0], [1, 0, 0]) }] },
    ];
    expect(repeatability(runs, 2)[0].sides.map(s => s.status)).toEqual(["differs", "within tolerance"]);
    runs[1].samples = [];
    expect(repeatability(runs, 2)[0].sides.map(s => s.status)).toEqual(["incomplete", "incomplete"]);
  });
});

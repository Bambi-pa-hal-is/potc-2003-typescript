import { describe, expect, it } from "vitest";
import { Crew, DECK, GUN, HATCH, SHIP_SAIL, SHIP_STORM, SHIP_WAR, SHROUD_FOOT, SHROUD_TOP, walkMap, YARD } from "../src/engine/shipcrew";

const dice = () => {
  let n = 11;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
};
/** A deck of four points round a hatch, a gun to starboard, and shrouds up to a yard. */
const POINTS: [number, number, number, number][] = [
  [0, 1, 4, DECK], [0, 1, -4, DECK], [-2, 1, 0, DECK], [0, 1, 0, HATCH], [2, 1, 0, GUN],
  [3, 2, 4, SHROUD_FOOT], [2, 8, 4, SHROUD_TOP], [4, 8, 4, YARD],
];
const PATHS = [[0, 2], [2, 1], [1, 4], [4, 0], [3, 2], [0, 5], [5, 6], [6, 7]];
const map = () => walkMap(POINTS.length, POINTS.flatMap((p) => p.slice(0, 3)), [...PATHS.map(([a, b]) => a * 256 + b), -257, 0, 9 * 256 + 1], POINTS.map((p) => p[3]));
/** Every clip but a walk is over after two seconds. */
const run = (crew: Crew, seconds: number, each?: () => void) => {
  const since = crew.sailors.map(() => ({ starts: -1, t: 0 }));
  for (let t = 0; t < seconds; t += 0.05) {
    crew.sailors.forEach((s, i) => {
      if (since[i].starts !== s.starts) since[i] = { starts: s.starts, t: 0 };
      since[i].t += 0.05;
      s.step(0.05, since[i].t > 2);
    });
    each?.();
  }
};

describe("the hands on deck", () => {
  it("reads the walk map and leaves out the empty and broken paths", () => {
    expect(map().paths).toEqual(PATHS);
    expect(map().points[4]).toEqual({ x: 2, y: 1, z: 0, type: GUN });
  });

  it("counts them by the crew, and calls more up for a fight but never sends them below", () => {
    const crew = new Crew(map(), 400, dice());
    expect(crew.hands).toBe(30); // ceil(5 ln 400)
    crew.setMode(SHIP_SAIL);
    expect(crew.sailors.length).toBe(9);
    crew.setMode(SHIP_WAR);
    expect(crew.sailors.length).toBe(15);
    for (const s of crew.sailors.slice(9)) expect([s.x, s.y, s.z]).toEqual([0, 1, 0]); // up through the hatch
    crew.setMode(SHIP_STORM);
    expect(crew.sailors.length).toBe(15);
    expect(new Crew(map(), 1).hands).toBe(0);
  });

  it("keeps them on the paths", () => {
    const crew = new Crew(map(), 400, dice());
    crew.setMode(SHIP_SAIL);
    let worst = 0;
    run(crew, 300, () => {
      for (const s of crew.sailors) {
        const off = Math.min(...PATHS.map(([a, b]) => {
          const [ax, ay, az] = POINTS[a];
          const d = [POINTS[b][0] - ax, POINTS[b][1] - ay, POINTS[b][2] - az];
          const k = Math.max(0, Math.min(1, ((s.x - ax) * d[0] + (s.y - ay) * d[1] + (s.z - az) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
          return Math.hypot(s.x - ax - d[0] * k, s.y - ay - d[1] * k, s.z - az - d[2] * k);
        }));
        worst = Math.max(worst, off);
      }
    });
    expect(worst).toBeLessThan(0.3);
  });

  it("sends them up the shrouds and brings them down again", () => {
    const crew = new Crew(map(), 400, dice());
    crew.setMode(SHIP_SAIL);
    const clips = new Set<string>();
    let aloft = 0;
    let landed = 0;
    const up = crew.sailors.map(() => false);
    run(crew, 600, () => crew.sailors.forEach((s, i) => {
      clips.add(s.clip);
      if (s.y > 7.5) { aloft++; up[i] = true; }
      if (up[i] && s.y < 1.1) { landed++; up[i] = false; }
    }));
    expect(aloft).toBeGreaterThan(0);
    expect(landed).toBeGreaterThan(0);
    for (const clip of ["walk", "run", "crawl", "crawl_down", "action1", "turn_left", "turn_right"]) expect(clips).toContain(clip);
  });

  it("puts one hand to a gun in a fight, facing out over it", () => {
    const crew = new Crew(map(), 400, dice());
    crew.setMode(SHIP_WAR);
    let served = 0;
    run(crew, 120, () => {
      const loading = crew.sailors.filter((s) => s.clip === "reload");
      expect(loading.length).toBeLessThan(2);
      for (const s of loading) {
        served++;
        expect(s.x).toBeCloseTo(2, 0);
        expect(s.yaw).toBeCloseTo(Math.PI / 2);
      }
    });
    expect(served).toBeGreaterThan(0);
  });
});

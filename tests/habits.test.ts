import { describe, expect, it } from "vitest";
import { Fright, Habit, type Body, type Near, type Spot } from "../src/engine/habits";
import { Animator } from "../src/engine/skeleton";

/** Someone in a tavern of three tables, whose every roll is given. */
function person(type: string, rolls: (max: number) => number = () => 0) {
  const spots: Record<string, Record<string, Spot>> = {
    barmen: { stay: { x: 0, y: 0, z: 0, yaw: 1 }, bar1: { x: 2, y: 0, z: 0, yaw: 2 }, bar2: { x: 4, y: 0, z: 0, yaw: 3 } },
    waitress: { barmen: { x: 1, y: 0, z: 3, yaw: 1 }, stay1: { x: 5, y: 0, z: 5, yaw: 2 }, stay2: { x: 6, y: 0, z: 5, yaw: 2 } },
    tables: { table1: { x: 8, y: 0, z: 8, yaw: 0.5 }, table2: { x: 9, y: 0, z: 3, yaw: 1.5 } },
    goto: { goto1: { x: 10, y: 0, z: 0, yaw: 0 } },
  };
  const me = {
    at: { x: 0, y: 0, z: 0 }, to: null as Spot | null, clip: "", loop: false, said: [] as string[], log: [] as string[],
    near: [] as Near[], met: 0, attrs: {} as Record<string, number>, enemy: false, busy: false, sneak: 0, strolls: 0,
  };
  const body: Body = {
    roll: (max) => rolls(max),
    woman: false,
    pos: () => me.at,
    near: (radius) => me.near.filter((n) => n.distance <= radius),
    spot: (group, locator) => spots[group]?.[locator],
    spots: (group) => Object.keys(spots[group] ?? {}),
    walk: (to) => ((me.to = to as Spot), me.log.push(`walk ${to.x},${to.z}`), true),
    walking: () => !!me.to,
    halt: () => void (me.to = null),
    teleport: (to) => void (me.at = { ...to }),
    play: (clip, loop) => void ((me.clip = clip ?? ""), (me.loop = loop), clip && me.log.push(clip)),
    played: () => true,
    say: (sound) => void me.said.push(sound),
    threatened: () => me.enemy,
    sneak: () => me.sneak,
    addressPlayer: () => !me.busy && !!++me.met,
    stroll: () => void me.strolls++,
    get: (name) => me.attrs[name] ?? 0,
    set: (name, value) => void (me.attrs[name] = value),
  };
  const habit = new Habit(type, body, 0.25);
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.1) {
      if (me.to) {
        me.at = { x: me.to.x, y: 0, z: me.to.z };
        me.to = null;
      }
      habit.update(0.1);
    }
  };
  return Object.assign(me, { habit, run });
}

const customer = (x: number, distance: number, more: Partial<Near> = {}): Near =>
  ({ type: "player", pos: { x, y: 0, z: 0 }, distance, me: true, fighting: false, habit: null, ...more });

describe("what people do by their LAi type", () => {
  it("has a merchant turn to a customer and ask, no sooner than every six seconds, and turn back", () => {
    const m = person("merchant");
    m.near = [customer(3, 3)];
    m.run(5);
    expect(m.said).toEqual([]);
    m.run(3);
    expect(m.said).toEqual(["merchant"]);
    expect(m.log).toEqual(["dialog_stay3"]);
    expect(m.habit.facing).toBeCloseTo(Math.PI / 2);
    m.run(20);
    expect(m.said.length).toBeGreaterThanOrEqual(3);
    m.near = [customer(5, 5)]; // beyond 4.5 m
    m.run(1);
    expect(m.habit.facing).toBe(0.25);
  });

  it("asks a customer for a minute and then lets them be", () => {
    const m = person("merchant");
    m.near = [customer(3, 3)];
    m.run(70);
    const asked = m.said.length;
    m.run(60);
    expect(m.said.length).toBe(asked);
    expect(m.habit.facing).toBe(0.25);
  });

  it("walks a barman along the bar only while nobody is near", () => {
    const b = person("barman", (max) => max); // the highest roll: off he goes, to bar2
    b.run(1);
    expect(b.log[0]).toBe("walk 4,0");
    expect(b.log[1]).toBe("Barman_idle");
    b.run(8);
    expect(b.log[2]).toBe("walk 0,0");
    const busy = person("barman", (max) => max);
    busy.near = [customer(2, 2)];
    busy.run(30);
    expect(busy.log).toEqual([]);
  });

  it("sends a waitress to the bar and to a table, which she tidies", () => {
    // 50 of 100: to the bar, then to a table, and tidy it.
    const w = person("waitress", (max) => (max === 100 ? 50 : 0));
    w.run(1);
    expect(w.log[0]).toBe("walk 1,3");
    expect(w.said).toEqual(["waitress_brm"]);
    w.run(4);
    expect(w.log.slice(1, 3)).toEqual(["walk 8,8", "taverngirl"]);
  });

  it("leaves a waitress at the bar when she would stand aside, as no table is called stay1, until she is spoken to", () => {
    const w = person("waitress");
    w.run(60);
    expect(w.log).toEqual(["walk 1,3"]);
    expect(w.habit.state).toBe("goto stay");
    w.habit.startTalk();
    w.habit.endTalk();
    w.run(1);
    expect(w.at).toMatchObject({ x: 5, z: 5 });
  });

  it("lets a patrol stop the player once", () => {
    const p = person("patrol", (max) => max);
    p.near = [customer(2, 2)];
    p.busy = true;
    p.run(1);
    expect(p.met).toBe(0);
    p.busy = false;
    p.run(30);
    expect(p.met).toBe(1);
    const sneaky = person("patrol", (max) => max);
    sneaky.sneak = 10;
    sneaky.near = [customer(2, 2)];
    sneaky.run(60);
    expect(sneaky.met).toBe(0);
  });

  it("stands a guardian at the post, and brings one back who was pushed off it", () => {
    const g = person("guardian");
    g.run(1);
    expect(g.habit.facing).toBe(0.25);
    g.at = { x: 3, y: 0, z: 0 };
    g.run(2);
    expect(g.at).toMatchObject({ x: 0, z: 0 });
  });

  it("has two citizens stop for a chat and part again", () => {
    const a = person("citizen");
    const b = person("citizen");
    a.near = [customer(1, 1, { type: "citizen", me: false, habit: b.habit })];
    b.run(1);
    a.run(0.7);
    expect([a.habit.tmpl, b.habit.tmpl]).toEqual(["dialog", "dialog"]);
    a.run(2);
    expect(a.said).toContain("male-citizen");
    a.run(3);
    expect([a.habit.tmpl, b.habit.tmpl]).toEqual(["walk", "walk"]);
    expect([a.strolls, b.strolls]).toEqual([1, 1]);
  });

  it("ends a chat when the player speaks to one of them, and starts none beside an enemy", () => {
    const a = person("citizen");
    const b = person("citizen");
    a.near = [customer(1, 1, { type: "citizen", me: false, habit: b.habit })];
    b.enemy = true;
    a.run(2);
    expect(a.habit.tmpl).toBe("walk");
    b.enemy = false;
    b.run(1);
    a.run(12);
    b.habit.startTalk();
    expect([a.habit.tmpl, b.habit.tmpl]).toEqual(["walk", "dialog"]);
    b.habit.endTalk();
    expect(b.habit.tmpl).toBe("walk");
  });
});

describe("standing still", () => {
  it("plays one clip after another, by their probability", () => {
    const clip = (name: string, probability?: string) =>
      [name, { name, start: 0, end: 15, rate: 1, type: "normal", events: [], data: probability ? { probability } : {} }];
    const an = { bones: 0, frames: 16, fps: 15, parents: [], rotations: new Float32Array(), bonePositions: new Float32Array(), rootPositions: new Float32Array(48) };
    const animator = new Animator(an as never, { actions: new Map([clip("idle_1", "0.1"), clip("idle_2", "0.5"), clip("idle_3", "0.4")] as never) } as never);
    const clips = ["idle_1", "idle_2", "idle_3", "idle_4"];
    animator.rest(clips, () => 0.05);
    expect(animator.actionName).toBe("idle_1");
    animator.pass(0.5);
    animator.rest(clips, () => 0.5);
    expect(animator.actionName).toBe("idle_1");
    animator.pass(0.7);
    animator.rest(clips, () => 0.5);
    expect(animator.actionName).toBe("idle_2");
    animator.pass(1.2);
    animator.rest(clips, () => 0.95);
    expect(animator.actionName).toBe("idle_3");
  });
});

describe("a citizen without a blade, afraid", () => {
  const scared = (rolls: number[], woman = false) => {
    const me = { distance: 4, moving: false, went: [] as string[] };
    const fright = new Fright({
      roll: () => rolls.shift() ?? 0,
      woman,
      distance: () => me.distance,
      run: (fast) => (me.went.push(fast ? "run" : "walk"), (me.moving = true)),
      moving: () => me.moving,
      halt: () => void (me.moving = false),
    });
    return Object.assign(me, { fright });
  };

  it("walks off, runs from one within five metres, and is done where they get to", () => {
    const c = scared([0]);
    c.fright.update(0.05, false);
    c.fright.update(0.5, false);
    expect(c.went).toEqual(["walk", "run"]);
    c.distance = 7;
    c.fright.update(0.5, false);
    expect(c.went).toEqual(["walk", "run", "walk"]);
    c.moving = false;
    c.fright.update(0.05, false);
    expect(c.fright.over).toBe(true);
  });

  it("flees straight away when one is upon them, and cowers with a wall behind", () => {
    const c = scared([10, 1, 3]); // panic at 4 m, no nerve, and cowers for 1 + 3 seconds
    c.distance = 2;
    c.fright.update(0.05, false);
    c.fright.update(0.5, false);
    c.fright.update(0.5, false);
    expect(c.fright.state).toBe("escape");
    c.fright.update(0.05, true);
    expect(c.fright.state).toBe("afraid");
    for (let i = 0; i < 7; i++) c.fright.update(0.5, false);
    expect(c.fright.state).toBe("afraid");
    c.fright.update(0.5, false);
    expect(c.fright.state).toBe("runto");
  });

  it("is over it when the enemy is fifteen metres off", () => {
    const c = scared([0]);
    c.fright.update(0.05, false);
    c.distance = 16;
    c.fright.update(0.5, false);
    expect(c.fright.over).toBe(true);
  });
});

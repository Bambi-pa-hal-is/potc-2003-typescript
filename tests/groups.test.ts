import { describe, expect, it } from "vitest";
import { CharacterGroups, type GroupsWorld } from "../src/engine/groups";

interface Body {
  name: string;
  group: string;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  dead?: boolean;
  blade?: boolean;
  fights?: Body | null;
}

const WALL = 50; // nobody sees across x = 50

function place(...people: Body[]) {
  const groups = new CharacterGroups<Body>(() => 0);
  const world: GroupsWorld<Body> = {
    all: () => people,
    groupOf: (b) => b.group,
    dead: (b) => !!b.dead,
    armed: (b) => b.blade !== false,
    pos: (b) => ({ x: b.x, y: b.y ?? 0, z: b.z }),
    yaw: (b) => b.yaw ?? 0,
    height: 1.8,
    sees: (a, b) => a.x < WALL === b.x < WALL,
    fighting: (b) => b.fights ?? null,
  };
  groups.world = world;
  // LAi_group_Init's part that matters here
  groups.group("").say = 15;
  Object.assign(groups.group("guards"), { look: 15, hear: 8, say: 15 });
  groups.setRelation("guards", "", "friend");
  groups.setAlarmReaction("guards", "", "friend", "friend");
  groups.setAlarmReaction("player", "guards", "enemy", "friend");
  groups.setAlarmReaction("player", "", "enemy", "neitral");
  return groups;
}

const run = (groups: CharacterGroups<Body>, seconds: number, step = 0.1) => {
  for (let t = 0; t < seconds; t += step) groups.update(step);
};
const player = (x = 0, z = 0): Body => ({ name: "player", group: "player", x, z });
const guard = (x: number, z: number, group = "guards"): Body => ({ name: "guard", group, x, z });

describe("CharactersGroups", () => {
  it("raises the alarm of the struck one's group and of its friends, and of nobody else", () => {
    const me = player();
    const [citizen, soldier, stranger] = [guard(1, 1, ""), guard(5, 5), guard(6, 6, "FRANCE_SOLDIERS")];
    const groups = place(me, citizen, soldier, stranger);
    groups.group("FRANCE_SOLDIERS");
    groups.attack(me, citizen);
    expect(groups.isEnemy(me, citizen)).toBe(true);
    expect(groups.isEnemy(me, soldier)).toBe(true);
    expect(groups.isEnemy(me, stranger)).toBe(false);
    groups.update(0.01);
    expect(groups.alarmActive).toBe(true);
    expect(groups.playerAlarm).toBeCloseTo(1, 2);
  });

  it("fades 35 seconds after the last contact, and each pair falls back to its own calm", () => {
    const me = player();
    const soldier = guard(200, 200);
    const groups = place(me, soldier);
    groups.attack(me, soldier);
    run(groups, 34.5);
    expect(groups.relationOf("guards", "player")).toBe("enemy");
    run(groups, 1);
    expect(groups.relationOf("guards", "player")).toBe("friend");
    expect(groups.relationOf("", "player")).toBe("neitral");
    expect(groups.alarmActive).toBe(false);
    expect(groups.target(soldier)).toBe(null);
  });

  it("keeps the alarm up while a guard has the player in sight", () => {
    const me = player(0, 10);
    const soldier = guard(0, 0);
    const groups = place(me, soldier);
    groups.attack(me, soldier);
    run(groups, 60);
    expect(groups.alarmActive).toBe(true);
    expect(groups.target(soldier)).toBe(me);
  });

  it("sees 50 degrees to each side, hears all round, and neither through a storey", () => {
    const me = player(0, -10);
    const soldier = guard(0, 0);
    const groups = place(me, soldier);
    groups.setRelation("guards", "player", "enemy");
    groups.watch(soldier);
    expect(groups.target(soldier)).toBe(null); // behind, and out of hearing
    me.z = 7;
    me.x = 9; // 52 degrees off, 11.4 m
    groups.watch(soldier);
    expect(groups.target(soldier)).toBe(null);
    me.x = 8; // 48.8
    groups.watch(soldier);
    expect(groups.target(soldier)).toBe(me);
    groups.clearTargets();
    [me.x, me.z] = [0, -5];
    groups.watch(soldier);
    expect(groups.target(soldier)).toBe(me);
    groups.clearTargets();
    [me.z, me.y] = [-2, 6];
    groups.watch(soldier);
    expect(groups.target(soldier)).toBe(null);
  });

  it("tells friends within call who can see each other", () => {
    const me = player(0, 10);
    const [first, near, far] = [guard(0, 0), { ...guard(0, -14), yaw: Math.PI }, { ...guard(0, -16), yaw: Math.PI }];
    const groups = place(me, first, near, far);
    groups.setRelation("guards", "player", "enemy");
    groups.watch(first);
    expect(groups.target(near)).toBe(me);
    expect(groups.target(far)).toBe(null);
  });

  it("goes for the nearest, unless others have them in hand, and never for the unarmed", () => {
    const me = player(0, 4);
    const mate: Body = { name: "officer", group: "player", x: 0, z: 5 };
    const [one, two] = [guard(0, 0), guard(1, 0)];
    const groups = place(me, mate, one, two);
    groups.setRelation("guards", "player", "enemy");
    groups.watch(one);
    groups.watch(two);
    expect(groups.target(one)).toBe(me);
    one.fights = me;
    expect(groups.target(two)).toBe(mate);
    mate.blade = false;
    expect(groups.target(two)).toBe(me);
  });

  it("forgets an enemy out of sight after 3 to 10 seconds, and the dead at once", () => {
    const me = player(0, 10);
    const soldier = guard(0, 0);
    const groups = place(me, soldier);
    groups.setRelation("guards", "player", "enemy");
    groups.watch(soldier);
    me.x = 100;
    run(groups, 2.5);
    expect(groups.target(soldier)).toBe(me);
    run(groups, 1);
    expect(groups.target(soldier)).toBe(null);
    me.x = 0;
    groups.watch(soldier);
    me.dead = true;
    expect(groups.target(soldier)).toBe(null);
  });

  it("never lets a declared war fade, and puts a common alarm out after a time at sea", () => {
    const [me, soldier] = [player(), guard(200, 0)];
    const groups = place(me, soldier);
    groups.setRelation("FRANCE_SOLDIERS", "player", "enemy");
    groups.attack(me, soldier);
    expect(groups.relationOf("guards", "player")).toBe("enemy");
    groups.restore();
    expect(groups.relationOf("guards", "player")).toBe("friend");
    run(groups, 100);
    expect(groups.relationOf("FRANCE_SOLDIERS", "player")).toBe("enemy");
  });

  it("comes back from a save as it was", () => {
    const groups = place(player());
    groups.setRelation("A", "player", "enemy");
    groups.group("A").hear = 40;
    const other = place(player());
    other.load(JSON.parse(JSON.stringify(groups.save())));
    expect(other.relationOf("a", "PLAYER")).toBe("enemy");
    expect(other.group("a").hear).toBe(40);
  });
});

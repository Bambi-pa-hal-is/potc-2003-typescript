/**
 * CharactersGroups of Location.dll: who is whose friend or enemy, the alarm between each two groups, and the enemies
 * each character knows of. The scripts (LAi_groups.c) fill it by messages; the game asks it whom to fight.
 *
 * Read from the DLL: update 0x1000f8c0, one character's watch 0x1000fbf0 and 0x1000fd40, targets 0x100101c0,
 * 0x10010540 and 0x10010c80, Attack 0x100111d0, AddTarget 0x10011460, RegistryGroup 0x10011850, SetAlarm 0x10011ba0,
 * SetRelation 0x10011ef0, SetAlarmReaction 0x10011ff0, RestoreStates 0x100133b0, the search 0x1002caf0.
 */

import { Obj, toNumber, toText, type Vm } from "../script/vm";

export type Relation = "friend" | "neitral" | "enemy"; // the scripts' own spelling
type Vec3 = { x: number; y: number; z: number };

const ALARM_DOWN = 0.02; // per second
const ALARM_MIN = 0.3;
const ALARM_MAX = 0.7;
const ENEMY_MAX = 10; // of a declared enemy: alight from the start, and never put out
const MAX_TARGETS = 32;
const MAX_MEMBERS = 0xc0;
const WAVE_SECONDS = 0.5;
const PLAYER = "player";
/** 100 degrees, half to each side, and nobody nearer than this ahead. */
const LOOK_HALF = 50 * (Math.PI / 180);
const LOOK_NEAR = 0.05;
const relation = (text: string, other: Relation): Relation => {
  const t = text.toLowerCase();
  return t === "friend" || t === "neitral" || t === "enemy" ? t : other;
};

interface Group {
  name: string;
  look: number;
  hear: number;
  say: number;
  priority: number;
}

export interface Pair {
  alarm: number;
  down: number;
  min: number;
  max: number;
  active: boolean;
  current: Relation;
  /** What they are to each other while the alarm is on, and after. */
  alarmed: Relation;
  calm: Relation;
}

/** Seconds since last seen, and how many until they are given up. Below zero: never. */
interface Target {
  age: number;
  limit: number;
}

/** What the groups need to know of the characters in the place. */
export interface GroupsWorld<T> {
  /** Everyone logged in, the main character among them. */
  all(): Iterable<T>;
  /** chr_ai.group. */
  groupOf(who: T): string;
  dead(who: T): boolean;
  /** IsSetBalde: wears a blade, or fights without one (a monkey). Nobody goes for those who do not. */
  armed(who: T): boolean;
  pos(who: T): Vec3;
  yaw(who: T): number;
  height: number;
  /** CharacterVisibleCheck: nothing solid between them. */
  sees(who: T, other: T): boolean;
  /** Whom this one fights now, for sharing enemies out. */
  fighting(who: T): T | null;
}

export interface SavedGroups {
  groups: Group[];
  pairs: [string, string, Pair][];
}

export class CharacterGroups<T extends object> {
  private readonly groups = new Map<string, Group>();
  private readonly pairs = new Map<string, Pair>();
  private targets = new Map<T, Map<T, Target>>();
  private wave: T[] = [];
  private sinceWave = 0;
  world: GroupsWorld<T> | null = null;
  /** CharacterGroup_UpdateAlarm: the highest alarm of any group here against the player, and whether it is on. */
  playerAlarm = 0;
  alarmActive = false;

  constructor(private readonly random: () => number = Math.random) {}

  /** LAi_NewGame: DeleteAttribute(&LAi_grp_relations, ""). */
  reset(): void {
    this.groups.clear();
    this.pairs.clear();
    this.clearTargets();
    this.playerAlarm = 0;
    this.alarmActive = false;
  }

  group(name: string): Group {
    const key = name.toLowerCase();
    let group = this.groups.get(key);
    if (!group) {
      group = { name: key, look: 15, hear: 2.5, say: 5, priority: 10 };
      this.groups.set(key, group);
    }
    return group;
  }

  /** Two groups' record. A group with itself is always at peace. */
  pair(a: string, b: string): Pair {
    const [x, y] = [this.group(a).name, this.group(b).name].sort();
    if (x === y) return { alarm: 0, down: 0, min: 0, max: ENEMY_MAX, active: false, current: "friend", alarmed: "friend", calm: "friend" };
    const key = `${x}|${y}`;
    let pair = this.pairs.get(key);
    if (!pair) {
      pair = { alarm: 0, down: ALARM_DOWN, min: ALARM_MIN, max: ALARM_MAX, active: false, current: "neitral", alarmed: "enemy", calm: "neitral" };
      this.pairs.set(key, pair);
    }
    return pair;
  }

  /** Whether two groups have a record: without one they are strangers, and asking must not make one. */
  relationOf(a: string, b: string): Relation {
    const [x, y] = [a.toLowerCase(), b.toLowerCase()].sort();
    return x === y ? "friend" : (this.pairs.get(`${x}|${y}`)?.current ?? "neitral");
  }

  setRelation(a: string, b: string, to: string): void {
    if (a.toLowerCase() === b.toLowerCase()) return;
    const pair = this.pair(a, b);
    const t = to.toLowerCase();
    if (t === "friend") Object.assign(pair, { alarm: 0, down: ALARM_DOWN, min: ALARM_MIN, max: ALARM_MAX, active: false, current: "friend" });
    // The original leaves an alarm that is on alight here; the next update puts it out.
    else if (t === "neitral") Object.assign(pair, { alarm: 0, down: ALARM_DOWN, min: ALARM_MIN, max: ALARM_MAX, current: "neitral" });
    else if (t === "enemy") Object.assign(pair, { alarm: 1, down: 0, min: 0, max: ENEMY_MAX, active: true, current: "enemy" });
    pair.alarmed = "enemy";
    pair.calm = relation(t, "neitral");
    if (pair.active) pair.current = "enemy";
  }

  setAlarmReaction(a: string, b: string, alarmed: string, calm: string): void {
    if (a.toLowerCase() === b.toLowerCase()) return;
    const pair = this.pair(a, b);
    pair.alarmed = relation(alarmed, "enemy");
    pair.calm = relation(calm, "neitral");
    if (pair.active) pair.current = pair.alarmed;
  }

  setAlarm(a: string, b: string, level: number): void {
    if (a.toLowerCase() === b.toLowerCase()) return;
    const pair = this.pair(a, b);
    pair.alarm = Math.min(1, Math.max(0, level));
    this.light(pair);
    this.validateAll();
  }

  setAlarmDown(a: string, b: string, down: number): void {
    if (a.toLowerCase() === b.toLowerCase()) return;
    this.pair(a, b).down = down < 0 ? ALARM_DOWN : down;
  }

  /** At or below the lower mark the alarm goes out, at or above the upper it comes on, and between them it stays as it is. */
  private light(pair: Pair): void {
    if (pair.alarm <= pair.min) pair.active = false;
    if (pair.alarm >= pair.max) pair.active = true;
  }

  private raise(pair: Pair): void {
    pair.alarm = 1;
    if (pair.max <= 1) pair.active = true;
    if (pair.active) pair.current = pair.alarmed;
  }

  /** LAi_group_Attack: a blow or a shot raises the alarm of the struck one's group, and of every group friendly to it. */
  attack(attacker: T, hit: T): boolean {
    const { world } = this;
    if (!world) return false;
    const [from, to] = [world.groupOf(attacker).toLowerCase(), world.groupOf(hit).toLowerCase()];
    if (from === to) return false;
    this.group(from);
    this.group(to);
    this.raise(this.pair(from, to));
    for (const name of [...this.groups.keys()]) {
      if (name === from || name === to) continue;
      if (this.relationOf(to, name) === "friend") this.raise(this.pair(from, name));
    }
    this.addTarget(hit, attacker, 10 + Math.floor(this.random() * 11));
    return true;
  }

  isEnemy(who: T, other: T): boolean {
    const { world } = this;
    return !!world && who !== other && this.relationOf(world.groupOf(who), world.groupOf(other)) === "enemy";
  }

  /** AddTarget: the struck one knows the attacker, and calls to friends in sight. */
  addTarget(who: T, enemy: T, seconds: number): void {
    const { world } = this;
    if (!world || !this.isEnemy(who, enemy)) return;
    this.addEnemy(who, enemy, seconds);
    const group = world.groupOf(who);
    for (const friend of this.around(who, this.group(group).say)) {
      if (this.relationOf(group, world.groupOf(friend)) === "friend" && world.sees(who, friend)) this.addEnemy(friend, enemy, -1);
    }
  }

  private addEnemy(who: T, enemy: T, seconds: number): void {
    const { world } = this;
    if (!world || who === enemy) return;
    const [a, b] = [world.groupOf(who), world.groupOf(enemy)];
    if (a.toLowerCase() === b.toLowerCase()) return;
    const pair = this.pair(a, b);
    this.raise(pair);
    if (pair.alarmed !== "enemy") return;
    let known = this.targets.get(who);
    if (!known) this.targets.set(who, (known = new Map()));
    const old = known.get(enemy);
    if (old) old.age = 0;
    else if (known.size < MAX_TARGETS) known.set(enemy, { age: 0, limit: seconds >= 0 ? seconds : 3 + Math.floor(this.random() * 8) });
  }

  /** Drops the enemies who are gone, dead, forgotten or no longer enemies. */
  private validate(who: T, here?: Set<T>): void {
    const { world } = this;
    const known = this.targets.get(who);
    if (!world || !known) return;
    here ??= new Set(world.all());
    for (const [enemy, { age, limit }] of known) {
      if (!here.has(enemy) || (limit >= 0 && age >= limit) || world.dead(enemy) || !this.isEnemy(who, enemy)) known.delete(enemy);
    }
    if (!known.size) this.targets.delete(who);
  }

  private validateAll(): void {
    if (!this.world) return;
    const here = new Set(this.world.all());
    for (const who of [...this.targets.keys()]) this.validate(who, here);
  }

  /** VldTrg: whether this enemy is still one they know of. */
  isTarget(who: T, enemy: T): boolean {
    this.validate(who);
    return !!this.targets.get(who)?.has(enemy);
  }

  /** GetTrg: the nearest armed enemy known, each counting as farther off the more there are fighting them already. */
  target(who: T): T | null {
    const { world } = this;
    if (!world) return null;
    this.validate(who);
    const known = this.targets.get(who);
    if (!known) return null;
    const at = world.pos(who);
    let best: T | null = null;
    let least = Infinity;
    for (const enemy of known.keys()) {
      if (!world.armed(enemy)) continue;
      let busy = 0;
      for (const other of world.all()) if (other !== who && !world.dead(other) && world.fighting(other) === enemy) busy++;
      const p = world.pos(enemy);
      const score = ((p.x - at.x) ** 2 + (p.y - at.y) ** 2 + (p.z - at.z) ** 2) * (busy * busy + 1) * 0.5;
      if (score < least) [best, least] = [enemy, score];
    }
    return best;
  }

  /** FindCharacters: the living within the radius on the plan, and not wholly above or below a slope of 45 degrees. */
  private around(who: T, radius: number, looking = false): T[] {
    const { world } = this;
    if (!world) return [];
    const at = world.pos(who);
    const yaw = world.yaw(who);
    const eye = at.y + world.height / 2;
    const found: T[] = [];
    for (const other of world.all()) {
      if (other === who || world.dead(other)) continue;
      const p = world.pos(other);
      const [dx, dz] = [p.x - at.x, p.z - at.z];
      const flat = dx * dx + dz * dz;
      if (flat > radius * radius) continue;
      const below = Math.max(0, eye - (p.y + world.height));
      const above = Math.max(0, p.y - eye);
      if (below * below > flat || above * above > flat) continue;
      if (looking) {
        const ahead = Math.sin(yaw) * dx + Math.cos(yaw) * dz;
        if (ahead < LOOK_NEAR || ahead < Math.cos(LOOK_HALF) * Math.sqrt(flat)) continue;
      }
      found.push(other);
    }
    return found;
  }

  /** LAi_CanNearEnemy: the nearest living enemy within so many metres, through anything unless they must be seen. */
  nearEnemy(who: T, radius: number, seen = false): T | null {
    const { world } = this;
    if (!world) return null;
    const at = world.pos(who);
    const near = (one: T) => (world.pos(one).x - at.x) ** 2 + (world.pos(one).z - at.z) ** 2;
    const found = this.around(who, radius).filter((other) => this.isEnemy(who, other)).sort((a, b) => near(a) - near(b));
    return found.find((other) => !seen || world.sees(who, other)) ?? null;
  }

  /** UpdChrTrg, and one character's part of a wave: enemies in sight, then those near enough to hear through anything. */
  watch(who: T): void {
    const { world } = this;
    if (!world || world.dead(who)) return;
    this.validate(who);
    const group = this.group(world.groupOf(who));
    this.notice(who, group, this.around(who, group.look, true), true);
    this.notice(who, group, this.around(who, group.hear), false);
  }

  private notice(who: T, group: Group, near: T[], looking: boolean): void {
    const { world } = this;
    if (!world) return;
    const found = near
      .filter((other) => this.relationOf(group.name, world.groupOf(other)) === "enemy" && (!looking || world.sees(who, other)))
      .slice(0, MAX_TARGETS);
    if (!found.length) return;
    for (const enemy of found) this.addEnemy(who, enemy, -1);
    for (const friend of this.around(who, group.say)) {
      const theirs = world.groupOf(friend).toLowerCase();
      if (this.relationOf(group.name, theirs) !== "friend" || !world.sees(who, friend)) continue;
      for (const enemy of found) {
        const against = world.groupOf(enemy);
        // A friend of both sides stays out of it, unless the one who calls matters more.
        if (theirs !== group.name && this.relationOf(theirs, against) === "friend" && this.group(against).priority >= group.priority) continue;
        this.addEnemy(friend, enemy, -1);
      }
    }
  }

  update(dt: number): void {
    let calmed = false;
    for (const pair of this.pairs.values()) {
      pair.alarm = Math.max(0, pair.alarm - pair.down * dt);
      const was = pair.active;
      this.light(pair);
      if (was === pair.active) continue;
      pair.current = pair.active ? pair.alarmed : pair.calm;
      if (!pair.active) calmed = true;
    }
    for (const known of this.targets.values()) for (const target of known.values()) target.age += dt;
    const { world } = this;
    this.playerAlarm = 0;
    this.alarmActive = false;
    if (!world) return;
    const blades = new Map<string, boolean>();
    for (const who of world.all()) {
      const name = world.groupOf(who).toLowerCase();
      blades.set(name, blades.get(name) || world.armed(who));
    }
    for (const [name, anyone] of blades) {
      if (name === PLAYER || this.relationOf(name, PLAYER) !== "enemy") continue;
      const pair = this.pair(name, PLAYER);
      this.playerAlarm = Math.max(this.playerAlarm, pair.alarm);
      if (anyone && pair.active) this.alarmActive = true;
    }
    if (calmed) this.validateAll();
    // One character a frame, and a new round of them half a second after the last began.
    this.sinceWave += dt;
    const next = this.wave.shift();
    if (next) this.watch(next);
    else if (this.sinceWave >= WAVE_SECONDS) {
      this.sinceWave = 0;
      this.wave = [...world.all()];
    }
  }

  resetWave(): void {
    this.sinceWave = WAVE_SECONDS;
    this.wave = [];
  }

  /** Someone is gone from here: nobody goes after them any more. */
  dropTarget(who: T): void {
    this.targets.delete(who);
    for (const known of this.targets.values()) known.delete(who);
  }

  /** What each two groups are to each other, without how high the alarm between them stands: that belongs to the place. */
  relations(): [string, string][] {
    return [...this.pairs].map(([key, p]) => [key, [p.min, p.max, p.down, p.alarmed, p.calm, p.active && !p.down ? 1 : 0].join(",")]);
  }

  setRelations(key: string, value: string | null): void {
    if (value === null) return void this.pairs.delete(key);
    const [min, max, down, alarmed, calm, war] = value.split(",");
    const [a, b] = key.split("|");
    const pair = this.pair(a ?? "", b ?? "");
    const was = pair.active && !pair.down;
    Object.assign(pair, { min: Number(min), max: Number(max), down: Number(down), alarmed: relation(alarmed, "enemy"), calm: relation(calm, "neitral") });
    if (war === "1") Object.assign(pair, { alarm: 1, active: true });
    else if (was) Object.assign(pair, { alarm: 0, active: false });
    pair.current = pair.active ? pair.alarmed : pair.calm;
  }

  clearTargets(): void {
    this.targets = new Map();
    this.wave = [];
  }

  /** RestoreStates, after a time at sea: every alarm that fades has faded. */
  restore(): void {
    for (const pair of this.pairs.values()) {
      if (pair.down > 0) pair.alarm = 0;
      const was = pair.active;
      this.light(pair);
      if (was !== pair.active) pair.current = pair.active ? pair.alarmed : pair.calm;
    }
  }

  /** A message of LAi_groups.c that needs nobody in the place. Undefined for one this does not know. */
  message(name: string, text: (i: number) => string, number: (i: number) => number): number | undefined {
    switch (name.toLowerCase()) {
      case "registrygroup":
        this.group(text(0));
        return 1;
      case "setgrouplook":
        this.group(text(0)).look = number(1);
        return 1;
      case "setgrouphear":
        this.group(text(0)).hear = number(1);
        return 1;
      case "setgroupsay":
        this.group(text(0)).say = number(1);
        return 1;
      case "setgrouppriority":
        this.group(text(0)).priority = number(1);
        return 1;
      case "setalarm":
        this.setAlarm(text(0), text(1), number(2));
        return 1;
      case "setalarmdown":
        this.setAlarmDown(text(0), text(1), number(2));
        return 1;
      case "setrelation":
        this.setRelation(text(0), text(1), text(2));
        return 1;
      case "setalarmreaction":
        this.setAlarmReaction(text(0), text(1), text(2), text(3));
        return 1;
      case "resetwavetime":
        this.resetWave();
        return 1;
      case "clearalltargets":
        this.clearTargets();
        return 1;
      case "loaddatarelations":
        if (this.kept) this.load(this.kept);
        this.kept = null;
        return 1;
      case "restorestates":
        this.restore();
        return 1;
      default:
        return undefined;
    }
  }

  /** Nothing remembered: a new game, or another one about to be loaded. */
  forget(): void {
    this.reset();
    this.kept = null;
  }

  private kept: SavedGroups | null = null;

  /** LAi_group_Release and CreateEntity: an empty table for the next place, what was in this one kept for LoadDataRelations. */
  renew(): void {
    this.kept = this.save();
    this.reset();
  }

  /** SaveData: every pair with both groups' radii, as LoadDataRelations takes them back over what LAi_group_Init set. */
  save(): SavedGroups {
    const pairs = [...this.pairs].map(([key, pair]) => [...key.split("|"), { ...pair }] as [string, string, Pair]);
    return { groups: [...this.groups.values()].map((g) => ({ ...g })), pairs };
  }

  load(saved: SavedGroups): void {
    for (const group of saved.groups) this.groups.set(group.name, { ...group });
    for (const [a, b, pair] of saved.pairs) this.pairs.set([a, b].sort().join("|"), { ...pair });
  }
}

/** The scripts' SendMessage(&LAi_grp_relations, ...), answered here whoever else takes messages. */
export function installGroups(vm: Vm, groups: CharacterGroups<object>, find: (sheet: Obj) => object | null): void {
  const before = vm.natives.get("sendmessage");
  vm.native("SendMessage", (m, args) => {
    if (!(args[0] instanceof Obj) || args[0] !== vm.globals.get("lai_grp_relations")) return before ? before(m, args) : 0;
    const name = toText(args[2] ?? "");
    const answer = groups.message(name, (i) => toText(args[3 + i] ?? ""), (i) => toNumber(args[3 + i] ?? 0));
    if (answer !== undefined) return answer;
    const who = (i: number) => (args[i] instanceof Obj ? find(args[i] as Obj) : null);
    const [one, other] = [who(3), who(4)];
    switch (name.toLowerCase()) {
      case "movechr":
        groups.group(toText(args[4] ?? ""));
        return 1;
      case "isenemy":
        return one && other && groups.isEnemy(one, other) ? 1 : 0;
      case "vldtrg":
        return one && other && groups.isTarget(one, other) ? 1 : 0;
      case "updchrtrg":
        if (one) groups.watch(one);
        return 1;
      case "addtarget":
        if (one && other) groups.addTarget(one, other, toNumber(args[5] ?? 0));
        return 1;
      default:
        return 0; // SaveData: the port's save asks for the groups itself
    }
  });
}

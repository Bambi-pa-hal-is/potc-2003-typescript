import * as THREE from "three";
import type { Order } from "../engine/actors";
import { packOrder, unpackOrder, dumpObj, restoreObj, type PackedOrder, type SavedObj } from "../engine/savegame";
import { Character } from "../engine/character";
import { makeFighter } from "../engine/combat";
import type { Game, Person, SeaEnemy } from "../engine/game";
import type { PersonDef } from "../engine/people";
import { SHIRT_COLOURS } from "../engine/shirt";
import type { Vec3 } from "../engine/walkmesh";
import { Obj, toNumber, toText, type Value, type Vm } from "../script/vm";
import { nameTag } from "./nametag";
import type { Boarding } from "../engine/boarding";
import { ChartMates } from "./chart";
import { FleetSync } from "./fleet";
import type { Link } from "./link";
import type { FromServer, PlayerInfo } from "./protocol";
import { storySource } from "./storysource";
import { StorySync } from "./storysync";

/** One body as it goes over the line: x, y, z, yaw, clip, how many clips it has begun, loop, speed, hit points, flags. */
type BodyState = [number, number, number, number, string, number, 0 | 1, number, number, number];
const DEAD = 1, HOSTILE = 2, BLADE_OUT = 4, BLOCKING = 8, GUN_OUT = 16, DOWN = 32;

interface MyState {
  body: BodyState;
  max: number;
  blade: string;
  gun: string;
  /** Seated or hidden by a scene, and where. */
  seat: { group: string; locator: string } | null;
}

/** What a game that stops running a place hands to the one that goes on with it. */
interface Handover {
  place: string;
  people: Record<string, BodyState>;
  orders: [number, PackedOrder][];
}

/** Someone another game wants to show: a sheet of the scripts', or a sailor made for a boarding. */
interface Described {
  sheet: SavedObj | null;
  boarder?: { side: number; locator: string; model: string; blade: string; hp: number };
}

interface Scene {
  place: string;
  group: string;
  locator: string;
}

const SELF_SECONDS = 0.08;
const CAST_SECONDS = 0.12;
const STORY_SECONDS = 0.5;
const HERE_SECONDS = 1;
const DATE_SECONDS = 5;
/** Calendars this far apart, in minutes, are brought together: the later one holds. */
const DATE_SLACK = 30;
const OWNER_WAIT_MS = 1500;
const LEADER_WAIT_MS = 10000;
/** Farther behind than this a body is put where it should be instead of walked there. */
const SNAP_DISTANCE = 4;
const FOLLOW_RATE = 12;
const REVIVE_REACH = 2.2;
/** Conditions that hold for everyone who is not there: only the player whose quest it is may answer them. */
const OWN_CONDITIONS = new Set(["exitfromlocation"]);
/** Quest rewards and their undoing, which everyone gets: the script's functions, whose first argument is the player. */
const REWARDS = ["AddMoneyToCharacter", "AddPartyExp", "AddCharacterExp", "GiveItem2Character", "TakeItemFromCharacter", "TakeNItems", "ChangeCharacterReputation"];

const round = (n: number, by = 1000) => Math.round(n * by) / by;

/** Puts `hook` round a function of the scripts: it is given the arguments and a way to call the original. */
export function around(vm: Vm, name: string, hook: (args: Value[], call: () => Value | void) => Value | void): void {
  const key = name.toLowerCase();
  const kept = `__alone_${key}`;
  const native = vm.natives.get(key);
  const script = vm.functions.get(key);
  if (native) return void vm.native(name, (m, args) => hook(args, () => native(m, args)));
  if (!script) return;
  vm.functions.set(kept, script);
  vm.native(name, (m, args) => hook(args, () => m.call(kept, args)));
}

/** Another player as they are seen here: a person the enemies know, whom only their own game moves. */
export type Avatar = Person & { remote: number; down: boolean; tag: THREE.Sprite };

/**
 * A game played with others. Everyone plays the whole game; this keeps the games the same. One of those in a place runs
 * it, and the others there show what that game says of its people. The story goes to everyone as it changes.
 */
export class Together {
  readonly avatars = new Map<number, Avatar>();
  /** The place as the others know it: a location's id, "sea:..." or "map". */
  place = "";
  /** Someone else runs this place. */
  guest = false;
  readonly chart: ChartMates;
  readonly fleet: FleetSync;
  private readonly sync: StorySync;
  private readonly targets = new Map<Person, BodyState>();
  private readonly loading = new Set<string>();
  private handover: Handover | null = null;
  private clocks = { self: 0, cast: 0, story: 0, here: 0, date: 0 };
  private lastHere = "";
  private storyDepth = 0;
  private readonly finishing = new Set<string>();
  private stopped = false;
  /** A scene the others are in, and how long there is to answer. */
  invitation: { scene: Scene; from: number; left: number } | null = null;
  /** Where a scene of this player's own is taking them. */
  private leading = "";
  /** Lying, and for how much longer. */
  downFor = 0;
  /** How long the friend at one's feet has been helped. */
  private helping = 0;
  /** Where one last came in without a fight going on. */
  private safe: Scene | null = null;

  constructor(readonly game: Game, readonly link: Link) {
    this.chart = new ChartMates(game, link);
    this.fleet = new FleetSync(game, this);
    this.sync = new StorySync(storySource(game.session, game.groups), (patch) => link.say({ t: "story", ...patch }));
    link.onStory = (m) => this.hearStory(m);
    link.onTold = (m) => this.hear(m);
    link.onChange = this.after(link.onChange, () => this.playersChanged());
    this.installHooks();
  }

  private after(first: (() => void) | null, then: () => void): () => void {
    return () => {
      first?.();
      if (!this.stopped) then();
    };
  }

  /** The lobby is opened with the story as it stands in this game. */
  open(): void {
    this.sync.open();
    if (this.placeNow() !== "map") this.link.say({ t: "skies", place: this.placeNow(), skies: this.game.skies });
    this.arrive(this.placeNow());
  }

  /** The story of a lobby already playing. */
  adopt(story: Record<string, string>): void {
    this.sync.adopt(story);
  }

  /** The player goes on to another game than the lobby's. The page takes them out of it. */
  onQuit: () => void = () => {};

  quit(): void {
    this.stop();
    this.onQuit();
  }

  /** Others are in this very place: it goes on whatever screen is open here. */
  get mates(): boolean {
    return !!this.place && this.link.others.some((p) => p.place === this.place);
  }

  /** A hidden page is not drawn, so its game stands still: the others go on without it until it is back. */
  away(hidden: boolean): void {
    if (this.stopped || this.game.loading) return;
    if (hidden) this.leaving();
    else if (!this.place) void this.arriving(this.placeNow());
  }

  stop(): void {
    this.stopped = true;
    for (const id of [...this.avatars.keys()]) this.dropAvatar(id);
    this.fleet.stop();
    if (this.guest) this.takeOver();
    this.guest = false;
    if (this.downFor > 0) this.game.stand(this.link.rules.reviveHealth);
    this.downFor = 0;
    this.onHeard("", "");
    this.game.coop = null;
  }

  /** With nobody else in the lobby everything is as it is alone. */
  get company(): boolean {
    return this.link.others.length > 0;
  }

  get owner(): boolean {
    return !this.guest;
  }

  private placeNow(): string {
    const { game } = this;
    if (game.loading) return this.place;
    if (game.onMapNow) return "map";
    if (game.helm) return FleetSync.key(game.seaIsland, game.seaOrigin);
    if (game.boarding) return `${game.boarding.battle}:${game.location?.id.toLowerCase()}`;
    return game.location?.id.toLowerCase() ?? this.place;
  }

  // ---- Coming and going

  /** On the way out: whoever stays goes on with what was under way here. */
  leaving(): void {
    if (this.place && !this.guest && this.company && this.game.mesh) this.link.tell("place", "handover", this.handOver());
    this.targets.clear();
    this.loading.clear(); // an answer that never came must not keep anyone out of the next place
    this.handover = null;
    this.seated = null;
    this.seatOf.clear();
    this.onHeard("", "");
    for (const id of [...this.avatars.keys()]) this.dropAvatar(id);
    this.sync.flush();
    this.place = "";
    this.sayHere({ place: "" });
  }

  /** In a new place, before its people are: whether someone else runs it. */
  async arriving(place: string): Promise<void> {
    this.arrive(place);
    if (!this.company) return;
    // The server's answer to "I am here" says who runs the place.
    for (let waited = 0; waited < OWNER_WAIT_MS && this.link.me?.place !== place; waited += 20) await new Promise((r) => setTimeout(r, 20));
    this.playersChanged();
  }

  private arrive(place: string): void {
    this.place = place;
    this.sayHere({ place });
    this.guest = this.runElsewhere;
  }

  /** The game's time as the lobby's clock has it, without a jump unless it is far off: the waves and the wind go by it. */
  clock(time: number, dt: number): number {
    const shared = this.stopped ? null : this.link.clock;
    if (shared === null) return time;
    const off = shared - time;
    return Math.abs(off) > 1 ? shared : time + off * Math.min(1, dt * 3);
  }

  /** On the map everyone is on their own: it has nobody for one game to run. */
  private get runElsewhere(): boolean {
    const owner = this.link.owners[this.place];
    return this.company && !!this.place && this.place !== "map" && !!owner && owner !== this.link.id;
  }

  /** The place is up and its people are in it. */
  arrived(): void {
    const { game } = this;
    const { location } = game;
    if (game.helm) this.dyeOwn();
    if (location && game.mesh && !game.boarding && !game.groups.alarmActive) this.safe = { place: location.id, group: game.session.player.get("location.group"), locator: game.session.player.get("location.locator") };
    if (this.leading && this.leading === this.place) void this.lead();
    this.leading = "";
    this.clocks.self = this.clocks.date = 0; // a day may have gone by on the way: the others are told at once
  }

  private dyeOwn(): void {
    if (this.link.me) this.game.shipModel?.setSails(SHIRT_COLOURS[this.link.me.colour]);
  }

  // ---- Boarding together

  /** This player boards her: the others there may follow. */
  boards(target: SeaEnemy, boarding: Boarding): void {
    boarding.by = this.link.id;
    const k = target.fort ? "fort" : this.fleet.keyOf(target);
    boarding.battle = `deck:${this.link.id}.${k}`;
    this.game.prizeKey = k;
    if (!target.fort) this.link.tell("place", "boarded", { k, battle: boarding.battle });
  }

  async joinFriend(friend: PlayerInfo): Promise<void> {
    if (friend.place.startsWith("deck:")) this.joinDeck(friend.id);
    else if (friend.chart) await this.game.joinSea(friend.place, friend.chart);
  }

  joinDeck(leader: number): void {
    this.link.tell(leader, "aboard?");
  }

  /** Whoever began the boarding, or if they are gone, one of those left. */
  leadsDeck(boarding: Boarding): boolean {
    const here = this.link.players.filter((p) => p.place === this.place || p.id === this.link.id).map((p) => p.id);
    return (here.includes(boarding.by) ? boarding.by : Math.min(...here)) === this.link.id;
  }

  /** To the next deck, after the one who leads: whoever is there first musters the fighters, and only the leader's count is right. */
  private async followDown(leader: number, deck: string): Promise<void> {
    const { game } = this;
    const to = `${game.boarding?.battle}:${deck.toLowerCase()}`;
    for (let waited = 0; waited < LEADER_WAIT_MS && this.link.player(leader) && this.link.player(leader)!.place !== to; waited += 50) await new Promise((r) => setTimeout(r, 50));
    if (game.boarding && !this.stopped) await game.boardDeck(deck);
  }

  nextDeck(deck: string, boarding: Boarding): void {
    this.link.tell("place", "deck", { deck, boarding: { ...boarding } });
  }

  deckWon(experience: number): void {
    this.link.tell("place", "deckwon", { experience });
  }

  private sayHere(more: { place?: string } = {}): void {
    const { game, link } = this;
    const now = { place: more.place ?? this.place, chart: game.chartPoint(), busy: this.busy, battle: game.inBattle, down: this.downFor > 0 };
    const text = JSON.stringify(now);
    if (text === this.lastHere) return;
    this.lastHere = text;
    link.say({ t: "here", ...now });
  }

  /** In the middle of something another game could not go on with. */
  private get busy(): boolean {
    const { game } = this;
    if (game.status.dialog || game.talkStarting || game.inScene || this.finishing.size) return true;
    if (this.guest) return false;
    for (const person of game.people) {
      const order = person.sheet && !person.dead ? game.orders.get(person.sheet) : undefined;
      if (order && (order.kind === "goto" || order.kind === "dialog" || order.kind === "follow" || (order.kind === "animation" && order.quest))) return true;
    }
    return false;
  }

  private playersChanged(): void {
    const { link } = this;
    const was = this.guest;
    this.guest = this.runElsewhere;
    if (!this.game.loading) this.fleet.playersChanged();
    if (was && !this.guest) this.takeOver();
    if (!was && this.guest) this.targets.clear();
    const here = new Set(link.others.filter((p) => p.place === this.place && this.place).map((p) => p.id));
    for (const id of [...this.avatars.keys()]) if (!here.has(id)) this.dropAvatar(id);
    for (const p of link.others) {
      const avatar = this.avatars.get(p.id);
      if (avatar) avatar.down = p.down;
    }
    if (this.invitation && !link.player(this.invitation.from)) this.invitation = null;
  }

  /** To run this place from here on. Not while whoever does is in the middle of something. */
  async take(): Promise<boolean> {
    if (!this.guest) return true;
    const { place } = this;
    const from = this.link.owners[place];
    if (!(await this.link.ask({ t: "take", place }))) return false;
    this.link.tell(from, "hand", place);
    for (let waited = 0; waited < OWNER_WAIT_MS && !this.handover && this.link.player(from)?.place === place; waited += 20) await new Promise((r) => setTimeout(r, 20));
    this.playersChanged();
    return this.place === place;
  }

  private handOver(): Handover {
    const { game } = this;
    const { characters } = game.session;
    const orders: Handover["orders"] = [];
    for (const person of game.people) {
      const order = person.sheet && !person.dead ? game.orders.get(person.sheet) : undefined;
      const index = person.sheet ? characters.indexOf(person.sheet) : -1;
      if (order && index >= 0) orders.push([index, packOrder(order, characters)]);
    }
    return { place: this.place, people: this.castState(), orders };
  }

  /** The people here are this game's to run now: from where they stand, at what they were at. */
  private takeOver(): void {
    const { game, handover } = this;
    const people = handover?.place === this.place ? handover.people : null;
    for (const person of game.people) {
      const state = people?.[this.keyOf(person)] ?? this.targets.get(person);
      if (state) this.settle(person, state);
      person.habit = null;
      person.fright = null;
      person.clip = null;
      person.acting = !!state && !person.dead && !state[6] && /^(attack|hit|block|normal to fight|fight to normal)/i.test(state[4]);
    }
    if (people) {
      for (const [index, packed] of handover!.orders) {
        const who = game.session.characters[index];
        if (who && game.people.some((p) => p.sheet === who)) game.orders.set(who, unpackOrder(packed, game.session.characters));
      }
    }
    this.targets.clear();
    this.handover = null;
  }

  private settle(person: Person, [x, y, z, yaw, , , , , hp, flags]: BodyState): void {
    person.walker?.teleport({ x, y, z });
    person.pos = person.walker?.pos ?? { x, y, z };
    if (person.walker) person.walker.yaw = yaw;
    person.yaw = yaw;
    person.fighter.hp = hp;
    person.dead = !!(flags & DEAD);
    person.hostile = !!(flags & HOSTILE);
    person.bladeOut = !!(flags & BLADE_OUT);
  }

  // ---- Bodies

  private keyOf(person: Person): string {
    const { game } = this;
    if (person.def.id.startsWith("boarder_")) return `b${person.def.locator}`;
    const index = person.sheet ? game.session.characters.indexOf(person.sheet) : -1;
    return index >= 0 ? `c${index}` : `d${game.peopleDefs.indexOf(person.def)}`;
  }

  private bodyState(pos: Vec3, yaw: number, character: Character | null, hp: number, flags: number): BodyState {
    const { clip, plays, loop, speed } = character?.animator.state ?? { clip: "", plays: 0, loop: true, speed: 1 };
    return [round(pos.x), round(pos.y), round(pos.z), round(yaw), clip, plays, loop ? 1 : 0, round(speed, 100), round(hp, 10), flags];
  }

  private castState(): Record<string, BodyState> {
    const out: Record<string, BodyState> = {};
    for (const p of this.game.people) {
      const flags = (p.dead ? DEAD : 0) | (p.hostile ? HOSTILE : 0) | (p.bladeOut ? BLADE_OUT : 0) | (p.fighter.blocking ? BLOCKING : 0);
      out[this.keyOf(p)] = this.bodyState(p.pos, p.yaw, p.character, p.fighter.hp, flags);
    }
    return out;
  }

  /** What the game that runs this place says of its people. */
  private hearCast(cast: Record<string, BodyState>, alarm: boolean): void {
    if (!this.guest) return;
    const { game } = this;
    game.groups.alarmActive = alarm;
    const here = new Map(game.people.map((p) => [this.keyOf(p), p]));
    for (const [key, person] of here) {
      const state = cast[key];
      if (state) this.targets.set(person, state);
      else {
        game.crowd.remove(person.character.group);
        this.targets.delete(person);
      }
    }
    if ([...here.keys()].some((key) => !cast[key])) game.people = game.people.filter((p) => cast[this.keyOf(p)]);
    const missing = Object.keys(cast).filter((key) => !here.has(key) && !this.loading.has(key));
    if (!missing.length || game.loading) return;
    for (const key of missing) this.loading.add(key);
    this.link.tell(this.link.owners[this.place], "who", missing);
  }

  /** The sheets of people another game wants to show: those it cannot know, made up for this visit. */
  private describe(keys: string[]): Record<string, Described> {
    const { characters } = this.game.session;
    return Object.fromEntries(keys.map((key) => {
      if (key.startsWith("b")) {
        const p = this.game.people.find((x) => this.keyOf(x) === key);
        return [key, { sheet: null, boarder: p && { side: p.side, locator: p.def.locator, model: p.def.model, blade: p.def.blade ?? "blade1", hp: p.fighter.maxHp } }];
      }
      const sheet = key.startsWith("c") ? characters[Number(key.slice(1))] : null;
      return [key, { sheet: sheet ? dumpObj(sheet) : null }];
    }));
  }

  private async addPeople(described: Record<string, Described>): Promise<void> {
    const { game, place } = this;
    const { characters } = game.session;
    for (const [key, { sheet: saved, boarder }] of Object.entries(described)) {
      try {
        let def: PersonDef | undefined;
        if (key.startsWith("d")) def = game.peopleDefs[Number(key.slice(1))];
        else {
          const sheet = characters[Number(key.slice(1))];
          def = game.peopleDefs.find((d) => game.sheets.get(d) === sheet) ?? game.fantomDefs.find((d) => game.sheets.get(d) === sheet);
          if (sheet && saved && !game.peopleDefs.some((d) => game.sheets.get(d) === sheet)) {
            restoreObj(sheet, saved);
            if (!def) {
              def = game.fantomDef(sheet, game.location?.id ?? "");
              game.sheets.set(def, sheet);
              game.fantomDefs.push(def);
            }
          }
        }
        if (boarder) {
          const person = await game.boarder(boarder.side, game.session.player, boarder.locator, boarder.hp, 0, boarder.model);
          if (!person || this.place !== place || !this.guest || game.people.some((p) => this.keyOf(p) === key)) continue;
          game.people.push(person);
          game.bindPerson(person);
          if (boarder.blade !== person.def.blade) void person.character.equip("blade", boarder.blade, "Saber_hand", game.lighting);
          continue;
        }
        if (!def || game.people.some((p) => p.def === def)) continue;
        const person = await game.loadPerson(def, game.gotoPoints().length ? game.gotoPoints() : [{ ...game.player.pos }]);
        if (!person || this.place !== place || !this.guest || game.people.some((p) => p.def === def)) continue;
        game.people.push(person);
        game.bindPerson(person);
      } finally {
        this.loading.delete(key);
      }
    }
  }

  /** A body goes where its own game has it, and does what it does there. */
  private follow(body: { pos: Vec3; yaw: number; character: Character }, state: BodyState, seen: { plays?: number }, dt: number): void {
    const [x, y, z, yaw, clip, plays, loop, speed] = state;
    const { pos } = body;
    const behind = Math.hypot(x - pos.x, y - pos.y, z - pos.z);
    const k = behind > SNAP_DISTANCE ? 1 : Math.min(1, dt * FOLLOW_RATE);
    body.pos = { x: pos.x + (x - pos.x) * k, y: pos.y + (y - pos.y) * k, z: pos.z + (z - pos.z) * k };
    const turn = Math.atan2(Math.sin(yaw - body.yaw), Math.cos(yaw - body.yaw));
    body.yaw += turn * k;
    const { animator } = body.character;
    if (clip && (seen.plays !== plays || animator.state.clip !== clip)) {
      seen.plays = plays;
      animator.play(clip, { loop: !!loop, speed, restart: true });
    } else if (clip) animator.play(clip, { speed });
    body.character.group.position.set(body.pos.x, body.pos.y, body.pos.z);
    body.character.group.rotation.y = body.yaw;
  }

  private readonly seen = new WeakMap<object, { plays?: number }>();
  private seenOf(body: object): { plays?: number } {
    let seen = this.seen.get(body);
    if (!seen) this.seen.set(body, (seen = {}));
    return seen;
  }

  /** In place of the people's own minds, for a guest. */
  movePeople(dt: number): void {
    const { game } = this;
    for (const person of game.people) {
      const state = this.targets.get(person);
      if (state) {
        const [, , , , , , , , hp, flags] = state;
        person.fighter.hp = hp;
        person.fighter.blocking = !!(flags & BLOCKING);
        person.dead = !!(flags & DEAD);
        person.hostile = !!(flags & HOSTILE);
        const out = !!(flags & BLADE_OUT);
        if (out !== person.bladeOut) {
          person.bladeOut = out;
          person.character.setSlot("blade", out ? "Saber_hand" : "Saber_belt");
        }
        this.follow(person, state, this.seenOf(person), dt);
        if (person.walker) {
          person.walker.pos = person.pos;
          person.walker.yaw = person.yaw;
        }
      }
      person.character.update(dt);
    }
  }

  // ---- The other players

  private myState(): MyState {
    const { game } = this;
    const { player, fighter, character, session } = game;
    const flags = (game.bladeDrawn ? BLADE_OUT : 0) | (fighter.blocking ? BLOCKING : 0) | (game.pistolOut ? GUN_OUT : 0) | (this.downFor > 0 ? DOWN : 0);
    return {
      body: this.bodyState(player.pos, player.bodyYaw, character, fighter.hp, flags),
      max: fighter.maxHp, blade: session.player.get("equip.blade"), gun: session.player.get("equip.gun"), seat: game.seat,
    };
  }

  private hearPlayer(id: number, state: MyState): void {
    const info = this.link.player(id);
    if (!info || info.place !== this.place || this.game.loading) return;
    const avatar = this.avatars.get(id);
    if (!avatar) {
      const key = `p${id}`;
      if (this.loading.has(key)) return;
      this.loading.add(key);
      void this.makeAvatar(info, state).finally(() => this.loading.delete(key));
      return;
    }
    avatar.fighter.hp = state.body[8];
    avatar.fighter.maxHp = state.max;
    avatar.fighter.blocking = !!(state.body[9] & BLOCKING);
    avatar.down = !!(state.body[9] & DOWN);
    avatar.dead = avatar.down;
    avatar.character.setSlot("blade", state.body[9] & BLADE_OUT ? "Saber_hand" : "Saber_belt");
    avatar.character.setSlot("gun", state.body[9] & GUN_OUT ? "Gun_Hand" : "Gun_Belt");
    this.targets.set(avatar, state.body);
    this.arm(avatar, state);
    this.followSeat(avatar, state.seat);
  }

  private readonly armed = new WeakMap<Avatar, { blade: string; gun: string }>();
  private arm(avatar: Avatar, state: MyState): void {
    const has = this.armed.get(avatar) ?? { blade: "", gun: "" };
    this.armed.set(avatar, has);
    for (const kind of ["blade", "gun"] as const) {
      if (has[kind] === state[kind]) continue;
      has[kind] = state[kind];
      avatar.character.unequip(kind);
      if (state[kind]) void avatar.character.equip(kind, state[kind], kind === "blade" ? "Saber_belt" : "Gun_Belt", this.game.lighting);
    }
  }

  private async makeAvatar(info: PlayerInfo, state: MyState): Promise<void> {
    const { game, place } = this;
    const character = await Character.load("Blaze", "man", game.lighting);
    if (!character) return;
    const painted = await new THREE.TextureLoader().loadAsync(`/shirts/${info.colour}.png`).catch(() => null);
    if (painted) character.setSkin(game.skinTexture(painted));
    else character.setShirt(SHIRT_COLOURS[info.colour]);
    if (this.stopped || this.place !== place || this.avatars.has(info.id)) return;
    const [x, y, z, yaw] = state.body;
    const tag = nameTag(info.name, SHIRT_COLOURS[info.colour], game.worldDepth);
    tag.position.y = 2.05;
    character.group.add(tag);
    const avatar: Avatar = {
      remote: info.id, down: info.down, tag, def: { ...EMPTY_DEF, id: `player ${info.id}`, name: info.name }, side: 0, foe: null, character, walker: null,
      pos: { x, y, z }, yaw, phase: 0, owed: 0, gotos: [], idle: "", fighter: makeFighter(state.body[8], state.max, 1), armed: true, hostile: false, dead: info.down,
      acting: false, cooldown: 0, blockTime: 0, bladeOut: false, sheet: null, syncedHp: NaN, address: "",
    };
    character.animator.onEvent = (event) => game.clipSound(event, avatar.pos, -1, false, !!((this.targets.get(avatar)?.[9] ?? 0) & BLADE_OUT), avatar.yaw);
    this.avatars.set(info.id, avatar);
    this.targets.set(avatar, state.body);
    game.crowd.add(character.group);
    this.arm(avatar, state);
  }

  private dropAvatar(id: number): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    this.avatars.delete(id);
    this.targets.delete(avatar);
    avatar.character.group.removeFromParent();
    avatar.tag.material.map?.dispose();
    avatar.tag.material.dispose();
    for (const person of this.game.people) if (person.foe === avatar) person.foe = null;
    this.game.groups.dropTarget(avatar);
  }

  // ---- Seated together, and hidden together

  private seated: { by: number; pos: Vec3; yaw: number } | null = null;
  private readonly seatOf = new Map<number, string>();
  /** What someone nearby is being told: for whoever wants to show it. */
  onHeard: (speaker: string, text: string) => void = () => {};
  private lastHeard = "";

  /** A scene has put a friend in a chair, or in hiding: whoever is in the same room sits or hides with them. */
  private followSeat(leader: Avatar, seat: MyState["seat"]): void {
    const { game } = this;
    const id = leader.remote;
    const key = seat ? `${seat.group}:${seat.locator}` : "";
    if ((this.seatOf.get(id) ?? "") === key) return;
    if (!seat) {
      this.seatOf.set(id, key);
      if (this.seated?.by === id) this.standUp();
      return;
    }
    if (this.downFor > 0 || game.status.dialog || game.groups.alarmActive) return; // later, if the friend still sits then
    this.seatOf.set(id, key);
    if (game.seat || this.seated) return;
    if (game.player.fighting) game.toggleFight(); // blades away at the table
    const [x, y, z, yaw] = this.targets.get(leader)!;
    // Everyone takes the next one along, so that no two take the same.
    const turn = this.link.others.filter((p) => p.place === this.place && p.id !== id && p.id < this.link.id).length;
    const bodies = [...game.people.filter((p) => !p.dead).map((p) => p.pos), { x, y, z }];
    const free = game.seats.filter((s) => !bodies.some((b) => Math.hypot(b.x - s.x, b.z - s.z) < 0.5)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    const chair = seat.group === "sit" ? free[turn] : undefined;
    const side = (turn % 2 ? -0.75 : 0.75) * (1 + Math.floor(turn / 2));
    this.seated = chair ? { by: id, pos: chair, yaw: chair.yaw } : { by: id, pos: { x: x + Math.cos(yaw) * side, y, z: z - Math.sin(yaw) * side }, yaw };
  }

  /** Every frame: held in the seat. Walking off is allowed. */
  sit(): boolean {
    const { seated, game } = this;
    if (!seated) return false;
    const { forward, backward, left, right } = game.input;
    if (forward || backward || left || right || this.downFor > 0 || game.player.fighting) {
      this.standUp();
      return false;
    }
    game.player.pos = { x: seated.pos.x, y: seated.pos.y, z: seated.pos.z };
    game.player.bodyYaw = seated.yaw;
    return true;
  }

  private standUp(): void {
    const { game, seated } = this;
    this.seated = null;
    if (seated && game.mesh) game.player.place(game.mesh, game.mesh.nearestPoint(seated.pos), seated.yaw);
  }

  /** The others in the room read what is said to the one who talks. */
  private shareTalk(): void {
    const line = this.game.status.dialog;
    const text = line?.text ?? "";
    if (text === this.lastHeard) return;
    this.lastHeard = text;
    this.link.tell("place", "heard", { speaker: line?.speaker ?? "", text });
  }

  // ---- Blows

  /** Someone of a place another game runs has been struck here. */
  strike(person: Person, damage: number, killed: boolean): void {
    this.link.tell(this.link.owners[this.place], "hit", { key: this.keyOf(person), damage: round(damage, 100), killed });
  }

  /** A blow or a shot of someone this game runs, at another player: their own game says what comes of it. */
  struck(avatar: Avatar, person: Person, shot: boolean): void {
    this.link.tell(avatar.remote, "struck", { key: this.keyOf(person), shot });
  }

  /** One player strikes another, where the rules allow it. */
  duel(avatar: Avatar, damage: number): void {
    if (this.link.rules.friendlyFire) this.link.tell(avatar.remote, "duel", { damage: round(damage, 100) });
  }

  // ---- Down, and up again

  /** The player has fallen: with others in the lobby that is not the end yet. True if it is taken care of here. */
  fall(): boolean {
    if (!this.company) return false;
    if (this.downFor > 0) return true;
    this.downFor = this.link.rules.downSeconds;
    this.game.showMessage("You are down. A friend can help you up.", true);
    this.sayHere();
    if (this.link.players.every((p) => p.id === this.link.id || p.down)) {
      this.link.tell("all", "over");
      this.end();
      return true;
    }
    return true;
  }

  private end(): void {
    this.downFor = 0;
    this.game.endGame("land");
  }

  private getUp(share: number): void {
    const { game } = this;
    this.downFor = 0;
    game.stand(share);
    this.sayHere();
  }

  /** The nearest friend lying within reach. */
  get fallen(): Avatar | null {
    const { pos } = this.game.player;
    let best: Avatar | null = null;
    let near = REVIVE_REACH;
    for (const avatar of this.avatars.values()) {
      const away = Math.hypot(avatar.pos.x - pos.x, avatar.pos.y - pos.y, avatar.pos.z - pos.z);
      if (avatar.down && away < near) [best, near] = [avatar, away];
    }
    return best;
  }

  private updateDown(dt: number): void {
    const { game } = this;
    if (this.downFor > 0) {
      this.downFor -= dt;
      if (this.downFor <= 0) {
        this.downFor = 0;
        const to = this.safe;
        this.getUp(this.link.rules.reviveHealth);
        if (game.boarding) void game.backToShip().catch((e) => console.warn(e));
        else if (to) game.travel = { location: to.place, group: to.group, locator: to.locator };
      }
      return;
    }
    const friend = game.actionHeld ? this.fallen : null;
    this.helping = friend ? this.helping + dt : 0;
    if (friend && this.helping >= this.link.rules.reviveSeconds) {
      this.helping = 0;
      friend.down = friend.dead = false;
      this.link.tell(friend.remote, "up");
    }
  }

  /** What stands over the action line: helping, lying, or a scene elsewhere. */
  get notice(): string {
    if (this.downFor > 0) return `You are down: ${Math.ceil(this.downFor)} s`;
    const friend = this.fallen;
    if (friend) return this.helping > 0 ? `Helping ${friend.def.name} up: ${Math.max(0, this.link.rules.reviveSeconds - this.helping).toFixed(0)} s` : `Hold E to help ${friend.def.name} up`;
    if (this.invitation) return `The story goes on with ${this.link.player(this.invitation.from)?.name ?? "a friend"} in ${this.game.placeName(this.invitation.scene.place)}. Y: join (${Math.ceil(this.invitation.left)} s)`;
    return "";
  }

  private hearArms({ name, group, on }: { name: string; group: string; on: boolean }): void {
    const { vm, player } = this.game.session;
    if (name === "RemoveCharacterEquip") return void vm.call(name, [player, group]);
    if (name !== "EnableEquip") return;
    const held = !!player.path(`equip.disabled_group.${group}`, false);
    vm.call(name, [player, group, on ? 1 : 0]);
    if (on && held) vm.call("EquipCharacterByItem", [player, vm.call("FindCharacterItemByGroup", [player, group]) ?? ""]);
  }

  // ---- The story

  private hearStory(m: Extract<FromServer, { t: "story" }>): void {
    if (this.stopped) return;
    if (m.from === this.link.id) return this.sync.acknowledged();
    this.sync.receive(m);
    this.game.storyChanged();
  }

  /** Runs a piece of the story: what it gives the player it gives to all. */
  private inStory<T>(work: () => T): T {
    this.storyDepth++;
    try {
      return work();
    } finally {
      this.storyDepth--;
    }
  }

  private installHooks(): void {
    const { game } = this;
    const { vm } = game.session;
    const mine = () => game.coop === this && !this.stopped;
    game.session.around = (work) => (mine() ? this.inStory(work) : work());
    for (const name of ["QuestComplete", "BothQuestComplete"]) around(vm, name, (_, call) => (mine() ? this.inStory(call) : call()));
    around(vm, "QuestsCheck", (_, call) => (mine() && this.company ? this.questsCheck() : call()));
    let giving = false;
    for (const name of REWARDS) {
      around(vm, name, (args, call) => {
        if (giving || !mine() || !this.storyDepth || !this.link.rules.sharedRewards || args[0] !== game.session.player) return call();
        giving = true; // one of these calls another: the outermost says it all
        try {
          return call();
        } finally {
          giving = false;
          const rest = args.slice(1).map((v) => (typeof v === "number" ? v : toText(v)));
          // What the one who talks pays, they pay alone.
          if (!(name === "AddMoneyToCharacter" && toNumber(args[1]) < 0)) this.link.tell("all", "reward", { name, rest });
        }
      });
    }
    // Whoever is thrown into a cell with the player loses their weapons too; and all have them back when the story gives them back.
    for (const name of ["RemoveCharacterEquip", "EnableEquip"]) {
      around(vm, name, (args, call) => {
        const back = call();
        if (mine() && this.storyDepth && args[0] === game.session.player) {
          const on = name === "EnableEquip" && toNumber(args[2]) !== 0;
          this.link.tell(on ? "all" : "place", "arms", { name, group: toText(args[1]), on });
        }
        return back;
      });
    }
    // A companion of the story's sails with one of the players, but it may be another who brings the story to where they part.
    around(vm, "RemoveCharacterCompanion", (args, call) => {
      const back = call();
      const index = args[1] instanceof Obj ? game.session.characters.indexOf(args[1]) : -1;
      if (mine() && this.storyDepth && args[0] === game.session.player && index > 0) this.link.tell("all", "parted", index);
      return back;
    });
    // Without hired officers they still come along as passengers, as the function has it before it gives them the post.
    around(vm, "SetOfficersIndex", (args, call) => {
      if (!mine() || this.link.rules.officers || toNumber(args[2]) < 0) return call();
      const who = game.session.characters[toNumber(args[2])];
      if (who) vm.call("AddPassenger", [args[0], who, 0]);
      return -1;
    });
    around(vm, "DoQuestReloadToLocation", ([location, group, locator], call) => {
      if (mine()) {
        this.scene({ place: toText(location), group: toText(group), locator: toText(locator) });
        this.leading = toText(location).toLowerCase();
      }
      return call();
    });
  }

  /** A scene of the story: those who are here come along, the others are asked. */
  private scene(scene: Scene): void {
    if (this.company) this.link.tell("all", "scene", scene);
  }

  /** Answers the invitation. */
  join(): void {
    const { invitation } = this;
    this.invitation = null;
    if (invitation) this.goTo(invitation.scene);
  }

  /** After the one whose scene it is: whoever is there first runs the place, and only they know what is to happen in it. */
  private async followScene(leader: number, scene: Scene): Promise<void> {
    const from = this.place;
    const to = scene.place.toLowerCase();
    for (let waited = 0; waited < LEADER_WAIT_MS && this.link.player(leader) && this.link.player(leader)!.place !== to; waited += 50) await new Promise((r) => setTimeout(r, 50));
    if (!this.stopped && this.place === from) this.goTo(scene);
  }

  /** The scene that brought this player here needs its people, even if a friend was here before and runs the place. */
  private async lead(): Promise<void> {
    const { place } = this;
    for (let waited = 0; waited < LEADER_WAIT_MS && !this.stopped && this.place === place && this.guest; waited += 250) {
      if (await this.take()) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  private goTo({ place, group, locator }: Scene): void {
    this.game.travel = { location: place, group, locator };
  }

  /**
   * QuestsCheck in quests_check.c, for several players: any of them can bring a quest on, one of them finishes it, in the
   * place it is finished in and with that place theirs to run.
   */
  private questsCheck(): void {
    const { session } = this.game;
    const { vm } = session;
    const quests = session.player.children.get("quest");
    if (!quests) return;
    for (const [key, quest] of [...quests.children]) {
      if (this.finishing.has(key) || quest.children.get("over")?.value === "yes") continue;
      const by = this.link.questBy.get(key);
      const own = by === undefined || by === this.link.id || !this.link.player(by);
      const holds = (kind: "win_condition" | "fail_condition") => {
        const conditions = quest.children.get(kind);
        if (!conditions) return false;
        const list = [...conditions.children.values()];
        if (!own && (!list.length || conditions.value === "no" || list.some((c) => OWN_CONDITIONS.has(c.value.toLowerCase()) || c.get("operation").startsWith("<")))) return false;
        if (kind === "win_condition") return conditions.value === "no" || list.every((c) => toNumber(vm.call("ProcessCondition", [c])) !== 0);
        return list.some((c) => toNumber(vm.call("ProcessCondition", [c])) !== 0);
      };
      const how = holds("win_condition") ? "OnQuestComplete" : holds("fail_condition") ? "OnQuestFailed" : null;
      if (how) void this.finish(key, quest, how);
    }
  }

  private async finish(key: string, quest: Obj, how: string): Promise<void> {
    this.finishing.add(key);
    try {
      const { session } = this.game;
      if (!(await this.link.ask({ t: "claim", key: `quest ${key}` }))) return;
      if (!(await this.take())) return; // whoever runs the place is busy: the next check tries again
      const quests = session.player.children.get("quest");
      if (this.stopped || quests?.children.get(key) !== quest) return; // done meanwhile
      session.events?.run(how, [quest]);
      if (quest.children.get("over")?.value === "yes" && quests.children.get(key) === quest) {
        quests.children.delete(key);
        quests.names.delete(key);
      }
      this.sync.flush();
    } finally {
      this.finishing.delete(key);
    }
  }

  // ---- What the others say

  private hear({ from, kind, data }: Extract<FromServer, { t: "told" }>): void {
    if (this.stopped) return;
    const { game } = this;
    if (this.fleet.hear(from, kind, data)) return;
    switch (kind) {
      case "heard": {
        const { speaker, text } = data as { speaker: string; text: string };
        if (!game.status.dialog) this.onHeard(speaker, text);
        return;
      }
      case "date":
        if ((data as number) > game.minutes + DATE_SLACK && !game.loading && !game.status.dialog) game.passTime(data as number);
        return;
      case "aboard?": {
        const now = game.boardingNow;
        if (!now || game.loading) return this.link.tell(from, "aboard", null);
        const { captain, ...prize } = now.prize;
        return this.link.tell(from, "aboard", { deck: now.deck, key: game.prizeKey, boarding: { ...now.boarding }, prize, index: game.session.characters.indexOf(captain), sheet: dumpObj(captain) });
      }
      case "aboard": {
        if (!data) return game.showMessage("That fight is over.");
        const { deck, key, boarding, prize, index, sheet } = data as { deck: string; key: string; boarding: Boarding; prize: Omit<NonNullable<Game["boardingNow"]>["prize"], "captain">; index: number; sheet: SavedObj };
        game.prizeKey = key;
        void game.boardWith({ deck, boarding, prize: { ...prize, captain: this.fleet.sheetOf(index, sheet) } }).catch((e) => console.warn(e));
        return;
      }
      case "deck": {
        const { deck, boarding } = data as { deck: string; boarding: Boarding };
        if (!game.boarding || this.downFor > 0) return;
        Object.assign(game.boarding, boarding, { canLeave: false });
        void this.followDown(from, deck).catch((e) => console.warn(e));
        return;
      }
      case "deckwon":
        if (!game.boarding) return;
        game.shops?.addExperience((data as { experience: number }).experience);
        game.levelUp();
        if (this.downFor > 0) this.getUp(this.link.rules.reviveHealth);
        game.showMessage("The ship is taken!");
        void game.backToShip().catch((e) => console.warn(e));
        return;
      case "me":
        return this.hearPlayer(from, data as MyState);
      case "cast": {
        const { place, people, alarm } = data as { place: string; people: Record<string, BodyState>; alarm: boolean };
        if (place === this.place && from === this.link.owners[place]) this.hearCast(people, alarm);
        return;
      }
      case "who":
        return this.link.tell(from, "are", { place: this.place, people: this.describe(data as string[]) });
      case "are": {
        const { place, people } = data as { place: string; people: Record<string, Described> };
        if (place === this.place) void this.addPeople(people).catch((e) => console.warn(e));
        else this.loading.clear();
        return;
      }
      case "hand":
        return this.link.tell(from, "handover", this.handOver());
      case "handover":
        this.handover = data as Handover;
        if (!this.guest) this.takeOver();
        return;
      case "hit": {
        const { key, damage, killed } = data as { key: string; damage: number; killed: boolean };
        const person = game.people.find((p) => this.keyOf(p) === key);
        if (this.guest || !person || person.dead) return;
        person.fighter.hp = killed ? 0 : Math.max(0, person.fighter.hp - damage);
        game.hurt(person, person.fighter.hp <= 0, this.avatars.get(from) ?? null);
        return;
      }
      case "struck": {
        const { key, shot } = data as { key: string; shot: boolean };
        const person = game.people.find((p) => this.keyOf(p) === key);
        if (person && !(this.downFor > 0)) shot ? game.shotBy(person) : game.struckBy(person);
        return;
      }
      case "duel": {
        const { damage } = data as { damage: number };
        if (!this.link.rules.friendlyFire || this.downFor > 0) return;
        game.fighter.hp = Math.max(0, game.fighter.hp - damage);
        game.playerHit(false, game.fighter.hp <= 0);
        return;
      }
      case "up":
        if (this.downFor > 0) this.getUp(this.link.rules.reviveHealth);
        return;
      case "over":
        return this.end();
      case "reward": {
        const { name, rest } = data as { name: string; rest: (number | string)[] };
        if (REWARDS.includes(name)) game.session.events?.run(name, [game.session.player, ...rest]);
        return;
      }
      case "arms":
        return this.hearArms(data as { name: string; group: string; on: boolean });
      case "parted": {
        const { player, characters } = game.session;
        const who = characters[data as number];
        const has = [1, 2, 3].some((i) => who && toNumber(player.get(`Fellows.Companions.id${i}`) ?? -1) === data);
        if (!has) return;
        game.session.vm.call("RemoveCharacterCompanion", [player, who]);
        this.fleet.part(who);
        game.showMessage(`${who.get("name")} ${who.get("lastname")} no longer sails with you.`);
        return;
      }
      case "scene": {
        const scene = data as Scene;
        if (this.link.player(from)?.place === this.place && this.place) void this.followScene(from, scene);
        else this.invitation = { scene, from, left: this.link.rules.gatherSeconds };
      }
    }
  }

  // ---- Every frame

  update(dt: number): void {
    if (this.stopped) return;
    const { clocks, game } = this;
    if (this.invitation && (this.invitation.left -= dt) <= 0) this.invitation = null;
    if ((clocks.here -= dt) <= 0) {
      clocks.here = HERE_SECONDS / 4;
      this.sayHere();
    }
    if ((clocks.story -= dt) <= 0) {
      clocks.story = STORY_SECONDS;
      this.sync.flush();
    }
    if ((clocks.date -= dt) <= 0 && this.company) {
      clocks.date = DATE_SECONDS;
      this.link.tell("all", "date", Math.floor(game.minutes));
    }
    if (!this.company || game.loading || !this.place) return;
    this.updateDown(dt);
    this.fleet.update(dt);
    for (const avatar of this.avatars.values()) {
      const state = this.targets.get(avatar);
      if (state) this.follow(avatar, state, this.seenOf(avatar), dt);
      avatar.character.update(dt);
    }
    if (!this.mates) return;
    this.shareTalk();
    if ((clocks.self -= dt) <= 0) {
      clocks.self = SELF_SECONDS;
      if (game.mesh) this.link.tell("place", "me", this.myState());
    }
    if (!this.guest && (clocks.cast -= dt) <= 0) {
      clocks.cast = CAST_SECONDS;
      if (game.mesh) this.link.tell("place", "cast", { place: this.place, people: this.castState(), alarm: game.groups.alarmActive });
    }
  }
}

const EMPTY_DEF: PersonDef = {
  id: "", name: "", model: "Blaze", animation: "man", location: "", group: "", locator: "", type: "", blade: null, gun: null, loginFrom: 0, loginTo: 24,
  hp: 40, maxHp: 40, fencing: 1, attrs: new Map(),
};

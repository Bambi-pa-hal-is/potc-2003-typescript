import * as THREE from "three";
import type { Order } from "../engine/actors";
import { packOrder, unpackOrder, dumpObj, restoreObj, type PackedOrder, type SavedObj } from "../engine/savegame";
import { Character } from "../engine/character";
import { makeFighter } from "../engine/combat";
import type { Game, Person, SeaEnemy } from "../engine/game";
import type { PersonDef } from "../engine/people";
import { SHIRT_COLOURS } from "../engine/shirt";
import { islandKey, WORLD, type MapFriend } from "../engine/landmap";
import type { Vec3 } from "../engine/walkmesh";
import { Obj, toNumber, toText, type Value, type Vm } from "../script/vm";
import { dumpOwn, restoreOwn, STASH, storage } from "./captain";
import { nameTag } from "./nametag";
import type { Boarding } from "../engine/boarding";
import { ChartMates } from "./chart";
import { FleetSync } from "./fleet";
import type { Link } from "./link";
import { COLOUR_CODES, type FromServer, type PlayerInfo } from "./protocol";
import { Autosaver } from "./starts";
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
  /** Where the scene holds the camera. */
  camera: Vec3 | null;
}

/** What a game that stops running a place hands to the one that goes on with it. */
interface Handover {
  place: string;
  people: Record<string, BodyState>;
  orders: [number, PackedOrder][];
  /** The quests that wait for the last of a group to fall (LAi_group_SetCheck). */
  groups: SavedObj | null;
}

/**
 * What of the story only one game holds, told to the others as it changes: if that player is gone, one of them goes on
 * with it. Without this the story would wait for ever on an errand or a scene that went with them.
 */
interface Will {
  place: string;
  orders: Handover["orders"];
  groups: SavedObj | null;
  /** LAi_QuestDelay: what is to happen, and in how many seconds. */
  delays: [string, number][];
  /** A scene they were on their way to, or were in as someone else. */
  scene: QuestScene | null;
  /** Whom the story has sailing with them. */
  companions: number[];
  /** Who their player is, by the index in Characters[]. */
  main: number;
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

/** With the quest that runs there on arrival. */
type QuestScene = Scene & { quest: string };

const SELF_SECONDS = 0.08;
const CAST_SECONDS = 0.12;
const STORY_SECONDS = 0.5;
const HERE_SECONDS = 1;
const DATE_SECONDS = 5;
const WILL_SECONDS = 1;
const TALK_TRIES = 8;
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

/** A talk as the others in the place take part in it: the game it runs in says each line, and hears the answers. */
interface SharedTalk {
  /** Counts the talks, and the lines of all of them. */
  talk: number;
  line: number;
  dialog: NonNullable<Game["status"]["dialog"]>;
  /** Of the main quest: it opens for the others by itself. Into any other they are let in, if they ask. */
  main: boolean;
  /** The player went up to them, so it is for those standing by. What comes to the players by itself is for all here. */
  asked: boolean;
  greeting: string;
  /** Who picked the answer that led here, and what it was. */
  by: number;
  said: string;
  /** To go on with it if the player whose game runs it is gone: who speaks, at what node, and the quest at the end. */
  person: string;
  node: string;
  quest: string;
}

/** Those within this of a player who has gone up to someone are in on the talk. */
const EARSHOT = 10;
/** After a friend's answer nobody's click counts for this long, or it would go to a line nobody has read. */
const ANSWER_PAUSE_MS = 500;
/** What an answer can open: for the player who picked it. */
const LAUNCHES = ["LaunchStore", "LaunchItemsTrade", "LaunchShipyard", "LaunchHireCrew", "LaunchCannons"];

/** A quest due within this many seconds keeps the place with the game it is due in. */
const SOON = 3;
/** What is taken over gets this much longer, so that whoever goes on with it sees it. */
const INHERIT_SECONDS = 0.5;
/** Quests that put the ship, and the purse, of whoever plays them away... */
const PUT_AWAY = new Set(["storm_complete", "counterspy_talk_aftertavern_exit"]);
/** ...and those that give them back, with the port the ship then lies in. Another player may be the one to get that far. */
const GIVEN_BACK = new Map([["story_blazeleavesdanielleroom", "Muelle_port"], ["story_blazewithrabelandcounterspyreturn", "Redmond_port"]]);
const LAST_QUEST = "Story_KillTheFinalBoss_2";

const round = (n: number, by = 1000) => Math.round(n * by) / by;

/** Places round someone, nearest first: at either side, behind, before, and then farther out. In radians from where they look. */
const ROUND = [Math.PI / 2, -Math.PI / 2, Math.PI, (Math.PI * 3) / 4, (-Math.PI * 3) / 4, Math.PI / 4, -Math.PI / 4, 0];
const SPOT_APART = 0.75;
/** Nobody sits nearer to anyone than this. */
const SPOT_ROOM = 0.6;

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
  readonly saver: Autosaver;
  private readonly targets = new Map<Person, BodyState>();
  private readonly loading = new Set<string>();
  private handover: Handover | null = null;
  private clocks = { self: 0, cast: 0, story: 0, here: 0, date: 0, will: 0 };
  private updated = performance.now();
  private lastHere = "";
  private saidBusy = false;
  private storyDepth = 0;
  private readonly finishing = new Set<string>();
  private stopped = false;
  /** A scene the others are in, and how long there is to answer. */
  invitation: { scene: Scene; from: number; left: number; begun: boolean } | null = null;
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
    this.saver = new Autosaver(game, () => link.lobby?.name ?? "");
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
    // A game from the middle of a chapter that has the ship put away: it is this player's.
    const { vm, player } = this.game.session;
    const kept = storage(this.game)?.get("Ship.Type");
    if (kept && toNumber(kept) !== toNumber(vm.defines.get("ship_notused") ?? -1)) player.set(STASH, 1);
    else player.path("Temp", false)?.children.delete("stash");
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
    if (hidden) {
      this.handDelays();
      this.leaving();
    }
    else if (!this.place) void this.arriving(this.placeNow());
  }

  stop(): void {
    this.stopped = true;
    for (const id of [...this.avatars.keys()]) this.dropAvatar(id);
    this.fleet.stop();
    if (this.guest) this.takeOver();
    this.guest = false;
    this.talkOver();
    if (this.downFor > 0) this.game.stand(this.link.rules.reviveHealth);
    this.downFor = 0;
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
    this.game.friendCamera = null;
    this.seatOf.clear();
    this.talkOver();
    this.standIns.clear();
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
    const passed = shared !== null && this.lastClock !== null ? shared - this.lastClock : dt;
    this.lastClock = shared;
    if (shared === null) return time;
    // A frame counts for no more than so much, however long it took: here all of it does, or a slow page would run behind.
    const now = time - dt + passed;
    const off = shared - now;
    this.behind = Math.abs(off) > 1 ? 0 : off - off * Math.min(1, dt * 3);
    return shared - this.behind;
  }

  private lastClock: number | null = null;
  /** How far this game was off the lobby's clock at its last frame, in seconds. */
  behind = 0;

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
    this.saidBusy = this.busy;
    const now = { place: more.place ?? this.place, chart: game.chartPoint(), spot: game.spotPoint(), busy: this.saidBusy, battle: game.inBattle, down: this.downFor > 0 };
    const text = JSON.stringify(now);
    if (text === this.lastHere) return;
    this.lastHere = text;
    link.say({ t: "here", ...now });
  }

  /** In the middle of something another game could not go on with. */
  private get busy(): boolean {
    const { game } = this;
    if (game.status.dialog || game.talkStarting || game.inScene || this.finishing.size) return true;
    if (this.delays().some(([, left]) => left <= SOON)) return true;
    // Between two talks of a scene: what hangs on the end of the last one, and what the scene has this player do.
    const { player } = game.session;
    if (game.talkState.quest || player.has("DialogExitQuests")) return true;
    const mine = game.orders.get(player);
    if (mine && "quest" in mine && mine.quest) return true;
    if (this.guest) return false;
    for (const person of game.people) {
      const order = person.sheet && !person.dead ? game.orders.get(person.sheet) : undefined;
      if (order && (order.kind === "goto" || order.kind === "dialog" || order.kind === "follow" || (order.kind === "animation" && order.quest))) return true;
    }
    return false;
  }

  private playersChanged(): void {
    const { link } = this;
    this.inheritFromGone();
    const was = this.guest;
    this.guest = this.runElsewhere;
    if (!this.game.loading) this.fleet.playersChanged();
    if (was && !this.guest) this.takeOver();
    this.talkerGone();
    if (!was && this.guest) this.targets.clear();
    const here = new Set(link.others.filter((p) => p.place === this.place && this.place).map((p) => p.id));
    for (const id of [...this.avatars.keys()]) if (!here.has(id)) this.dropAvatar(id);
    const company = [...here].join();
    if (company !== this.listeners) {
      this.listeners = company;
      this.told = null; // whoever has just come in is told of the talk that is on
    }
    for (const p of link.others) {
      const avatar = this.avatars.get(p.id);
      if (avatar) avatar.down = p.down;
    }
    if (this.invitation) {
      // Once they have been there and gone on, the scene is over, and nobody should be taken to an empty room.
      const at = link.player(this.invitation.from)?.place;
      if (at === this.invitation.scene.place.toLowerCase()) this.invitation.begun = true;
      else if (at === undefined || (at && this.invitation.begun)) this.invitation = null;
    }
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

  /** To run this place, for a word with someone in it: tried again for a moment, unless a talk is what keeps the other busy. */
  async takeForTalk(): Promise<boolean> {
    const { place } = this;
    for (let i = 0; i < TALK_TRIES && this.place === place && !this.theirs; i++) {
      if (await this.take()) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  private handOver(): Handover {
    const { game } = this;
    return { place: this.place, people: this.castState(), orders: this.errands(), groups: this.groupQuests ? dumpObj(this.groupQuests) : null };
  }

  /** What the people here have been told to do. */
  private errands(): Handover["orders"] {
    const { game } = this;
    const { characters } = game.session;
    const orders: Handover["orders"] = [];
    for (const person of game.people) {
      const order = person.sheet && !person.dead ? game.orders.get(person.sheet) : undefined;
      const index = person.sheet ? characters.indexOf(person.sheet) : -1;
      if (order && index >= 0) orders.push([index, packOrder(order, characters)]);
    }
    return orders;
  }

  /** The quests waiting here for the last of a group to fall. */
  private get groupQuests(): Obj | null {
    return (this.game.session.vm.globals.get("lai_grp_relations") as Obj | undefined)?.path("quests") ?? null;
  }

  /** The place is another game's now, with all that was under way in it: done here too, it would be done twice. */
  private handedOver(): void {
    const { game } = this;
    for (const person of game.people) if (person.sheet) game.orders.delete(person.sheet);
    this.groupQuests?.clear();
  }

  private takeGroupQuests(saved: SavedObj | null): void {
    const { groupQuests } = this;
    if (!saved?.c || !groupQuests) return;
    let n = 0;
    for (const quest of Object.values(saved.c)) {
      while (groupQuests.has(`coop${n}`)) n++;
      restoreObj(groupQuests.child(`coop${n}`), quest);
    }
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
      this.takeGroupQuests(handover!.groups);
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

  // ---- What goes on when a player is gone

  private readonly wills = new Map<number, Will>();
  private lastWill = "";
  /** The scene this player was last taken to by the story. */
  private lastScene: QuestScene | null = null;

  /** What the story has due in this game: LAi_QuestDelay's quests, and how long each has left. */
  private delays(): [string, number][] {
    const due = this.game.session.vm.globals.get("lai_questdelays");
    return due instanceof Obj ? [...due.children.values()].map((d) => [d.get("quest"), toNumber(d)]) : [];
  }

  private will(): Will {
    const { session } = this.game;
    const away = !!this.leading || session.player.get("id") !== "Blaze";
    return {
      place: this.place, orders: this.guest ? [] : this.errands(), groups: this.guest || !this.groupQuests?.children.size ? null : dumpObj(this.groupQuests),
      companions: [1, 2, 3].map((i) => toNumber(session.player.get(`Fellows.Companions.id${i}`) || -1)).filter((i) => i > 0),
      delays: this.delays(), scene: away ? this.lastScene : null, main: session.mainIndex,
    };
  }

  private sayWill(): void {
    if (!this.company) return;
    const will = this.will();
    // What only runs down is not news.
    const news = JSON.stringify({ ...will, orders: will.orders.map(([who, { left: _, ...order }]) => [who, order]), delays: will.delays.map(([quest]) => quest) });
    if (news === this.lastWill) return;
    this.lastWill = news;
    this.link.tell("all", "will", will);
  }

  /** Whoever is there, or else the host. */
  private goesOn(place: string, but = 0): boolean {
    const left = this.link.players.filter((p) => p.id !== but);
    const there = left.filter((p) => p.place === place && place).map((p) => p.id);
    const heir = there.length ? Math.min(...there) : left.some((p) => p.id === this.link.host) ? this.link.host : Math.min(...left.map((p) => p.id));
    return heir === this.link.id;
  }

  private inheritFromGone(): void {
    for (const id of new Set([...this.wills.keys(), ...this.met])) {
      if (this.link.player(id)) continue;
      const will = this.wills.get(id);
      this.wills.delete(id);
      this.met.delete(id);
      if (!will) continue;
      // Their place is run by one of those there from now on, with what its people were at.
      if (will.place === this.place && this.place) this.handover ??= { place: this.place, people: {}, orders: will.orders, groups: will.groups };
      if (this.goesOn(will.place)) this.inherit(will);
    }
    for (const { id } of this.link.others) {
      if (this.met.has(id)) continue;
      this.met.add(id);
      this.lastWill = ""; // someone new has not heard it yet
    }
  }

  private readonly met = new Set<number>();

  private inherit({ place, delays, scene, main, companions }: Will): void {
    const { game } = this;
    const { session } = game;
    this.takeCompanions(companions);
    if (!delays.length && !scene) return;
    game.showMessage("The story goes on with you.", true);
    if (scene) {
      if (main !== session.mainIndex && session.characters[main]) {
        session.setMain(main);
        session.vm.globals.set("pchar", session.player);
      }
      session.events?.run("DoQuestReloadToLocation", [scene.place, scene.group, scene.locator, scene.quest]);
    } else if (place !== this.place && game.locationIds.some((id) => id.toLowerCase() === place)) this.goTo({ place, group: "reload", locator: "" });
    for (const [quest, left] of delays) session.events?.run("LAi_QuestDelay", [quest, Math.max(0, left) + INHERIT_SECONDS]);
  }

  /** The story's ships have to sail with someone: with whoever goes on for the one who is gone. */
  private takeCompanions(indexes: number[]): void {
    const { vm, player, characters } = this.game.session;
    for (const index of indexes) {
      const who = characters[index];
      if (!who || (who.has("chr_ai.hp") && toNumber(who.get("chr_ai.hp")) <= 0)) continue;
      vm.call("SetCompanionIndex", [player, -1, index]);
      this.game.showMessage(`${who.get("name")} ${who.get("lastname")} sails with you now.`, true);
    }
  }

  /** A hidden page stands still: whoever is here goes on with what is due. */
  private handDelays(): void {
    if (!this.mates || !this.delays().length || this.game.status.dialog) return;
    this.link.tell("place", "inherit", { ...this.will(), scene: null, companions: [] });
    (this.game.session.vm.globals.get("lai_questdelays") as Obj).clear();
  }

  private taking = false;
  /**
   * Something of the story is due here in a place another game runs, which would not carry out what it asks of people. True
   * while this game waits to have the place.
   */
  holdsStory(): boolean {
    if (this.stopped || !this.guest || !this.delays().some(([, left]) => left <= INHERIT_SECONDS)) return false;
    if (!this.taking) {
      this.taking = true;
      void this.take().then((ok) => (ok ? undefined : new Promise((r) => setTimeout(r, 250)))).finally(() => (this.taking = false));
    }
    return true;
  }

  /** The last quest of all is done: everyone sees how it ends. */
  finale(): void {
    if (!this.ended) this.link.tell("all", "finale");
    this.ended = true;
  }

  private ended = false;
  private endDue = false;

  // ---- What the story puts away and gives back

  /** Nothing the quest that is running gives goes to the others: the script puts the old purse over it at once. */
  private unshared = false;

  /**
   * QuestComplete, where a player's ship and purse are put away and where they come back. Whoever gets the story that far
   * without having had theirs put away keeps what they have, and the one it belongs to has it back.
   */
  private withBelongings(quest: string, call: () => Value | void): Value | void {
    const { player } = this.game.session;
    if (PUT_AWAY.has(quest)) {
      const back = call();
      player.set(STASH, 1);
      return back;
    }
    if (!GIVEN_BACK.has(quest)) return call();
    if (player.has(STASH) || !this.company) {
      this.unshared = true;
      const back = call();
      this.unshared = false;
      player.path("Temp")?.children.delete("stash");
      return back;
    }
    const kept = storage(this.game);
    const [ship, stored, money] = [dumpObj(player.child("Ship")), kept && dumpObj(kept.child("Ship")), toNumber(player.get("Money"))];
    this.unshared = true;
    try {
      return call();
    } finally {
      this.unshared = false;
      restoreObj(player.child("Ship"), ship);
      if (kept && stored) restoreObj(kept.child("Ship"), stored);
      player.set("Money", money);
      this.link.tell("all", "belongings", quest);
    }
  }

  private belongings = "";
  /** Once ashore, as a ship under sail cannot be changed for another. */
  private takeBelongings(): void {
    const { game, belongings } = this;
    const { vm, player } = game.session;
    if (!belongings || !game.mesh || game.boarding || player.get("id") !== "Blaze") return;
    this.belongings = "";
    const port = GIVEN_BACK.get(belongings);
    const kept = storage(game);
    if (!port || !kept || !player.has(STASH)) return;
    player.set("Ship.Type", toNumber(vm.defines.get("ship_notused") ?? 0));
    vm.call("ExchangeCharacterShip", [player, kept]);
    if (belongings === "story_blazeleavesdanielleroom") {
      if (player.has("tempmoney")) player.set("Money", toNumber(player.get("tempmoney")));
      for (const i of [1, 2, 3]) {
        const index = toNumber(player.get(`Temp.Companion.idx${i}`));
        if (index > 0) vm.call("SetCompanionIndex", [player, i, index]);
      }
      player.path("Temp")?.children.delete("companion");
    }
    player.path("Temp")?.children.delete("stash");
    vm.call("SetCharacterShipLocation", [player, port]);
    game.showMessage(`Your ship is yours again. She lies in ${game.placeName(port)}.`);
  }

  // ---- Bodies

  /** Blaze lying there while a friend is Danielle: in this game he is the player, so a sheet of his own stands for him. */
  private readonly standIns = new Map<string, PersonDef>();

  private keyOf(person: Person): string {
    const { game } = this;
    for (const [key, def] of this.standIns) if (def === person.def) return key;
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
        else if (saved && key.startsWith("c") && characters[Number(key.slice(1))]?.get("id") === "Blaze") {
          def = this.standIns.get(key);
          if (!def) {
            const sheet = new Obj();
            restoreObj(sheet, saved);
            def = game.fantomDef(sheet, game.location?.id ?? "");
            game.sheets.set(def, sheet);
            game.fantomDefs.push(def);
            this.standIns.set(key, def);
          }
        } else {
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
      } catch (e) {
        console.warn(key, e); // the others are still to come, and this one is asked for again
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
      max: fighter.maxHp, blade: session.player.get("equip.blade"), gun: session.player.get("equip.gun"), seat: game.seat, camera: game.sceneCamera,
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
    this.followSeat(avatar, state);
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
    if (this.seated?.by === id) this.standUp(); // nobody is left to let them out of it
    this.avatars.delete(id);
    this.targets.delete(avatar);
    avatar.character.group.removeFromParent();
    avatar.tag.material.map?.dispose();
    avatar.tag.material.dispose();
    for (const person of this.game.people) if (person.foe === avatar) person.foe = null;
    this.game.groups.dropTarget(avatar);
  }

  // ---- Seated together, and hidden together

  /** hidden: in a hiding place, which nobody walks out of before the scene lets them all go. */
  private seated: { by: number; pos: Vec3; yaw: number; hidden: boolean } | null = null;
  private readonly seatOf = new Map<number, string>();

  /** A scene has put a friend in a chair, or in hiding: whoever is in the same room sits or hides with them. */
  private followSeat(leader: Avatar, { seat, camera }: MyState): void {
    const { game } = this;
    const id = leader.remote;
    const hiding = !!seat && seat.group !== "sit";
    if (this.seated?.by === id && this.seated.hidden) {
      const [x, y, z] = this.targets.get(leader)!;
      game.friendCamera = hiding && camera ? { eye: camera, at: { x, y, z } } : null;
    }
    const key = seat ? `${seat.group}:${seat.locator}` : "";
    if ((this.seatOf.get(id) ?? "") === key) return;
    if (!seat) {
      this.seatOf.set(id, key);
      if (this.seated?.by !== id) return;
      if (this.seated.hidden) {
        // Out of hiding to where the scene has put the friend, not down from the loft on one's own.
        const [x, y, z, yaw] = this.targets.get(leader)!;
        this.seated.pos = this.spotBy({ x, y, z }, yaw, this.turnAfter(id));
      }
      this.standUp();
      return;
    }
    if (this.downFor > 0 || (game.status.dialog && !this.sharing) || (game.groups.alarmActive && !hiding)) return; // later, if the friend still sits then
    this.seatOf.set(id, key);
    if (game.seat || this.seated) return;
    game.sheathe(); // blades away at the table
    const [x, y, z, yaw] = this.targets.get(leader)!;
    // Everyone takes the next one along, so that no two take the same.
    const turn = this.turnAfter(id);
    const bodies = [...game.people.filter((p) => !p.dead).map((p) => p.pos), { x, y, z }];
    const free = game.seats.filter((s) => !bodies.some((b) => Math.hypot(b.x - s.x, b.z - s.z) < 0.5)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    const chair = seat.group === "sit" ? free[turn] : undefined;
    this.seated = chair ? { by: id, pos: chair, yaw: chair.yaw, hidden: false } : { by: id, pos: this.spotBy({ x, y, z }, yaw, turn), yaw, hidden: hiding };
    if (hiding && camera) game.friendCamera = { eye: camera, at: { x, y, z } };
  }

  /**
   * A place of one's own by a friend: on the floor they are on, and clear of whoever else is there. Every game goes down
   * the same list, each player taking the next, so no two of them get the same.
   */
  private spotBy(friend: Vec3, yaw: number, turn: number): Vec3 {
    const { people, mesh } = this.game;
    const taken = people.filter((p) => !p.dead && Math.abs(p.pos.y - friend.y) < 1.5).map((p) => p.pos);
    const spots: Vec3[] = [];
    for (const away of [SPOT_APART, SPOT_APART * 2]) for (const angle of ROUND) spots.push({ x: friend.x + Math.sin(yaw + angle) * away, y: friend.y, z: friend.z + Math.cos(yaw + angle) * away });
    const clear = (spot: Vec3, others: Vec3[]) => others.every((o) => Math.hypot(o.x - spot.x, o.z - spot.z) >= SPOT_ROOM);
    const floor = (spot: Vec3) => {
      const at = mesh?.nearestPoint(spot);
      return !!at && Math.hypot(at.x - spot.x, at.z - spot.z) < 0.1 && Math.abs(at.y - spot.y) < 0.5;
    };
    const choose = (fits: (spot: Vec3) => boolean) => {
      const own: Vec3[] = [];
      for (const spot of spots) if (fits(spot) && clear(spot, own)) own.push(spot);
      return own[turn];
    };
    return choose((s) => clear(s, taken) && floor(s)) ?? choose((s) => clear(s, taken)) ?? spots[turn];
  }

  /** How many of those here come before this player when each takes a place by a friend. */
  private turnAfter(id: number): number {
    return this.link.others.filter((p) => p.place === this.place && p.id !== id && p.id < this.link.id).length;
  }

  /** Every frame: held in the seat. Walking off is allowed. */
  sit(): boolean {
    const { seated, game } = this;
    if (!seated) return false;
    const { forward, backward, left, right } = game.input;
    if ((!seated.hidden && (forward || backward || left || right)) || this.downFor > 0 || (!seated.hidden && game.player.fighting)) {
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
    game.friendCamera = null;
    if (seated && game.mesh) game.player.place(game.mesh, game.mesh.nearestPoint(seated.pos), seated.yaw);
  }

  // ---- Talks everyone is in on

  /** The talk of a friend's game, and the line of it that is on the screen here. */
  private theirs: { from: number; talk: SharedTalk; shown: SharedTalk["dialog"] | null; line: number; left: boolean; asked: boolean } | null = null;
  /** The line of this game's own talk the others were last told. */
  private told: SharedTalk["dialog"] | null = null;
  private telling = false;
  private mainTalk = false;
  private listeners = "";
  private talks = 0;
  private lines = 0;
  private lineOf: SharedTalk["dialog"] | null = null;
  private picked = { by: 0, said: "" };
  private pickedAt = 0;
  /** Whose answer is being carried out. */
  private answering = 0;
  private resume: SharedTalk | null = null;

  /** The dialog on the screen is one a friend's game runs. */
  get sharing(): boolean {
    return !!this.theirs?.shown && this.game.status.dialog === this.theirs.shown;
  }

  /** The others in the place are told each line of a talk this game runs, and its end. */
  private shareTalk(): void {
    if (this.sharing) return;
    const { game } = this;
    const { dialog } = game.status;
    if (dialog === this.told && !!dialog === this.telling) return;
    if (!dialog) {
      this.told = null;
      this.telling = false;
      this.picked = { by: 0, said: "" };
      this.sync.flush();
      return this.link.tell("place", "talk", null);
    }
    if (!this.telling) {
      this.talks++;
      this.mainTalk = false;
    }
    if (dialog !== this.lineOf) this.lines++;
    this.lineOf = this.told = dialog;
    this.telling = true;
    const { person, node, quest } = game.talkState;
    // Once of the main quest, always: it can come to it only in the middle.
    this.mainTalk ||= dialog.links.some((l) => /^story_/i.test(l.go)) || (person?.sheet ? game.awaited(person.sheet) : false) || (!game.talkNow.asked && game.storyTalk(person, quest));
    const talk: SharedTalk = { talk: this.talks, line: this.lines, dialog, main: this.mainTalk, ...game.talkNow, ...this.picked, person: person ? this.keyOf(person) : "", node, quest };
    this.link.tell("place", "talk", talk);
  }

  private hearTalk(from: number, talk: SharedTalk | null): void {
    const { theirs } = this;
    if (!talk) return void (theirs?.from === from && this.talkOver());
    const same = theirs?.from === from && theirs.talk.talk === talk.talk;
    this.theirs = same ? { ...theirs, talk } : { from, talk, shown: null, line: 0, left: false, asked: false };
    if (!same && theirs?.shown && this.game.status.dialog === theirs.shown) this.game.status.dialog = null;
    this.joinTalk();
  }

  /** Into the friend's talk, as soon as nothing else is going on here. */
  private joinTalk(): void {
    const { theirs, game } = this;
    if (!theirs) return;
    const { talk, from, left } = theirs;
    const free = !game.loading && !(this.downFor > 0) && !game.shops?.ui.open && (!game.status.dialog || this.sharing) && !game.talkStarting;
    const speaker = this.avatars.get(from);
    const near = !!speaker && Math.hypot(speaker.pos.x - game.player.pos.x, speaker.pos.y - game.player.pos.y, speaker.pos.z - game.player.pos.z) < EARSHOT;
    const joins = !left && free && (!!theirs.shown || theirs.asked || (talk.main && (near || !talk.asked)));
    this.offered = !joins && near && free;
    if (!joins || theirs.line === talk.line) return;
    if (!theirs.shown) {
      game.sheathe();
      if (talk.greeting) game.greet(talk.greeting);
    } else if (talk.by !== this.link.id) this.answered(talk.by, talk.said);
    theirs.line = talk.line;
    theirs.shown = talk.dialog;
    game.status.dialog = talk.dialog;
  }

  private offered = false;

  /** E at the box of a friend's talk. After leaving one, whatever else is at hand comes first. */
  joinOffer(other: boolean): boolean {
    const { theirs } = this;
    if (!theirs || !this.offered || (theirs.left && other)) return false;
    Object.assign(theirs, { left: false, asked: true, shown: null, line: 0 });
    this.joinTalk();
    return true;
  }

  /** Everyone sees who said what. */
  private answered(by: number, said: string): void {
    this.pickedAt = performance.now();
    const who = this.link.player(by)?.name;
    if (who && said) this.game.showMessage(`${who}: ${said}`);
  }

  private talkOver(): void {
    const { sharing } = this;
    this.theirs = null;
    this.offered = false;
    if (sharing) this.game.status.dialog = null;
  }

  /** An answer picked here. True if this game is the one to carry it out. */
  mayAnswer(index: number): boolean {
    if (performance.now() - this.pickedAt < ANSWER_PAUSE_MS) return false;
    const { dialog } = this.game.status;
    if (!this.sharing) {
      this.picked = { by: this.link.id, said: dialog?.links[index]?.text ?? "" };
      return true;
    }
    const { player } = this.game.session;
    this.link.tell(this.theirs!.from, "answer", { line: this.theirs!.line, index, own: player.get("id") === "Blaze" ? dumpOwn(player) : undefined });
    return false;
  }

  /** Esc in a friend's talk: this player has heard enough, and the others go on. With nothing to answer, it is over for all. */
  leaveTalk(): boolean {
    if (!this.sharing) return false;
    const { theirs, game } = this;
    if (!game.status.dialog!.links.length) this.link.tell(theirs!.from, "answer", { line: theirs!.line, index: -1 });
    theirs!.left = true;
    game.status.dialog = null;
    return true;
  }

  /** Rewards of an answer another player gave, for this one too once their own sheet is back. */
  private owed: [string, (number | string)[]][] = [];

  /**
   * An answer is about whoever gives it: their purse pays, their skill is tried, their things are asked for. So their sheet
   * stands in for this player's while it is carried out, and goes back to them as it has become.
   */
  private as(from: number, own: Record<string, SavedObj>, work: () => void): void {
    const { player } = this.game.session;
    const mine = dumpOwn(player);
    const hp = toNumber(player.get("chr_ai.hp"));
    restoreOwn(player, own);
    this.owed = [];
    let theirs = own;
    let healed = false;
    try {
      work();
    } finally {
      theirs = dumpOwn(player);
      healed = toNumber(player.get("chr_ai.hp")) > hp;
      restoreOwn(player, mine);
      if (healed) player.set("chr_ai.hp", hp);
      const changed = Object.fromEntries(Object.entries(theirs).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(own[key])));
      this.link.tell(from, "own", { own: changed, healed });
      for (const [name, rest] of this.owed.splice(0)) this.receive(name, rest);
    }
  }

  /** A reward another's game gave: here without passing it on. */
  private receive(name: string, rest: (number | string)[]): void {
    const { session } = this.game;
    if (name === "arms") {
      const [arm, group, on] = rest;
      return this.hearArms({ name: String(arm), group: String(group), on: !!on });
    }
    const was = this.unshared;
    this.unshared = true;
    session.events?.run(name, [session.player, ...rest]);
    this.unshared = was;
  }

  /** To everyone, but not twice to the one whose sheet it has just been put on. */
  private tellReward(name: string, rest: (number | string)[]): void {
    if (!this.answering) return this.link.tell("all", "reward", { name, rest });
    this.owed.push([name, rest]);
    for (const p of this.link.others) if (p.id !== this.answering) this.link.tell(p.id, "reward", { name, rest });
  }

  private hearAnswer(from: number, { line, index, own }: { line: number; index: number; own?: Record<string, SavedObj> }): void {
    const { game } = this;
    const { dialog } = game.status;
    if (!dialog || this.sharing || dialog !== this.lineOf || line !== this.lines) return; // someone was quicker
    if (index < 0) return dialog.links.length ? undefined : game.closeDialog();
    if (!dialog.links[index]) return;
    this.picked = { by: from, said: dialog.links[index].text };
    this.answered(from, this.picked.said);
    this.answering = from;
    try {
      if (own && game.session.player.get("id") === "Blaze") this.as(from, own, () => game.chooseAnswer(index, from));
      else {
        this.answering = 0;
        game.chooseAnswer(index, from);
      }
    } finally {
      this.answering = 0;
    }
    this.shareTalk();
  }

  /** The player whose game ran the talk is gone: whoever runs the place now goes on with it. */
  private talkerGone(): void {
    const { theirs } = this;
    if (!theirs) return;
    const talker = this.link.player(theirs.from);
    if (talker?.place === this.place) return;
    if (!talker && this.goesOn(this.place) && (this.sharing || theirs.talk.main || theirs.talk.quest)) this.resume = theirs.talk;
    this.talkOver();
  }

  private resumeTalk(): void {
    const { resume, game } = this;
    if (!resume || this.guest || game.status.dialog || game.talkStarting) return;
    this.resume = null;
    const person = resume.person ? game.people.find((p) => this.keyOf(p) === resume.person) ?? null : null;
    if (resume.person && !person) return void (resume.quest && game.session.events?.run("LAi_QuestDelay", [resume.quest, INHERIT_SECONDS]));
    void game.resumeTalk(person, resume.node, resume.quest).catch((e) => console.warn(e));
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
    // After leaving a talk, whatever else E would do here is what it says.
    if (this.offered && !(this.theirs!.left && this.game.status.prompt)) return `E  Join ${this.link.player(this.theirs!.from)?.name ?? "a friend"}'s talk with ${this.theirs!.talk.dialog.speaker}`;
    return "";
  }

  /** The friends on a map: where they stand if it is of their place, else the mark they are behind. */
  friendsOn(id: string): MapFriend[] {
    const { game } = this;
    const at = id.toLowerCase();
    return this.link.others.flatMap((p): MapFriend[] => {
      if (!p.place) return []; // between two places
      const friend = { name: p.name, colour: COLOUR_CODES[p.colour], where: this.whereabouts(p) };
      const island = p.place.startsWith("sea:") && !p.place.startsWith("sea:@") ? p.place.slice(4).split("#")[0] : "";
      const afloat = p.place === "map" || p.place.startsWith("sea:") || p.place.startsWith("deck:");
      if (p.spot && (p.place === at || (island && at === islandKey(island)))) return [{ ...friend, spot: p.spot }];
      if (afloat) return [at === WORLD && p.chart ? { ...friend, spot: p.chart } : friend];
      return [{ ...friend, door: game.mapDoorTo(id, p.place) ?? undefined }];
    });
  }

  private whereabouts(p: PlayerInfo): string {
    if (p.battle) return "in battle";
    return p.place === "map" ? "at sea" : p.place.startsWith("sea:") ? "at sea" : p.place.startsWith("deck:") ? "boarding a ship" : this.game.placeName(p.place);
  }

  /** What is being said in a friend's talk near here, whether this player is in it or not. */
  get heard(): string {
    const { theirs } = this;
    return theirs ? `${theirs.talk.dialog.speaker}: ${theirs.talk.dialog.text}` : "";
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
    around(vm, "QuestComplete", ([quest], call) => (mine() ? this.inStory(() => this.withBelongings(toText(quest).toLowerCase(), call)) : call()));
    around(vm, "BothQuestComplete", (_, call) => (mine() ? this.inStory(call) : call()));
    around(vm, "QuestsCheck", (_, call) => (mine() && this.company ? this.questsCheck() : call()));
    let giving = false;
    for (const name of REWARDS) {
      around(vm, name, (args, call) => {
        if (giving || this.unshared || !mine() || !this.storyDepth || !this.link.rules.sharedRewards || args[0] !== game.session.player) return call();
        giving = true; // one of these calls another: the outermost says it all
        try {
          return call();
        } finally {
          giving = false;
          const rest = args.slice(1).map((v) => (typeof v === "number" ? v : toText(v)));
          // What the one who talks pays, they pay alone.
          if (!(name === "AddMoneyToCharacter" && toNumber(args[1]) < 0)) this.tellReward(name, rest);
        }
      });
    }
    // Whoever is thrown into a cell with the player loses their weapons too; and all have them back when the story gives them back.
    for (const name of ["RemoveCharacterEquip", "EnableEquip"]) {
      around(vm, name, (args, call) => {
        const back = call();
        if (mine() && this.storyDepth && args[0] === game.session.player) {
          const on = name === "EnableEquip" && toNumber(args[2]) !== 0;
          if (this.answering) this.owed.push(["arms", [name, toText(args[1]), on ? 1 : 0]]);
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
    // A ship that joins, joins the player who asked for her.
    around(vm, "SetCompanionIndex", (args, call) => {
      if (!mine() || !this.answering || args[0] !== game.session.player || toNumber(args[2]) < 0) return call();
      this.link.tell(this.answering, "recruit", toNumber(args[2]));
      return args[2];
    });
    // With no officers to be had, none is offered for money: they would only come along and do nothing.
    game.session.withheld = (go) => mine() && !this.link.rules.officers && /^hire$/i.test(go) && /^enc_officer/i.test(game.talkState.person?.sheet?.get("Dialog.Filename") ?? "");
    for (const name of LAUNCHES) {
      around(vm, name, (args, call) => {
        if (!mine() || !this.answering) return call();
        this.link.tell(this.answering, "launch", { name, args: args.map((a) => (a instanceof Obj ? { who: game.session.characters.indexOf(a) } : toNumber(a))) });
      });
    }
    // Passengers left behind for a chapter come back to whoever had them, whichever player ends it.
    around(vm, "RestorePassengers", (_, call) => {
      if (mine() && this.storyDepth) this.link.tell("all", "passengers");
      return call();
    });
    around(vm, "DoQuestReloadToLocation", ([location, group, locator, quest], call) => {
      const back = call();
      if (mine() && toNumber(back ?? 0)) { // it does nothing while another is on its way
        const scene = { place: toText(location), group: toText(group), locator: toText(locator) };
        this.scene(scene);
        this.leading = scene.place.toLowerCase();
        this.lastScene = { ...scene, quest: toText(quest) };
        this.sayWill(); // nothing is said while the place loads
      }
      return back;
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
      case "talk":
        if (this.link.player(from)?.place === this.place) this.hearTalk(from, data as SharedTalk | null);
        return;
      case "answer":
        return this.hearAnswer(from, data as { line: number; index: number });
      case "own": {
        const { own, healed } = data as { own: Record<string, SavedObj>; healed: boolean };
        restoreOwn(game.session.player, own);
        if (healed) game.session.player.set("chr_ai.hp", game.session.player.get("chr_ai.hp_max") || "40");
        return;
      }
      case "recruit":
        return this.takeCompanions([data as number]);
      case "launch": {
        // The answer was this player's, so what it opens is theirs too.
        const { name, args } = data as { name: string; args: (number | { who: number })[] };
        if (!LAUNCHES.includes(name)) return;
        this.talkOver();
        game.session.vm.call(name, args.map((a) => (typeof a === "number" ? a : game.session.characters[a.who])));
        return void game.openPendingShop();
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
        this.sync.flush(); // ahead of it: whoever they turn to next has to know what was said here
        this.link.tell(from, "handover", this.handOver());
        return this.handedOver();
      case "will":
        return void this.wills.set(from, data as Will);
      case "inherit":
        if (this.goesOn(this.place, from)) this.inherit(data as Will);
        return;
      case "finale":
        this.ended = this.endDue = true;
        return;
      case "belongings":
        this.belongings = data as string;
        return;
      case "passengers":
        if (game.session.player.has("Fellows.Old")) game.session.vm.call("__alone_restorepassengers", ["Blaze"]);
        return;
      case "handover":
        this.handover = data as Handover;
        if (!this.guest) this.takeOver();
        return;
      case "hit": {
        const { key, damage, killed } = data as { key: string; damage: number; killed: boolean };
        const person = game.people.find((p) => this.keyOf(p) === key);
        if (this.guest || !person || person.dead) return;
        const by = this.avatars.get(from) ?? null;
        person.fighter.hp = killed ? 0 : Math.max(0, person.fighter.hp - damage);
        game.hurt(person, person.fighter.hp <= 0, by);
        // At peace until now: after the one who struck, and not a friend who happens to stand nearer.
        if (by && !person.dead && !person.hostile && !person.foe && person.armed) Object.assign(person, { foe: by, hostile: true, pickIn: 8 });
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
        else this.invitation = { scene, from, left: this.link.rules.gatherSeconds, begun: false };
      }
    }
  }

  // ---- Every frame

  update(dt: number): void {
    if (this.stopped) return;
    const { clocks, game } = this;
    // By the wall's clock: a frame counts for so much at most, and on a slow page the others would hear of things late.
    const now = performance.now();
    const passed = Math.min(1, (now - this.updated) / 1000);
    this.updated = now;
    if (this.invitation && (this.invitation.left -= dt) <= 0) this.invitation = null;
    if ((clocks.here -= passed) <= 0 || this.busy !== this.saidBusy) { // at once: a friend may be asking for the place
      clocks.here = HERE_SECONDS / 4;
      this.sayHere();
    }
    if ((clocks.story -= passed) <= 0) {
      clocks.story = STORY_SECONDS;
      this.sync.flush();
    }
    if ((clocks.date -= passed) <= 0 && this.company) {
      clocks.date = DATE_SECONDS;
      this.link.tell("all", "date", Math.floor(game.minutes));
    }
    if (this.endDue && !game.loading && !game.over) {
      this.endDue = false;
      game.session.events?.run("QuestComplete", [LAST_QUEST]);
    }
    if (game.loading || !this.place) return;
    this.takeBelongings();
    this.saver.update();
    this.resumeTalk();
    if (!this.company) return;
    if ((clocks.will -= passed) <= 0) {
      clocks.will = WILL_SECONDS;
      this.sayWill();
    }
    this.updateDown(dt);
    this.fleet.update(dt);
    for (const avatar of this.avatars.values()) {
      const state = this.targets.get(avatar);
      if (state) this.follow(avatar, state, this.seenOf(avatar), dt);
      avatar.character.update(dt);
    }
    if (!this.mates) return;
    this.shareTalk();
    this.joinTalk();
    if ((clocks.self -= passed) <= 0) {
      clocks.self = SELF_SECONDS;
      if (game.mesh) this.link.tell("place", "me", this.myState());
    }
    if (!this.guest && (clocks.cast -= passed) <= 0) {
      clocks.cast = CAST_SECONDS;
      if (game.mesh) this.link.tell("place", "cast", { place: this.place, people: this.castState(), alarm: game.groups.alarmActive });
    }
  }
}

const EMPTY_DEF: PersonDef = {
  id: "", name: "", model: "Blaze", animation: "man", location: "", group: "", locator: "", type: "", blade: null, gun: null, loginFrom: 0, loginTo: 24,
  hp: 40, maxHp: 40, fencing: 1, attrs: new Map(),
};

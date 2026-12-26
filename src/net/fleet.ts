import type { Game, SeaEnemy, SeaFoe } from "../engine/game";
import { dumpObj, restoreObj, type SavedObj } from "../engine/savegame";
import { KNOTS_TO_METRES, type SailOrder } from "../engine/sailing";
import { Ball, type Warship } from "../engine/seabattle";
import { ShipModel } from "../engine/ship";
import { SHIRT_COLOURS } from "../engine/shirt";
import { NATION_SAILS } from "../engine/worldmap";
import { Obj, toNumber } from "../script/vm";
import type { Together } from "./together";

/** A ship as she goes over the line. */
interface ShipState {
  k: string;
  x: number;
  z: number;
  yaw: number;
  v: number;
  s: SailOrder;
  hp: number;
  sp: number;
  crew: number;
  f: number;
  fires: number[];
}
const NPC = 1, HOSTILE = 2, SINKING = 4;

interface Fleet {
  place: string;
  ships: ShipState[];
  wind: { angle: number; speed: number } | null;
}

/** What a game must know of a ship to show her. */
interface ShipCard {
  k: string;
  npc: boolean;
  /** The player whose own ship she is. */
  player: number;
  index: number;
  sheet: SavedObj;
  group: string | null;
  sails: string;
}

/** Who boards whom: the fight's name, and who began it. */
export interface Boarded {
  battle: string;
  by: number;
}

const FLEET_SECONDS = 0.12;
const CATCH_UP = 5;
const SNAP_METRES = 60;
/** Of a player's sheet, what their ship and her captain are known by. */
const OF_CAPTAINS = new Set(["ship", "skill", "tmpskill", "perks", "nation", "name", "lastname", "rank"]);
const round = (n: number, by = 100) => Math.round(n * by) / by;

/**
 * A sea with several players in it. Every game sails its own player's ships, and one of them all the others there. Whoever
 * fires says what is hit, and the game whose ship it is takes the damage off her.
 */
export class FleetSync {
  private clock = 0;
  private made = 0;
  private readonly asking = new Set<string>();
  /** The waters to come into, when it is a friend's that are being joined. */
  wanted: string | null = null;

  constructor(private readonly game: Game, private readonly coop: Together) {}

  static key(island: string | null, origin: { x: number; z: number }): string {
    return island ? `sea:${island.toLowerCase()}` : `sea:@${round(origin.x, 10)},${round(origin.z, 10)}`;
  }

  /**
   * On the way into a sea: whose it is, and which ships are for this game to bring. An encounter of one's own does not break
   * into waters someone else is in: it gets waters of its own.
   */
  async arriving(island: string | null, origin: { x: number; z: number }, foes: SeaFoe[], met: boolean): Promise<SeaFoe[]> {
    const { coop } = this;
    const { link } = coop;
    let place = this.wanted ?? FleetSync.key(island, origin);
    const joined = !!this.wanted;
    this.wanted = null;
    if (!joined && met && link.others.some((p) => p.place === place)) place += `#${link.id}`;
    await coop.arriving(place);
    if (!coop.guest) return foes;
    const owner = link.owners[place];
    for (const foe of foes) if (foe.sinking && foe.captain) link.tell("place", "prize", this.game.prizeKey);
    const groups = [...new Set(foes.flatMap((f) => (f.group && !f.friend && !f.sinking ? [f.group] : [])))];
    if (groups.length) link.tell(owner, "groups", groups);
    return foes.filter((f) => f.friend);
  }

  /** What a ship is called by every game in these waters. */
  keyOf(enemy: SeaEnemy): string {
    if (enemy.key) return enemy.key;
    const index = this.game.session.characters.indexOf(enemy.captain);
    return (enemy.key = index >= 0 && !enemy.friend ? `c${index}` : `x${this.coop.link.id}.${++this.made}`);
  }

  private warOf(k: string): Warship | null {
    const { game } = this;
    if (k === `f${this.coop.link.id}`) return game.flagship;
    if (k.startsWith("fort")) return game.forts[Number(k.slice(4))]?.battery.owner ?? null;
    return game.enemies.find((e) => e.key === k)?.war ?? null;
  }

  private state(k: string, war: Warship, f: number): ShipState {
    const { helm } = war;
    return { k, x: round(helm.x), z: round(helm.z), yaw: round(helm.yaw, 1000), v: round(helm.speed), s: helm.sail, hp: round(war.hp), sp: round(war.sp), crew: round(war.crew), f: f | (war.sinking ? SINKING : 0), fires: war.fires.map((x) => x.place) };
  }

  update(dt: number): void {
    const { game, coop } = this;
    if (!game.helm || !game.flagship || game.loading) return;
    this.settle();
    if ((this.clock -= dt) > 0) return;
    this.clock = FLEET_SECONDS;
    if (!coop.link.others.some((p) => p.place === coop.place)) return;
    const ships = [this.state(`f${coop.link.id}`, game.flagship, 0)];
    for (const e of game.enemies) {
      if (e.by !== undefined || e.fort || (!e.friend && coop.guest)) continue;
      ships.push(this.state(this.keyOf(e), e.war, (e.friend ? 0 : NPC) | (e.hostile ? HOSTILE : 0)));
    }
    const fleet: Fleet = { place: coop.place, ships, wind: coop.guest ? null : game.windBase };
    coop.link.tell("place", "fleet", fleet);
  }

  // ---- The others' ships here

  hearFleet(from: number, { place, ships, wind }: Fleet): void {
    const { game, coop } = this;
    if (place !== coop.place || !game.helm || game.loading) return;
    this.settle(); // what was shot here since the last look, before their word of her puts it back
    const owner = coop.link.owners[place];
    if (wind && from === owner) game.windBase = wind;
    const missing: string[] = [];
    for (const s of ships) {
      const npc = !!(s.f & NPC);
      if (npc && (from !== owner || !coop.guest)) continue;
      const e = game.enemies.find((x) => !x.fort && this.keyOf(x) === s.k);
      if (!e) {
        if (!(s.f & SINKING) && !this.asking.has(s.k)) missing.push(s.k);
        continue;
      }
      e.by = from;
      e.to = { ...s };
      this.take(e, s);
    }
    const named = new Set(ships.map((s) => s.k));
    for (const e of [...game.enemies]) {
      if (e.by === from && !named.has(e.key!) && !e.war.sinking) this.remove(e);
      // Ships this game brought before it was known whose waters these are.
      else if (e.by === undefined && !e.friend && !e.fort && coop.guest && from === owner && !named.has(this.keyOf(e)) && !e.war.sinking) this.remove(e);
    }
    if (!missing.length) return;
    for (const k of missing) this.asking.add(k);
    coop.link.tell(from, "whoship", missing);
  }

  private take(e: SeaEnemy, s: ShipState): void {
    const { war } = e;
    war.hp = s.hp;
    war.sp = s.sp;
    war.tearSails(0); // her speed and handling go by what is left
    war.crew = s.crew;
    e.base = { hp: s.hp, sp: s.sp, crew: s.crew, fires: s.fires.length };
    war.fires.length = 0;
    war.fires.push(...s.fires.filter((p) => war.firePlaces[p]).map((place) => ({ place, next: 99, left: 99 })));
    if (s.f & SINKING) war.sinking = true;
    if (!e.friend) e.hostile = !!(s.f & HOSTILE);
  }

  private remove(e: SeaEnemy): void {
    const { game } = this;
    game.level.remove(e.model.group);
    game.enemies = game.enemies.filter((x) => x !== e);
  }

  /** One of this player's companions goes their own way. */
  part(captain: Obj): void {
    const ship = this.game.enemies.find((e) => e.friend && e.by === undefined && e.captain === captain);
    if (ship) this.remove(ship);
  }

  cards(keys: string[]): ShipCard[] {
    const { game, coop } = this;
    const { player, characters } = game.session;
    const sails = NATION_SAILS[toNumber(player.get("nation"))] ?? NATION_SAILS[0];
    return keys.flatMap((k): ShipCard[] => {
      if (k === `f${coop.link.id}`) return [{ k, npc: false, player: coop.link.id, index: -1, sheet: this.captainOf(player), group: null, sails }];
      const e = game.enemies.find((x) => x.key === k);
      if (!e) return [];
      const index = e.friend ? -1 : characters.indexOf(e.captain);
      return [{ k, npc: !e.friend, player: e.friend ? coop.link.id : 0, index, sheet: e.friend ? this.captainOf(e.captain) : dumpObj(e.captain), group: e.group, sails: NATION_SAILS[toNumber(e.captain.get("nation"))] ?? sails }];
    });
  }

  private captainOf(sheet: Obj): SavedObj {
    const all = dumpObj(sheet);
    return { c: Object.fromEntries(Object.entries(all.c ?? {}).filter(([name]) => OF_CAPTAINS.has(name.toLowerCase()))) };
  }

  /** The sheet a card is about: one of the story's people keeps their own place among Characters[]. */
  sheetOf(index: number, saved: SavedObj): Obj {
    const known = index >= 0 ? this.game.session.characters[index] : undefined;
    const sheet = known ?? new Obj();
    restoreObj(sheet, saved);
    if (!known) sheet.set("index", -1);
    return sheet;
  }

  async addShips(from: number, cards: ShipCard[]): Promise<void> {
    const { game, coop } = this;
    const { place } = coop;
    for (const card of cards) {
      try {
        const captain = this.sheetOf(card.index, card.sheet);
        const type = game.shops?.classOf(captain);
        if (!type) continue;
        const model = await ShipModel.load(type.model, card.sails, game.lighting);
        const info = card.player ? coop.link.player(card.player) : null;
        if (!model || coop.place !== place || !game.helm || game.loading || game.enemies.some((e) => e.key === card.k)) continue;
        if (info) model.setSails(SHIRT_COLOURS[info.colour]);
        const enemy = game.placeShip({ type, x: 0, z: 0, yaw: 0, captain, group: card.group ?? undefined, friend: !card.npc }, model);
        Object.assign(enemy, { key: card.k, by: from, player: card.k.startsWith("f") ? card.player : undefined });
        model.group.visible = false; // until it is known where she is
      } finally {
        this.asking.delete(card.k);
      }
    }
  }

  /** A ship another game sails, between two words of her. */
  sail(e: SeaEnemy, dt: number): void {
    const { to } = e;
    if (!to) return;
    const { helm } = e.war;
    const run = to.v * KNOTS_TO_METRES * dt;
    to.x += Math.sin(to.yaw) * run;
    to.z += Math.cos(to.yaw) * run;
    const k = !e.model.group.visible || Math.hypot(to.x - helm.x, to.z - helm.z) > SNAP_METRES ? 1 : Math.min(1, dt * CATCH_UP);
    helm.x += (to.x - helm.x) * k;
    helm.z += (to.z - helm.z) * k;
    helm.yaw += Math.atan2(Math.sin(to.yaw - helm.yaw), Math.cos(to.yaw - helm.yaw)) * k;
    helm.speed = to.v;
    helm.sail = to.s;
    e.model.group.visible = true;
  }

  /** Whoever ran these waters has gone: their ships with them, and the rest are for whoever does now. */
  playersChanged(): void {
    const { game, coop } = this;
    const { link } = coop;
    for (const e of [...game.enemies]) {
      if (e.by === undefined) continue;
      const here = link.player(e.by)?.place === coop.place;
      if (e.friend && !here && !e.war.sinking) this.remove(e);
      else if (!e.friend && !coop.guest) {
        e.by = undefined;
        e.war.fires.forEach((f) => Object.assign(f, { next: 1, left: 10 }));
      }
    }
    for (const e of game.enemies) {
      if (!e.boarded) continue;
      const { battle, by } = e.boarded;
      const on = [...link.players].some((p) => p.place.startsWith(battle));
      if (!on && link.player(by)?.place !== "") e.boarded = undefined; // the boarders were thrown back
    }
  }

  /** Out of the lobby: the others' ships are gone, and the rest are this game's. */
  stop(): void {
    for (const e of [...this.game.enemies]) {
      if (e.by !== undefined && e.friend) this.remove(e);
      else e.by = e.boarded = undefined;
    }
  }

  /** The nearest of the players' ships, for a captain who is after the player. */
  prey(of: Warship, flagship: Warship): Warship {
    const away = (w: Warship) => Math.hypot(w.helm.x - of.helm.x, w.helm.z - of.helm.z);
    return this.game.enemies.reduce((best, e) => (e.player !== undefined && !e.war.sinking && (best.sinking || away(e.war) < away(best)) ? e.war : best), flagship);
  }

  // ---- Shot and damage

  shots(balls: Ball[]): void {
    const { game, coop } = this;
    const [first] = balls;
    if (!first || !coop.company) return;
    const fort = game.forts.findIndex((f) => f.battery.owner === first.owner);
    const enemy = game.enemies.find((e) => e.war === first.owner);
    const k = first.owner === game.flagship ? `f${coop.link.id}` : fort >= 0 ? `fort${fort}` : enemy ? this.keyOf(enemy) : "";
    if (k) coop.link.tell("place", "shots", { k, good: first.charge.good, balls: balls.map((b) => [round(b.x), round(b.y), round(b.z), round(b.yaw, 1e4), round(b.angle, 1e4), round(b.speed)]) });
  }

  hearShots({ k, good, balls }: { k: string; good: number; balls: number[][] }): void {
    const { game } = this;
    const war = this.warOf(k);
    const charge = game.shops?.charges.find((c) => c.good === good);
    if (!war || !charge || game.loading || !game.helm) return;
    game.launch(balls.map(([x, y, z, yaw, angle, speed]) => new Ball(x, y, z, yaw, angle, speed, war, charge)), true);
  }

  /** Keeps what only the ship's own game may change, over something that works on all ships at once. */
  hold(): () => void {
    const kept = this.game.enemies.filter((e) => e.by !== undefined).map(({ war }) => ({ war, hp: war.hp, sp: war.sp, crew: war.crew, sinking: war.sinking, x: war.helm.x, z: war.helm.z, speed: war.helm.speed }));
    return () => {
      for (const { war, x, z, speed, ...was } of kept) {
        Object.assign(war, was);
        Object.assign(war.helm, { x, z, speed });
      }
    };
  }

  /** What this game's shots did to other games' ships goes to those games. */
  private settle(): void {
    const { game, coop } = this;
    for (const e of game.enemies) {
      const { base, war } = e;
      if (e.by === undefined || !base) continue;
      const lost = { hp: round(base.hp - war.hp), sp: round(base.sp - war.sp), crew: round(base.crew - war.crew) };
      const fires = war.fires.slice(base.fires).map((f) => f.place);
      if (lost.hp <= 0 && lost.sp <= 0 && lost.crew <= 0 && !fires.length) continue;
      e.base = { hp: war.hp, sp: war.sp, crew: war.crew, fires: war.fires.length };
      coop.link.tell(e.by, "seahit", { k: e.key, ...lost, fires });
    }
  }

  hearHit({ k, hp, sp, crew, fires }: { k: string; hp: number; sp: number; crew: number; fires: number[] }): void {
    const { game } = this;
    const war = this.warOf(k);
    const enemy = game.enemies.find((e) => e.war === war);
    if (!war || war.sinking || (enemy && enemy.by !== undefined)) return;
    war.hp = Math.max(0, war.hp - Math.max(0, hp));
    war.crew = Math.max(0, war.crew - Math.max(0, crew));
    if (sp > 0) war.tearSails(sp);
    for (const place of fires) if (war.firePlaces[place] && !war.fires.some((f) => f.place === place)) war.fires.push({ place, next: Math.random(), left: war.fireTime() });
    if (enemy && !enemy.friend) game.struckByFriend(enemy);
    if (war.hp > 0) return;
    war.sinking = true;
    if (enemy) enemy.shotDown = true;
  }

  // ---- What the others say

  hear(from: number, kind: string, data: unknown): boolean {
    const { game, coop } = this;
    const byKey = (k: string) => game.enemies.find((e) => !e.fort && this.keyOf(e) === k);
    switch (kind) {
      case "fleet":
        this.hearFleet(from, data as Fleet);
        return true;
      case "whoship":
        coop.link.tell(from, "ships", this.cards(data as string[]));
        return true;
      case "ships":
        void this.addShips(from, data as ShipCard[]).catch((e) => console.warn(e));
        return true;
      case "shots":
        this.hearShots(data as Parameters<FleetSync["hearShots"]>[0]);
        return true;
      case "seahit":
        this.hearHit(data as Parameters<FleetSync["hearHit"]>[0]);
        return true;
      case "groups":
        if (!coop.guest) void game.loginLate(data as string[]).catch((e) => console.warn(e));
        return true;
      case "prize": {
        const e = byKey(data as string);
        if (e && e.by === undefined) e.war.sinking = true;
        return true;
      }
      case "boarded": {
        const { k, battle } = data as { k: string; battle: string };
        const e = byKey(k);
        if (e) e.boarded = { battle, by: from };
        return true;
      }
    }
    return false;
  }
}

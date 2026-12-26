import { COLOURS, questOf, type FromClient, type FromServer, type LobbyInfo, type PlayerInfo, type Skies, type StoryMap } from "../src/net/protocol";
import { readRules, TOGETHER, type Rules } from "../src/net/rules";

const CLAIM_MS = 5000;
/** How long a place keeps its weather with nobody in it: long enough for those on their way in. */
const SKIES_MS = 60000;
const MAX_NAME = 24;

interface Member {
  id: number;
  send: (message: FromServer) => void;
  lobby: Lobby | null;
  info: PlayerInfo;
}

interface Lobby {
  id: string;
  name: string;
  rules: Rules;
  host: number;
  members: Member[];
  /** Who runs each place: everyone else there sees what their game says. */
  owners: Map<string, number>;
  story: Map<string, string>;
  /** Who set each quest's conditions. */
  by: Map<string, number>;
  /** The host has sent the story. */
  ready: boolean;
  claims: Map<string, { by: number; at: number }>;
  born: number;
  skies: Map<string, { skies: Skies; at: number }>;
}

const plainName = (text: unknown, otherwise: string) => String(text ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, MAX_NAME) || otherwise;
const isText = (v: unknown): v is string => typeof v === "string";

/**
 * Every lobby, and what is said in it. It knows nothing of sockets: `connect` takes a way to send and gives back a way to
 * receive. It keeps the story as it stands, decides who runs a place, and passes the rest on.
 */
export class Hall {
  private readonly members = new Map<number, Member>();
  private readonly lobbies = new Map<string, Lobby>();
  private nextMember = 1;
  private nextLobby = 1;

  constructor(private readonly rules: Rules = TOGETHER, private readonly now: () => number = Date.now, private readonly addresses: string[] = []) {}

  connect(send: (message: FromServer) => void): { id: number; receive: (message: unknown) => void; close: () => void } {
    const id = this.nextMember++;
    const member: Member = { id, send, lobby: null, info: { id, name: "", colour: "red", place: "", chart: null, spot: null, busy: false, battle: false, down: false } };
    this.members.set(id, member);
    send({ t: "hello", id });
    this.sendList(member);
    return {
      id,
      receive: (message) => {
        if (message && typeof message === "object" && isText((message as { t?: unknown }).t)) this.receive(member, message as FromClient);
      },
      close: () => {
        this.leave(member);
        this.members.delete(id);
      },
    };
  }

  list(): LobbyInfo[] {
    return [...this.lobbies.values()].map((l) => ({ id: l.id, name: l.name, players: l.members.length, max: l.rules.maxPlayers }));
  }

  private sendList(member: Member): void {
    member.send({ t: "lobbies", lobbies: this.list(), rules: this.rules, addresses: this.addresses });
  }

  /** Everyone still looking for a lobby sees the list as it changes. */
  private listChanged(): void {
    for (const m of this.members.values()) if (!m.lobby) this.sendList(m);
  }

  private receive(member: Member, message: FromClient): void {
    const { lobby } = member;
    switch (message.t) {
      case "list":
        return this.sendList(member);
      case "create": {
        this.leave(member);
        const made: Lobby = {
          id: String(this.nextLobby++), name: plainName(message.name, "Lobby"), rules: readRules(message.rules, this.rules), host: member.id,
          members: [], owners: new Map(), story: new Map(), by: new Map(), ready: false, claims: new Map(), born: this.now(), skies: new Map(),
        };
        this.lobbies.set(made.id, made);
        return this.join(member, made, message.player);
      }
      case "join": {
        const to = this.lobbies.get(String(message.lobby));
        if (!to) return member.send({ t: "refused", why: "That lobby is gone." });
        if (to === lobby) return;
        if (to.members.length >= to.rules.maxPlayers) return member.send({ t: "refused", why: "That lobby is full." });
        this.leave(member);
        return this.join(member, to, message.player);
      }
      case "leave":
        this.leave(member);
        member.send({ t: "left" });
        return this.sendList(member);
    }
    if (!lobby) return;
    switch (message.t) {
      case "rules":
        if (lobby.host !== member.id) return;
        lobby.rules = readRules(message.rules, lobby.rules);
        lobby.rules.maxPlayers = Math.max(lobby.rules.maxPlayers, lobby.members.length);
        this.everyone(lobby, { t: "rules", rules: lobby.rules });
        return this.listChanged();
      case "story":
        return this.story(member, lobby, message);
      case "here": {
        const { info } = member;
        const from = info.place;
        if (isText(message.place)) info.place = message.place.slice(0, 80);
        for (const key of ["chart", "spot"] as const) {
          const at = message[key];
          if (at !== undefined) info[key] = at && [at.x, at.z, at.yaw].every(Number.isFinite) ? { x: at.x, z: at.z, yaw: at.yaw } : null;
        }
        for (const key of ["busy", "battle", "down"] as const) if (typeof message[key] === "boolean") info[key] = message[key]!;
        if (info.place !== from) this.settle(lobby);
        return this.playersChanged(lobby);
      }
      case "take": {
        const place = String(message.place);
        const owner = lobby.members.find((m) => m.id === lobby.owners.get(place));
        const ok = member.info.place === place && (!owner || owner === member || !owner.info.busy);
        if (ok && owner !== member) {
          lobby.owners.set(place, member.id);
          this.playersChanged(lobby);
        }
        return member.send({ t: "taken", place, ok });
      }
      case "claim": {
        const key = String(message.key).toLowerCase();
        const held = lobby.claims.get(key);
        const ok = !held || held.by === member.id || this.now() - held.at > CLAIM_MS;
        if (ok) lobby.claims.set(key, { by: member.id, at: this.now() });
        return member.send({ t: "claimed", key: message.key, ok });
      }
      case "clock":
        return member.send({ t: "clock", at: Number(message.at), now: this.now() - lobby.born });
      case "skies": {
        const place = String(message.place);
        const { num, storm, seed, hour, wind } = message.skies ?? {};
        if (![num, seed, hour].every(Number.isFinite)) return;
        const held = lobby.skies.get(place);
        const apart = held ? Math.abs(held.skies.hour - hour) : 0;
        const stands = held && (lobby.members.some((m) => m !== member && m.info.place === place) || (this.now() - held.at < SKIES_MS && Math.min(apart, 24 - apart) <= 1));
        const skies = stands ? held.skies : { num, storm: !!storm, seed, hour, wind: wind && Number.isFinite(wind.angle) && Number.isFinite(wind.speed) ? { angle: wind.angle, speed: wind.speed } : null };
        for (const [other, { at }] of lobby.skies) if (this.now() - at > SKIES_MS && !lobby.members.some((m) => m.info.place === other)) lobby.skies.delete(other);
        lobby.skies.set(place, { skies, at: this.now() });
        return member.send({ t: "skies", place, skies });
      }
      case "tell": {
        const told: FromServer = { t: "told", from: member.id, kind: String(message.kind), data: message.data };
        for (const m of lobby.members) {
          if (m === member) continue;
          if (message.to === "all" || message.to === m.id || (message.to === "place" && member.info.place && m.info.place === member.info.place)) m.send(told);
        }
      }
    }
  }

  private story(member: Member, lobby: Lobby, message: Extract<FromClient, { t: "story" }>): void {
    if (message.whole) {
      if (lobby.host !== member.id) return;
      lobby.story.clear();
      lobby.by.clear();
      lobby.ready = true;
    }
    const set: StoryMap = {};
    const by: Record<string, number> = {};
    for (const [path, value] of Object.entries(message.set ?? {})) {
      if (!isText(value)) continue;
      set[path] = value;
      lobby.story.set(path, value);
      const quest = questOf(path);
      if (!quest) continue;
      lobby.by.set(quest, member.id);
      by[quest] = member.id;
    }
    const del = (Array.isArray(message.del) ? message.del : []).filter(isText);
    for (const path of del) lobby.story.delete(path);
    for (const m of lobby.members) m.send({ t: "story", from: member.id, ...(m === member ? { set: {}, del: [] } : { set, del }), by, ...(message.whole ? { whole: true } : {}) });
  }

  private join(member: Member, lobby: Lobby, name: string): void {
    const taken = new Set(lobby.members.map((m) => m.info.colour));
    member.info = { id: member.id, name: plainName(name, `Player ${lobby.members.length + 1}`), colour: COLOURS.find((c) => !taken.has(c)) ?? "red", place: "", chart: null, spot: null, busy: false, battle: false, down: false };
    member.lobby = lobby;
    lobby.members.push(member);
    member.send({
      t: "joined", lobby: lobby.id, name: lobby.name, rules: lobby.rules, host: lobby.host, players: lobby.members.map((m) => m.info),
      owners: Object.fromEntries(lobby.owners), story: Object.fromEntries(lobby.story), by: Object.fromEntries(lobby.by), ready: lobby.ready,
    });
    this.playersChanged(lobby);
    this.listChanged();
  }

  private leave(member: Member): void {
    const { lobby } = member;
    if (!lobby) return;
    member.lobby = null;
    member.info.place = "";
    lobby.members = lobby.members.filter((m) => m !== member);
    if (!lobby.members.length) this.lobbies.delete(lobby.id);
    else {
      if (lobby.host === member.id) lobby.host = lobby.members[0].id;
      // Nobody is left to wait for what only their game would have finished.
      for (const [quest, by] of lobby.by) if (by === member.id) lobby.by.set(quest, lobby.host);
      this.settle(lobby);
      this.playersChanged(lobby);
    }
    this.listChanged();
  }

  /** Every place someone is in has one of those there to run it, and no other place has anyone. */
  private settle(lobby: Lobby): void {
    const here = new Map<string, number[]>();
    for (const { info } of lobby.members) if (info.place) here.set(info.place, [...(here.get(info.place) ?? []), info.id]);
    for (const place of [...lobby.owners.keys()]) if (!here.has(place)) lobby.owners.delete(place);
    for (const [place, ids] of here) if (!ids.includes(lobby.owners.get(place) ?? -1)) lobby.owners.set(place, ids[0]);
  }

  private playersChanged(lobby: Lobby): void {
    this.everyone(lobby, { t: "players", players: lobby.members.map((m) => m.info), host: lobby.host, owners: Object.fromEntries(lobby.owners) });
  }

  private everyone(lobby: Lobby, message: FromServer): void {
    for (const m of lobby.members) m.send(message);
  }
}

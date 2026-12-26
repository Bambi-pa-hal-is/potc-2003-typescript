import type { FromClient, FromServer, LobbyInfo, PlayerInfo, Skies } from "./protocol";
import { TOGETHER, type Rules } from "./rules";

const CLOCK_MS = 5000;
const SKIES_WAIT_MS = 3000;

type Told = Extract<FromServer, { t: "told" }>;

/** The line to the lobby server, and what it last said of the lobby. */
export class Link {
  id = 0;
  lobby: { id: string; name: string } | null = null;
  lobbies: LobbyInfo[] = [];
  /** Where the others at home open the game. */
  addresses: string[] = [];
  /** The server's own rules, to begin a new lobby with. */
  usual: Rules = TOGETHER;
  rules: Rules = TOGETHER;
  host = 0;
  players: PlayerInfo[] = [];
  owners: Record<string, number> = {};
  /** Who set each quest's conditions. */
  readonly questBy = new Map<string, number>();
  open = false;

  onJoined: ((m: Extract<FromServer, { t: "joined" }>) => void) | null = null;
  onStory: ((m: Extract<FromServer, { t: "story" }>) => void) | null = null;
  onTold: ((m: Told) => void) | null = null;
  /** The lists above have changed, or the line has. */
  onChange: (() => void) | null = null;
  onRefused: ((why: string) => void) | null = null;
  onGone: (() => void) | null = null;

  private socket: WebSocket | null = null;
  private readonly asked = new Map<string, ((ok: boolean) => void)[]>();

  /** What the lobby's clock is ahead of this page's, from the quickest answers of late. */
  private heard: { trip: number; ahead: number }[] = [];
  private asking: ReturnType<typeof setInterval> | null = null;
  private readonly skiesAsked = new Map<string, (skies: Skies) => void>();

  /** The lobby's clock in seconds, the same for everyone in it. Null until the server has told it. */
  get clock(): number | null {
    if (!this.lobby || !this.heard.length) return null;
    return (performance.now() + this.heard.reduce((a, b) => (b.trip < a.trip ? b : a)).ahead) / 1000;
  }

  private startClock(): void {
    this.stopClock();
    const ask = () => this.say({ t: "clock", at: performance.now() });
    ask();
    for (const ms of [150, 400, 800]) setTimeout(ask, ms);
    this.asking = setInterval(ask, CLOCK_MS);
  }

  private stopClock(): void {
    if (this.asking !== null) clearInterval(this.asking);
    this.asking = null;
    this.heard = [];
  }

  /** The weather everyone gets in a place: what is there already, or else this. */
  skiesFor(place: string, mine: Skies): Promise<Skies> {
    if (!this.open || !this.lobby) return Promise.resolve(mine);
    return new Promise((done) => {
      const late = setTimeout(() => answer(mine), SKIES_WAIT_MS);
      const answer = (skies: Skies) => {
        clearTimeout(late);
        if (this.skiesAsked.get(place) === answer) this.skiesAsked.delete(place);
        done(skies);
      };
      this.skiesAsked.set(place, answer);
      this.say({ t: "skies", place, skies: mine });
    });
  }

  connect(url = `${location.origin.replace(/^http/, "ws")}/lobby`): Promise<boolean> {
    return new Promise((done) => {
      const socket = new WebSocket(url);
      this.socket = socket;
      socket.onopen = () => {
        this.open = true;
        done(true);
        this.onChange?.();
      };
      socket.onmessage = (e) => this.hear(JSON.parse(String(e.data)) as FromServer);
      socket.onclose = () => {
        const was = this.open;
        this.open = false;
        this.lobby = null;
        this.stopClock();
        for (const list of this.asked.values()) for (const answer of list) answer(false);
        this.asked.clear();
        done(false);
        if (was) this.onGone?.();
        this.onChange?.();
      };
    });
  }

  close(): void {
    this.socket?.close();
  }

  say(message: FromClient): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  tell(to: "place" | "all" | number, kind: string, data: unknown = null): void {
    this.say({ t: "tell", to, kind, data });
  }

  get me(): PlayerInfo | undefined {
    return this.player(this.id);
  }

  get others(): PlayerInfo[] {
    return this.players.filter((p) => p.id !== this.id);
  }

  player(id: number): PlayerInfo | undefined {
    return this.players.find((p) => p.id === id);
  }

  ask(what: { t: "take"; place: string } | { t: "claim"; key: string }): Promise<boolean> {
    const key = what.t === "take" ? `take ${what.place}` : `claim ${what.key}`;
    return new Promise((answer) => {
      if (!this.open) return answer(false);
      this.asked.set(key, [...(this.asked.get(key) ?? []), answer]);
      this.say(what);
    });
  }

  private answer(key: string, ok: boolean): void {
    const [first, ...rest] = this.asked.get(key) ?? [];
    if (rest.length) this.asked.set(key, rest);
    else this.asked.delete(key);
    first?.(ok);
  }

  private hear(m: FromServer): void {
    switch (m.t) {
      case "hello":
        this.id = m.id;
        return;
      case "lobbies":
        this.lobbies = m.lobbies;
        this.usual = m.rules;
        this.addresses = m.addresses;
        break;
      case "joined":
        this.lobby = { id: m.lobby, name: m.name };
        this.rules = m.rules;
        this.host = m.host;
        this.players = m.players;
        this.owners = m.owners;
        this.questBy.clear();
        for (const [quest, by] of Object.entries(m.by)) this.questBy.set(quest, by);
        this.startClock();
        this.onJoined?.(m);
        break;
      case "left":
        this.lobby = null;
        this.stopClock();
        this.players = [];
        break;
      case "refused":
        this.onRefused?.(m.why);
        return;
      case "players":
        this.players = m.players;
        this.host = m.host;
        this.owners = m.owners;
        break;
      case "rules":
        this.rules = m.rules;
        break;
      case "story":
        for (const [quest, by] of Object.entries(m.by)) this.questBy.set(quest, by);
        this.onStory?.(m);
        return;
      case "taken":
        this.answer(`take ${m.place}`, m.ok);
        return;
      case "claimed":
        this.answer(`claim ${m.key}`, m.ok);
        return;
      case "clock": {
        const now = performance.now();
        const trip = now - m.at;
        if (trip >= 0) this.heard = [...this.heard.slice(-7), { trip, ahead: m.now + trip / 2 - now }];
        return;
      }
      case "skies":
        this.skiesAsked.get(m.place)?.(m.skies);
        return;
      case "told":
        this.onTold?.(m);
        return;
    }
    this.onChange?.();
  }
}

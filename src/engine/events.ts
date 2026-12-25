import { toNumber, toText, type Value, type Vm } from "../script/vm";

/** The screen's own events. It clears them as it closes, so anything meant to outlive it has to live here instead. */
export interface ScreenEvents {
  handles(event: string): boolean;
  /** Posts the screens act on themselves: the next menu, a save. True if it took this one. */
  takesPost(event: string, data: Value[]): boolean;
}

/**
 * The engine's event queue for the world: `#event_handler`, SetEventHandler, Event and PostEvent. Quests hang off these,
 * and they last the whole game. An open screen keeps its own handlers, in XInterface, and sees the events it asked for.
 */
export class WorldEvents {
  private readonly handlers = new Map<string, string[]>();
  private posted: { event: string; left: number; data: Value[] }[] = [];
  private data: Value[] = [];
  private depth = 0;

  constructor(private readonly vm: Vm) {}

  /** Takes over the event natives. What was there before still serves a screen. */
  install(screen: ScreenEvents | null): void {
    const { vm } = this;
    const before = (name: string) => vm.natives.get(name.toLowerCase());
    const onHandler = before("SetEventHandler");
    const offHandler = before("DelEventHandler");
    const eventData = before("GetEventData");
    const post = before("PostEvent");
    const event = before("Event");
    const ours = (name?: string) => this.depth > 0 || !screen || !name || !screen.handles(name);
    vm.native("SetEventHandler", (m, args) => {
      if (this.depth > 0 || !onHandler) this.on(toText(args[0]), toText(args[1]));
      else return onHandler(m, args);
    });
    vm.native("DelEventHandler", (m, args) => {
      if (this.depth > 0 || !offHandler) this.off(toText(args[0]), toText(args[1]));
      else return offHandler(m, args);
    });
    vm.native("GetEventData", (m, args) => {
      if (this.depth > 0 || !eventData) return this.data.shift() ?? "";
      return eventData(m, args);
    });
    vm.native("PostEvent", (m, args) => {
      const [name, delay, , ...data] = args;
      if (screen?.takesPost(toText(name), data)) return;
      if (!ours(toText(name)) && post) return post(m, args);
      this.post(toText(name), toNumber(delay) / 1000, data);
    });
    vm.native("Event", (m, args) => {
      if (!ours(toText(args[0])) && event) return event(m, args);
      const [name, , ...data] = args;
      this.fire(toText(name), data);
    });
  }

  /** For a new game: what the scripts set up in the last one goes. `#event_handler` is part of the scripts and stays. */
  clear(): void {
    this.handlers.clear();
    this.posted = [];
  }

  /** For a loaded game: what was on its way belongs to the game being left. The handlers are the scripts' and stay. */
  clearPosted(): void {
    this.posted = [];
  }

  on(event: string, fn: string): void {
    const key = event.toLowerCase();
    const list = this.handlers.get(key) ?? [];
    if (!list.some((h) => h.toLowerCase() === fn.toLowerCase())) this.handlers.set(key, [...list, fn]);
  }

  off(event: string, fn: string): void {
    const key = event.toLowerCase();
    this.handlers.set(key, (this.handlers.get(key) ?? []).filter((h) => h.toLowerCase() !== fn.toLowerCase()));
  }

  post(event: string, seconds: number, data: Value[] = []): void {
    this.posted.push({ event, left: seconds, data });
  }

  fire(event: string, data: Value[] = []): void {
    const key = event.toLowerCase();
    const permanent = this.vm.eventHandlers.filter((h) => (this.vm.defines.get(h.event.toLowerCase()) ?? h.event).toString().toLowerCase() === key);
    const held = this.data;
    for (const fn of [...permanent.map((h) => h.handler), ...(this.handlers.get(key) ?? [])]) {
      this.data = [...data];
      this.run(fn);
    }
    this.data = held;
  }

  /** One handler, as the event it waits for would run it: data is what GetEventData gives it. */
  runWith(fn: string, data: Value[]): void {
    const held = this.data;
    this.data = [...data];
    this.run(fn);
    this.data = held;
  }

  update(dt: number): void {
    const due = this.posted.filter((p) => (p.left -= dt) <= 0);
    this.posted = this.posted.filter((p) => p.left > 0);
    for (const p of due) this.fire(p.event, p.data);
  }

  /** Runs world script, in which handlers and events are the world's. */
  run(fn: string, args: Value[] = []): void {
    this.inside(() => {
      try {
        this.vm.entry(fn, args);
      } catch (e) {
        console.warn(`${fn}:`, e); // a quest that goes wrong must not stop the game
        this.vm.globals.set("bquestcheckprocess", 0); // or QuestsCheck would think it is still running, for ever
      }
    });
  }

  inside(work: () => void): void {
    this.depth++;
    try {
      work();
    } finally {
      this.depth--;
    }
  }
}

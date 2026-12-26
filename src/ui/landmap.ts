import { islandKey, onPicture, type LandMapState, type MapDoor, type MapFriend, type MapIndex, type MapPicture } from "../engine/landmap";

/**
 * The map on M: the location from above, with the player, every door, and the way the story goes. Click a door to see
 * the map behind it; right click anywhere zooms out, from a room to its street, the island and the world. The world goes on meanwhile, and the player can walk with it open.
 */

export interface MapSource {
  state(): LandMapState | null;
  name(id: string): string;
  doors(id: string): MapDoor[];
  /** The doors to take from a place for the current objective. */
  route(id: string): MapDoor[];
  /** The map one step out, or null on the world's. */
  parent(id: string): string | null;
  /** On an island's or the world's map, the mark the player is behind. */
  here(id: string): string | null;
  /** The other players, where this map can show them. */
  friends(id: string): MapFriend[];
}

const REFRESH_MS = 400;
/** Two locators of one door (the way out and the way in) closer than this part of the map are drawn once. */
const SAME_DOOR = 0.12;

const STYLE = `
  #landmap { position: fixed; inset: 0; z-index: 20; display: flex; gap: 14px; align-items: stretch; justify-content: center; padding: 4vh 3vw; box-sizing: border-box; background: #000a; user-select: none; }
  #landmap[hidden] { display: none; }
  #landmap .frame { background: #14100b; border: 2px solid #8a6b35; box-shadow: 0 0 0 1px #000, 0 0 30px #000; }
  #landmap .left { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  #landmap .title { padding: 8px 14px; font-size: 22px; color: #f0d796; border-bottom: 1px solid #8a6b35; display: flex; justify-content: space-between; align-items: baseline; }
  #landmap .title small { font-size: 13px; color: #b7a378; }
  #landmap .room { position: relative; flex: 1; min-height: 0; overflow: hidden; }
  #landmap .sheet { position: absolute; background-size: 100% 100%; }
  #landmap .door, #landmap .goal, #landmap .you { position: absolute; width: 0; height: 0; }
  #landmap .dot { position: absolute; left: -7px; top: -7px; width: 10px; height: 10px; border-radius: 50%; border: 2px solid #1b1307; background: #e9d9ae; box-shadow: 0 0 4px #000; }
  #landmap .door.place { cursor: pointer; }
  #landmap .door.sea .dot { background: #6fb7d6; }
  #landmap .door.shut { opacity: 0.55; }
  #landmap .door.shut .dot { background: #8d4a3c; }
  #landmap .area { position: absolute; transform: translate(-50%, -50%); border-radius: 50%; }
  #landmap .door:hover .area { background: radial-gradient(#ffe9a840, #ffe9a800 70%); }
  #landmap .door.here .dot { background: #4fd1ff; box-shadow: 0 0 0 4px #4fd1ff66, 0 0 8px #000; }
  #landmap .label { position: absolute; white-space: nowrap; font-size: 14px; color: #fff3d0; text-shadow: 0 0 3px #000, 0 0 3px #000, 0 1px 2px #000; }
  #landmap .label.crowded { visibility: hidden; }
  #landmap .door:hover { z-index: 5; opacity: 1; }
  #landmap .door:hover .label { visibility: visible; color: #fff; background: #14100be0; padding: 0 5px; }
  #landmap .next .label { color: #ffd84a; font-weight: bold; }
  #landmap .next, #landmap .goal { z-index: 3; }
  #landmap .mark { position: absolute; left: -11px; bottom: 6px; width: 22px; text-align: center; font: bold 32px/1 Georgia, serif; color: #ffd21f; text-shadow: 0 0 2px #000, 0 0 3px #000, 0 2px 3px #000; animation: landmap-bob 1.1s ease-in-out infinite; }
  @keyframes landmap-bob { 50% { transform: translateY(-5px); } }
  #landmap .you { z-index: 4; pointer-events: none; }
  #landmap .you svg { position: absolute; left: -13px; top: -13px; width: 26px; height: 26px; filter: drop-shadow(0 0 2px #000); }
  #landmap .friend { position: absolute; width: 0; height: 0; z-index: 4; pointer-events: none; }
  #landmap .friend svg { position: absolute; left: -12px; top: -12px; width: 24px; height: 24px; filter: drop-shadow(0 0 2px #000); }
  #landmap .friend .ring { position: absolute; left: -11px; top: -11px; width: 18px; height: 18px; border-radius: 50%; border: 2px solid; box-shadow: 0 0 4px #000; }
  #landmap .friend b { position: absolute; bottom: 13px; left: 0; transform: translateX(-50%); white-space: nowrap; font-size: 14px; color: #fff; text-shadow: 0 0 3px #000, 0 0 3px #000, 0 1px 2px #000; }
  #landmap .crew { margin-top: 18px; padding-top: 12px; border-top: 1px solid #8a6b3588; font-size: 15px; line-height: 1.5; }
  #landmap .crew:empty { display: none; }
  #landmap .crew i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 8px; }
  #landmap .right { width: clamp(200px, 21vw, 300px); padding: 16px 18px; box-sizing: border-box; align-self: flex-start; }
  #landmap .right h2 { margin: 0 0 10px; font-size: 18px; font-weight: normal; color: #f0d796; }
  #landmap .right p { margin: 0; font-size: 18px; line-height: 1.4; }
  #landmap .right .way { margin-top: 12px; font-size: 15px; color: #ffd84a; }
  #landmap .none { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #b7a378; font-size: 17px; }
`;

function element(parent: HTMLElement, className: string, tag = "div"): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  parent.appendChild(e);
  return e;
}

export class LandMapView {
  private readonly root = document.createElement("div");
  private readonly title: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly room: HTMLElement;
  private readonly task: HTMLElement;
  private readonly way: HTMLElement;
  private readonly crew: HTMLElement;
  private mates = new Map<string, HTMLElement>();
  private sheet: HTMLElement | null = null;
  private you: HTMLElement | null = null;
  private goal: HTMLElement | null = null;
  private index: MapIndex | null = null;
  private loading: Promise<void> | null = null;
  /** The map being looked at, or null for the one the player is on. */
  private shown: string | null = null;
  private at = "";
  private drawn = "";
  private checked = 0;

  constructor(private readonly source: MapSource, onClose: () => void) {
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.appendChild(style);
    this.root.id = "landmap";
    this.root.hidden = true;
    const left = element(this.root, "left frame");
    const bar = element(left, "title");
    this.title = element(bar, "", "span");
    this.hint = element(bar, "", "small");
    this.room = element(left, "room");
    const right = element(this.root, "right frame");
    element(right, "", "h2").textContent = "Next task";
    this.task = element(right, "task", "p");
    this.way = element(right, "way", "p");
    this.crew = element(right, "crew");
    document.body.appendChild(this.root);
    this.root.addEventListener("click", (e) => e.target === this.root && onClose());
    this.root.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const out = this.source.parent(this.shown ?? this.at);
      if (out) this.look(out);
    });
    addEventListener("resize", () => (this.drawn = ""));
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  show(): void {
    this.shown = null;
    this.drawn = "";
    this.root.hidden = false;
    this.loading ??= fetch("/maps/index.json")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((index: MapIndex | null) => {
        this.index = index;
        this.drawn = "";
        if (!index) this.loading = null; // they may have been made by the next time it opens
      });
  }

  private look(id: string): void {
    this.shown = id.toLowerCase() === this.at.toLowerCase() ? null : id;
    this.drawn = "";
  }

  close(): void {
    this.root.hidden = true;
  }

  /** Once a frame while it is open. */
  update(now: number): void {
    const state = this.source.state();
    if (!state) return; // between two places: the last map stays up
    if (state.id !== this.at) {
      this.at = state.id;
      this.shown = null;
    }
    const id = this.shown ?? state.id;
    const picture = this.index?.pictures[this.index.locations[id.toLowerCase()] ?? ""] ?? null;
    if (now - this.checked > REFRESH_MS || !this.drawn) {
      this.checked = now;
      const doors = this.source.doors(id);
      const route = this.source.route(id);
      const behind = this.source.here(id);
      const looks = JSON.stringify([id, doors, route, behind, state.objective, !!picture]);
      if (looks !== this.drawn) {
        this.draw(id, picture, doors, route, behind, state);
        this.drawn = looks;
      }
    }
    this.drawFriends(this.source.friends(id), picture);
    const here = id === state.id;
    if (this.you) {
      this.you.hidden = !here;
      this.put(this.you, picture!, state.x, state.z);
      this.you.style.transform = `rotate(${state.yaw}rad)`; // both turn clockwise from the top of the map
    }
    if (this.goal) {
      this.goal.hidden = !here || !state.goal;
      if (state.goal) this.put(this.goal, picture!, state.goal.x, state.goal.z);
    }
  }

  /** The other players in their colours: an arrow where they stand, or a ring at the mark they are behind. And where each is, in words. */
  private drawFriends(friends: MapFriend[], picture: MapPicture | null): void {
    const { sheet } = this;
    const words = friends.map((f) => `${f.name}: ${f.where}`).join("\n");
    if (this.crew.dataset.words !== words) {
      this.crew.dataset.words = words;
      this.crew.replaceChildren(...friends.map(({ name, colour, where }) => {
        const row = document.createElement("div");
        element(row, "", "i").style.background = colour;
        row.append(`${name}: ${where}`);
        return row;
      }));
    }
    const shown = new Set<string>();
    const behind = new Map<string, number>();
    for (const f of friends) {
      const door = f.door && picture?.doors[f.door.toLowerCase()];
      const at = f.spot ?? (door ? { x: door[0], z: door[1], yaw: 0 } : null);
      if (!at || !sheet || !picture) continue;
      const key = `${f.name}|${f.spot ? "at" : "behind"}`;
      shown.add(key);
      let e = this.mates.get(key);
      if (!e?.isConnected) {
        e = element(sheet, "friend");
        if (f.spot) e.innerHTML = '<svg viewBox="0 0 26 26"><path d="M13 1 L22 24 L13 18 L4 24 Z" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
        else element(e, "ring").style.borderColor = f.colour;
        e.querySelector("path")?.setAttribute("fill", f.colour);
        element(e, "", "b").textContent = f.name;
        this.mates.set(key, e);
      }
      this.put(e, picture, at.x, at.z);
      const arrow = e.querySelector("svg");
      if (arrow) arrow.style.transform = `rotate(${at.yaw}rad)`;
      // Several behind one door: their names over each other.
      const n = f.spot ? 0 : behind.get(f.door!) ?? 0;
      if (!f.spot) behind.set(f.door!, n + 1);
      e.querySelector("b")!.style.marginBottom = `${n * 15}px`;
    }
    for (const [key, e] of this.mates) {
      if (shown.has(key)) continue;
      e.remove();
      this.mates.delete(key);
    }
  }

  private put(e: HTMLElement, picture: MapPicture, x: number, z: number): void {
    const { u, v } = onPicture(picture, x, z);
    e.style.left = `${Math.max(0.015, Math.min(0.985, u)) * 100}%`;
    e.style.top = `${Math.max(0.015, Math.min(0.985, v)) * 100}%`;
  }

  private draw(id: string, picture: MapPicture | null, doors: MapDoor[], route: MapDoor[], behind: string | null, state: LandMapState): void {
    const here = id === state.id;
    this.title.textContent = this.source.name(id);
    this.hint.textContent = `Click to zoom in${this.source.parent(id) ? " · Right click to zoom out" : ""} · M closes`;
    this.task.textContent = state.objective.text;
    const next = here ? route[0] : undefined;
    this.way.textContent = next ? `Next: ${next.label}` : "";
    this.room.replaceChildren();
    this.sheet = this.you = this.goal = null;
    if (!picture) {
      element(this.room, "none").textContent = !this.loading || this.index ? "No picture of this place. Make them with: npm run maps" : "";
      return;
    }
    const sheet = (this.sheet = element(this.room, "sheet"));
    const fit = Math.min(this.room.clientWidth / picture.width, this.room.clientHeight / picture.depth);
    Object.assign(sheet.style, {
      width: `${picture.width * fit}px`,
      height: `${picture.depth * fit}px`,
      left: `${(this.room.clientWidth - picture.width * fit) / 2}px`,
      top: `${(this.room.clientHeight - picture.depth * fit) / 2}px`,
      backgroundImage: `url("/maps/${picture.file}")`,
    });

    const wanted = new Set(route.map((d) => d.name));
    // The way on first, then places with a name of their own, then the many houses: the first labels get the room.
    const rank = (d: MapDoor) => (wanted.has(d.name) || d.name === behind ? 0 : /^house$/i.test(d.label) ? 3 : d.open ? 1 : 2);
    const placed: { go: string; u: number; v: number }[] = [];
    const tags: { label: HTMLElement; x: number; y: number }[] = [];
    for (const door of [...doors].sort((a, b) => rank(a) - rank(b))) {
      const spot = picture.doors[door.name.toLowerCase()];
      if (!spot) continue;
      const { u, v } = onPicture(picture, spot[0], spot[1]);
      if (placed.some((p) => p.go === door.go && Math.hypot(p.u - u, p.v - v) < SAME_DOOR)) continue;
      placed.push({ go: door.go, u, v });
      const e = element(sheet, `door place${door.sea ? " sea" : ""}${door.open ? "" : " shut"}${wanted.has(door.name) ? " next" : ""}${door.name === behind ? " here" : ""}`);
      this.put(e, picture, spot[0], spot[1]);
      if (door.radius) {
        const area = element(e, "area");
        area.style.width = area.style.height = `${2 * door.radius * fit}px`;
      }
      element(e, "dot");
      if (wanted.has(door.name)) element(e, "mark").textContent = "!";
      const label = element(e, "label");
      label.textContent = door.open ? door.label : `${door.label} (closed)`;
      e.addEventListener("click", () => this.look(door.sea ? islandKey(door.go) : door.go));
      tags.push({ label, x: e.offsetLeft, y: e.offsetTop });
    }
    // Under its dot, or above or beside it, wherever it lies over nothing else; with no room it waits to be pointed at.
    const taken = tags.map(({ x, y }) => ({ x: x - 7, y: y - 7, w: 14, h: 14 }));
    for (const { label, x, y } of tags) {
      const w = label.offsetWidth;
      const h = label.offsetHeight;
      const middle = Math.max(2, Math.min(sheet.clientWidth - w - 2, x - w / 2));
      const spots = [[middle, y + 8], [middle, y - 8 - h], [x + 11, y - h / 2], [x - 11 - w, y - h / 2]].map(([left, top]) => ({ x: left, y: top, w, h }));
      const inside = spots.filter((b) => b.x >= 0 && b.y >= 0 && b.x + w <= sheet.clientWidth && b.y + h <= sheet.clientHeight);
      const free = inside.find((b) => !taken.some((o) => b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h));
      const box = free ?? inside[0] ?? spots[0];
      label.style.left = `${box.x - x}px`;
      label.style.top = `${box.y - y}px`;
      if (free) taken.push(box);
      else label.classList.add("crowded");
    }
    this.goal = element(sheet, "goal");
    element(this.goal, "mark").textContent = "!";
    this.you = element(sheet, "you");
    this.you.innerHTML = '<svg viewBox="0 0 26 26"><path d="M13 1 L22 24 L13 18 L4 24 Z" fill="#4fd1ff" stroke="#06222e" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  }
}

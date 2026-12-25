import type { Game } from "../engine/game";
import { bringCaptain, hasCaptain, keepCaptain } from "./captain";
import { Link } from "./link";
import { FIELDS, readRules, type Rules } from "./rules";
import { Together } from "./together";

const STYLE = `
#together { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: #000b; z-index: 5; font-size: 17px; }
#together[hidden] { display: none; }
#together .sheet { width: min(620px, 92vw); max-height: 88vh; overflow: auto; background: #101c33; border: 2px solid #a8803a; border-radius: 4px; padding: 20px 26px; box-sizing: border-box; }
#together h1 { font-size: 26px; font-weight: normal; margin: 0 0 4px; color: #e9c46a; }
#together h2 { font-size: 18px; font-weight: normal; margin: 18px 0 8px; color: #e9c46a; }
#together p { margin: 4px 0 12px; color: #c9bfa5; }
#together button { font: inherit; color: #f2e6c9; background: #24365c; border: 1px solid #a8803a; border-radius: 3px; padding: 7px 16px; cursor: pointer; }
#together button:hover:not(:disabled), #together button:focus-visible { background: #34508a; outline: none; }
#together button:disabled { opacity: 0.45; cursor: default; }
#together input[type=text], #together input[type=number] { font: inherit; color: #f2e6c9; background: #0a1222; border: 1px solid #56688f; border-radius: 3px; padding: 6px 9px; }
#together input[type=number] { width: 74px; }
#together input[type=checkbox] { width: 19px; height: 19px; accent-color: #a8803a; }
#together .row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 7px 0; border-bottom: 1px solid #ffffff14; }
#together .row small { display: block; color: #a99f88; font-size: 14px; }
#together .foot { display: flex; gap: 10px; margin-top: 18px; flex-wrap: wrap; }
#together .dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 9px; }
#together-heard { position: fixed; left: 50%; bottom: 7vh; transform: translateX(-50%); width: min(720px, 80vw); padding: 10px 18px; box-sizing: border-box; background: #0a1222c8; border-left: 3px solid #a8803a; color: #f2e6c9; font-size: 17px; line-height: 1.4; pointer-events: none; }
#together-heard[hidden] { display: none; }
#together-heard b { color: #e9c46a; font-weight: normal; }
#together .word { color: #ffb397; min-height: 1.3em; margin-top: 10px; }
`;

const DOTS = { red: "#cd2d2d", blue: "#3255d7", green: "#32a54b", purple: "#913cc3" } as const;
const NAME_KEY = "potc.player";
const KEEP_MS = 10000;

type Child = Node | string | false | null | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, set: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), set);
  node.append(...children.filter((c): c is Node | string => !!c));
  return node;
}

/** The lobbies: a list to join from, a form for the rules, and who is in. F3 brings it up, and Esc or Back puts it away. */
export class TogetherPanel {
  readonly link = new Link();
  private readonly root = el("div", { id: "together", hidden: true });
  private readonly heard = el("div", { id: "together-heard", hidden: true });
  private view: "list" | "rules" | "lobby" = "list";
  private draft: Rules | null = null;
  private lobbyName = "";
  private word = "";
  private busy = false;
  private coop: Together | null = null;

  constructor(
    private readonly game: Game,
    /** The page's own part of beginning to play: the menu and the overlay away, the mouse taken when this is put away. */
    private readonly page: { release: () => void; resume: () => void; playing: () => boolean; begun: () => void },
  ) {
    document.head.append(el("style", { textContent: STYLE }));
    document.body.append(this.root, this.heard);
    this.root.addEventListener("keydown", (e) => {
      e.stopPropagation(); // what is typed here is not for the game
      if (e.code === "Escape" || e.code === "F3") this.hide();
    });
    document.addEventListener("visibilitychange", () => this.coop?.away(document.hidden));
    setInterval(() => this.keep(), KEEP_MS);
    addEventListener("pagehide", () => this.keep());
    this.link.onChange = () => this.draw();
    this.link.onRefused = (why) => this.say(why);
    this.link.onGone = () => {
      this.coop?.stop();
      this.coop = null;
      this.view = "list";
      this.game.showMessage("The lobby server is gone. You play on alone.");
      this.say("The lobby server is gone.");
    };
    this.link.onJoined = (m) => {
      if (m.host === this.link.id && !m.ready) return void this.begin(null);
      if (m.ready) return void this.begin(m.story);
      this.say("Waiting for the host's game...");
      this.waiting = true;
    };
  }

  private waiting = false;
  /** Whether the captain kept from the last time comes along. */
  private bring = true;

  get open(): boolean {
    return !this.root.hidden;
  }

  async show(): Promise<void> {
    this.root.hidden = false;
    this.page.release();
    this.draw();
    if (!this.link.open && !(await this.link.connect())) this.say("No lobby server here. Start one with: npm run together, and open the address it prints.");
    this.draw();
  }

  hide(): void {
    if (this.busy || !this.page.playing()) return;
    this.root.hidden = true;
    this.page.resume();
  }

  private say(word: string): void {
    this.word = word;
    this.draw();
  }

  get playerName(): string {
    return localStorage.getItem(NAME_KEY) ?? "";
  }

  create(name: string, rules: Rules | null = null): void {
    this.link.say({ t: "create", name, player: this.playerName, rules: rules ?? this.link.usual });
  }

  joinLobby(id: string): void {
    this.link.say({ t: "join", lobby: id, player: this.playerName });
  }

  /** From here on the game is played with the others: the host's as it stands, or that of the lobby that was joined. */
  private async begin(story: Record<string, string> | null): Promise<void> {
    this.busy = true;
    this.view = "lobby";
    this.say("Getting the game ready...");
    try {
      const { game, link } = this;
      const fresh = !story && !this.page.playing();
      if (story || fresh) await game.newGame(false);
      if (fresh || (!story && game.location?.id === "Tutorial_Deck")) await game.skipTutorial();
      this.page.begun();
      this.coop = new Together(game, link);
      this.coop.onQuit = () => this.left();
      this.coop.onHeard = (speaker, text) => {
        this.heard.hidden = !text;
        this.heard.replaceChildren(el("b", { textContent: speaker ? `${speaker}: ` : "" }), text);
      };
      if (story) {
        this.coop.adopt(story);
        game.coop = this.coop;
        await game.joinIn(() => this.bring && bringCaptain(game, this.playerName));
      } else {
        game.coop = this.coop;
        this.coop.open();
      }
      await game.setShirt(link.me?.colour ?? "red");
      this.say("");
    } catch (e) {
      console.error(e);
      this.say(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy = false;
      this.draw();
    }
  }

  private leave(): void {
    this.keep();
    this.coop?.stop();
    this.left();
  }

  private keep(): void {
    if (this.coop && !this.busy && !this.game.loading) keepCaptain(this.game, this.playerName);
  }

  private left(): void {
    this.coop = null;
    void this.game.setShirt(null);
    this.link.say({ t: "leave" });
    this.view = "list";
    this.draw();
  }

  private draw(): void {
    if (this.waiting && this.link.lobby && Object.keys(this.link.owners).length) this.waiting = false;
    if (this.root.hidden) return;
    // Typing goes on where it was.
    const typed = document.activeElement instanceof HTMLInputElement && this.root.contains(document.activeElement) ? document.activeElement.name : "";
    const sheet = this.link.lobby ? this.lobbySheet() : this.view === "rules" ? this.rulesSheet() : this.listSheet();
    sheet.append(el("div", { className: "word", textContent: this.word }));
    sheet.setAttribute("role", "dialog");
    this.root.replaceChildren(sheet);
    const field = typed && this.root.querySelector<HTMLInputElement>(`input[name="${typed}"]`);
    if (field) field.focus();
  }

  private listSheet(): HTMLElement {
    const { link } = this;
    const name = el("input", { type: "text", name: "player", value: this.playerName, maxLength: 24, placeholder: "Your name" });
    name.oninput = () => localStorage.setItem(NAME_KEY, name.value);
    const bring = el("input", { type: "checkbox", name: "bring", checked: this.bring });
    bring.onchange = () => (this.bring = bring.checked);
    const kept = hasCaptain(this.playerName) && el("label", { className: "row" }, el("div", {}, "Bring your captain along", el("small", { textContent: "Ship, money, things and skills from the last lobby you played in." })), bring);
    const rows = link.lobbies.map((l) => {
      const join = el("button", { textContent: "Join", disabled: l.players >= l.max });
      join.onclick = () => this.joinLobby(l.id);
      return el("div", { className: "row" }, el("div", {}, l.name, el("small", { textContent: `${l.players} of ${l.max} players` })), join);
    });
    const make = el("button", { textContent: "Open a lobby", disabled: !link.open });
    make.onclick = () => {
      this.draft = { ...link.usual };
      this.lobbyName = `${this.playerName || "Captain"}'s crew`;
      this.view = "rules";
      this.say("");
    };
    const back = el("button", { textContent: "Back" });
    back.onclick = () => this.hide();
    return el("div", { className: "sheet" }, el("h1", { textContent: "Play together" }), el("p", { textContent: "Up to four players share one story." }), name, kept,
      el("h2", { textContent: "Lobbies" }), ...(rows.length ? rows : [el("p", { textContent: link.open ? "None yet. Open one, and the others see it here." : "Not connected." })]),
      el("div", { className: "foot" }, make, this.page.playing() && back));
  }

  private rulesSheet(): HTMLElement {
    const rules = this.draft!;
    const name = el("input", { type: "text", name: "lobby", value: this.lobbyName, maxLength: 24 });
    name.oninput = () => (this.lobbyName = name.value);
    const go = el("button", { textContent: this.page.playing() ? "Open with this game" : "Open with a new game" });
    go.onclick = () => this.create(this.lobbyName, readRules(rules));
    const back = el("button", { textContent: "Back" });
    back.onclick = () => {
      this.view = "list";
      this.draw();
    };
    return el("div", { className: "sheet" }, el("h1", { textContent: "Open a lobby" }), name, el("h2", { textContent: "Rules" }), ...this.fields(rules, () => {}), el("div", { className: "foot" }, go, back));
  }

  private fields(rules: Rules, changed: () => void, fixed = false): HTMLElement[] {
    return FIELDS.map((field) => {
      const input = el("input", { name: field.key, disabled: fixed });
      if (field.kind === "yes") {
        input.type = "checkbox";
        input.checked = !!rules[field.key];
      } else {
        input.type = "number";
        Object.assign(input, { min: String(field.min), max: String(field.max), step: String(field.step), value: String(rules[field.key]) });
      }
      input.onchange = () => {
        (rules as unknown as Record<string, unknown>)[field.key] = field.kind === "yes" ? input.checked : Number(input.value);
        changed();
      };
      return el("label", { className: "row" }, el("div", {}, field.label, el("small", { textContent: field.help })), el("div", {}, input, field.kind === "number" && field.unit ? ` ${field.unit}` : ""));
    });
  }

  private lobbySheet(): HTMLElement {
    const { link } = this;
    const host = link.host === link.id;
    const rules = { ...link.rules };
    const rows = link.players.map((p) => {
      const dot = el("span", { className: "dot" });
      dot.style.background = DOTS[p.colour];
      return el("div", { className: "row" }, el("div", {}, dot, p.name, p.id === link.id && " (you)", p.id === link.host && " - host"),
        el("small", { textContent: p.place === "map" ? "On the map" : p.place.startsWith("sea:") ? "At sea" : p.place ? this.game.placeName(p.place) : "On the way" }));
    });
    const play = el("button", { textContent: "Play", disabled: this.busy });
    play.onclick = () => this.hide();
    const leave = el("button", { textContent: "Leave the lobby", disabled: this.busy });
    leave.onclick = () => this.leave();
    return el("div", { className: "sheet" }, el("h1", { textContent: link.lobby!.name }), ...rows, el("div", { className: "foot" }, play, leave),
      el("h2", { textContent: host ? "Rules" : "Rules, set by the host" }), ...this.fields(rules, () => link.say({ t: "rules", rules }), !host));
  }
}

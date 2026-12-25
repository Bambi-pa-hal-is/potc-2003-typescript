/**
 * The browser port's end of the side-by-side test (tools/sidebyside.ts). Only offered with ?sbs on localhost.
 *
 * `window.sbs` speaks the same small command language as the original game's harness (src/scripts/harness.c in the
 * patch repository): state, teleport within the loaded location, use a door, talk, choose an answer, save. The test
 * program drives both games with the same commands and compares what they report.
 */

import type { ReloadLink } from "../engine/locations";
import { doorOpen, location as scriptLocation } from "../engine/story";
import { startTutorial } from "./walkthrough";
import { GameplayRandom } from "./ai-random";
import { toNumber, type Obj, type Value } from "../script/vm";

// Reaches into the game as the other dev tools do: through its own fields, not a public API.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const lc = (s: unknown) => String(s ?? "").toLowerCase();
const round = (n: number) => Math.round(n * 100) / 100;

export interface SbsState {
  loc: string;
  /** Frames' worth of seconds since the location finished loading is not known here; `busy` says a load or fade runs. */
  busy: boolean;
  sea: boolean;
  map: boolean;
  money: number;
  /** The clock, in hours. */
  hour: number;
  mainLine: string;
  pos: [number, number, number] | null;
  dlg: boolean;
  /** The player's chr_ai.type: "actor" while a scene has taken them over (walked to someone, made to follow). */
  ptype: string;
  speaker?: string;
  /** Where the speaker stands, while a talk is on. */
  spos?: [number, number, number] | null;
  text?: string;
  links?: string[];
  /** id@x,z of everyone alive in the location. */
  people: string[];
  /** name>go of every reload locator. */
  reloads: string[];
  /** The player's facing (the original's ay: forward is sin, cos) and the camera's, in radians. */
  ay: number | null;
  camYaw: number | null;
  /** Load holds are on / the game is held after a load, waiting for the test to release it. */
  hold: boolean;
  held: boolean;
  /** The menu would let the player save now, and no conversation or scene has them: a checkpoint can be taken. */
  canSave: boolean;
}

export function installSbs(g: G): void {
  // A test run is driven from outside: nobody has to click for the mouse, so the prompt never shows.
  const hide = document.createElement("style");
  hide.textContent = "#overlay{display:none!important}";
  document.head.appendChild(hide);
  g.onVideo = null; // movies would hold a reload; the walk tool skips them too
  // Without the mouse locked the port reads it as Esc and opens its menu: keep it shut during a test.
  setInterval(() => {
    if (g.shops?.ui?.open && !g.shops.saveRequest) g.shops.ui.close();
  }, 400);
  document.title = "SBS Port"; // the test finds this window by its title
  (globalThis as { potcTrace?: boolean }).potcTrace = true; // the scripts' Trace lines, for tools/sbs to keep
  const session = () => g.session;
  const personById = (id: string) =>
    g.people.find((p: G) => lc(p.def.id) === lc(id) || lc(p.sheet?.get("id")) === lc(id));

  const spot = (at?: { x: number; y: number; z: number }): [number, number, number] | null => (at ? [round(at.x), round(at.y), round(at.z)] : null);

  const state = (): SbsState => {
    const player = g.player;
    const dlg = g.status.dialog;
    const people: string[] = (g.people as G[])
      .filter((p) => !p.dead)
      .map((p) => `${p.def.id}@${Math.trunc(p.pos.x)},${Math.trunc(p.pos.z)},${Math.trunc(p.pos.y)}`);
    return {
      loc: g.location?.id ?? "",
      busy: !!(g.loading || g.fade),
      sea: !!g.helm,
      map: !!g.mapShip,
      money: Number(session().player.get("money") ?? 0),
      hour: g.mapDate.hour + g.mapDate.minute / 60,
      mainLine: String(session().player.get("quest.main_line") ?? "").replace(/^0$/, ""),
      pos: g.mesh && player?.pos ? [round(player.pos.x), round(player.pos.y), round(player.pos.z)] : null,
      dlg: !!dlg,
      ptype: String(session().player.get("chr_ai.type") ?? ""),
      speaker: dlg?.speaker,
      spos: dlg ? spot(g.speaker?.pos ?? player?.pos) : null,
      text: dlg?.text,
      links: dlg?.links.map((l: { text: string }) => l.text),
      people,
      reloads: ((g.location?.reloads ?? []) as ReloadLink[]).map((r) => `${r.name}>${r.go}${doorOpen(g.session, g.location.id, r.name) ? "" : "!closed"}`),
      ay: g.mesh && player ? round(player.bodyYaw) : null,
      camYaw: g.mesh && player ? round(player.viewYaw) : null,
      hold: holdLoads,
      held,
      canSave: !!g.canSave && !dlg && !g.fade && String(session().player.get("chr_ai.type") ?? "") !== "actor",
    };
  };

  /** Every location's doors, for the planner. Port locations are the original's, converted. */
  const graph = (): Record<string, { name: string; go: string; emerge: string }[]> => {
    const out: Record<string, { name: string; go: string; emerge: string }[]> = {};
    for (const def of g.table.values() as Iterable<{ id: string; reloads: ReloadLink[] }>) {
      out[def.id] = def.reloads.map((r) => ({ name: r.name, go: r.go, emerge: r.emerge }));
    }
    return out;
  };

  const islands = (): string[] => {
    const set = new Set<string>();
    for (const links of Object.values(graph())) for (const l of links) if (g.shops?.island(l.go)) set.add(l.go);
    return [...set];
  };

  const settle = async (ms = 20000) => {
    const end = performance.now() + ms;
    await wait(250);
    while (performance.now() < end && (g.loading || g.fade)) await wait(100);
    await wait(300);
  };

  const place = (group: string, locator: string): boolean => {
    const spot = g.findLocator(group, locator);
    if (!spot || !g.mesh) return false;
    g.player.place(g.mesh, { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }, Math.atan2(spot.matrix[8], spot.matrix[10]));
    return true;
  };

  const godOn = () => {
    if (!g.godMode) g.toggleGodMode();
    g.maxGold();
  };

  // No ships are met on the map: a test run is not a voyage to survive (the original's switch is worldmapencountersoff).
  g.generator.update = () => null;

  // While the test is paused the port stops simulating, so nobody walks on in one game while the other stands still.
  let frozen = false;
  let watch = "";
  let heading = 0;
  const watchLabel = document.createElement("div");
  watchLabel.style.cssText = "position:fixed;top:10px;right:10px;z-index:10000;background:#101820dc;color:white;padding:8px 12px;font:15px system-ui;pointer-events:none;border-radius:4px";
  const frame = g.frame.bind(g);
  g.frame = (dt: number) => {
    if (watch && !frozen && !g.loading && g.mesh) {
      const target = personById(watch);
      if (target && !target.dead) {
        const { x, y, z } = target.pos;
        for (let attempt = 0; attempt < 8; attempt++) {
          const back = 3.2 - 0.6 * Math.floor(attempt / 2);
          const side = attempt % 2 ? -1.15 : 1.15;
          const at = { x: x - back * Math.sin(heading) + side * Math.cos(heading), y,
            z: z - back * Math.cos(heading) - side * Math.sin(heading) };
          const floor = g.mesh.findNode(at);
          if (floor.node < 0 || Math.abs(floor.y - y) > 1.8) continue;
          g.player.place(g.mesh, at, heading);
          break;
        }
      }
    }
    if (!frozen) frame(dt);
  };
  // Load holds (the original's harness has the same): the moment a location has loaded the port stops, until the test
  // releases it together with the original, so what the load sets going (a scripted walk) starts at once in both.
  let holdLoads = false;
  let held = false;
  const enter = g.enter.bind(g);
  g.enter = async (...a: unknown[]) => {
    await enter(...a);
    if (holdLoads) frozen = held = true;
  };

  const api = {
    state,
    watchnpc(id: string, yaw: number, label: string) {
      watch = id;
      heading = yaw;
      watchLabel.textContent = label;
      if (id) document.body.appendChild(watchLabel);
      else watchLabel.remove();
      return "ok";
    },
    seed(seed: number) {
      if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("seed must be uint32");
      const scripts = new GameplayRandom(seed), movement = new GameplayRandom(seed);
      g.aiRandom = movement.unit;
      g.citizenRoll = scripts.integer;
      g.aiSeeded = true;
      // Keep these streams separate, as ENGINE.exe and Location.dll do.
      session().vm.native("rand", (_: unknown, [n]: Value[]) => scripts.integer(toNumber(n)));
      session().vm.native("frnd", () => Math.fround(scripts.next15() / 32767));
      api.randomState = () => ({ seed, scripts: { state: scripts.state, draws: scripts.draws }, movement: { state: movement.state, draws: movement.draws } });
      return "ok";
    },
    randomState: (): unknown => null,
    quest(name: string) {
      session().vm.entry("CompleteQuestName", [name]);
      return "ok";
    },
    weather(id: string) {
      session().vm.entry("SetNextWeather", [id]);
      return "ok";
    },
    freeze(on: boolean) {
      frozen = on;
      held = false;
      return "ok";
    },
    holdloads(on: boolean) {
      holdLoads = on;
      if (!on && held) frozen = held = false;
      return "ok";
    },
    /** The end of a load hold: both games have loaded the place. */
    release() {
      if (held) frozen = false;
      held = false;
      return "ok";
    },
    /** The clock to a time of day, as the original's Environment.time. */
    settime(hours: number) {
      g.mapDate.hour = Math.floor(hours);
      g.mapDate.minute = (hours - Math.floor(hours)) * 60;
      g.pushDate();
      return "ok";
    },
    graph,
    islands,
    /** Invulnerable with all the gold, kept up until switched off. */
    god(on: boolean) {
      clearInterval((api as { timer?: number }).timer);
      if (on) {
        godOn();
        (api as { timer?: number }).timer = window.setInterval(() => {
          if (!g.godMode) g.toggleGodMode();
          if (Number(session().player.get("money")) < 5_000_000) g.maxGold();
        }, 1000);
      } else if (g.godMode) g.toggleGodMode();
      return "ok";
    },
    async newgame() {
      g.onVideo = null; // set up by main.ts after this module loads
      await g.newGame();
      await settle(60000);
      // The original's test copy skips the tutorial (the patch's new game); this is the port's way to the same place.
      await startTutorial(g);
      await settle(60000);
      if (lc(g.location?.id) !== "oxbay_port") {
        // The quest's own reload did not come (the tutorial scene was not far enough on): go to the pier directly.
        await g.enter("Oxbay_port", "reload", "");
        await settle(60000);
      }
      // The patch's skipped tutorial leaves no guide on the pier; the port's end-of-tutorial setup puts Hatcher there.
      const hatcher = personById("Malcolm Hatcher");
      if (hatcher) {
        session().vm.entry("ChangeCharacterAddressGroup", [session().characterAt(session().indexOf("Malcolm Hatcher")), "none", "", ""]);
        await wait(1500); // the location notices the new address by itself
      }
      // The tutorial's own script shuts the port's doors and opens them one by one as Hatcher guides (both_reaction.c,
      // Tut_ReloadPlayerToOxbayTown and Tut_TownOpened). The patch's skipped tutorial leaves them all open.
      for (const door of ["l1", "l2", "l3", "l4"]) scriptLocation(session(), "Oxbay_port")?.set(`reload.${door}.disable`, 0);
      return "ok";
    },
    /** Kills these people (ids), as a won fight ends: the scripts' own LAi_KillCharacter, so death checks run. */
    kill(ids: string[]) {
      const done: string[] = [];
      for (const id of ids) {
        // Who stands here first: two characters can share an id (Oxbay_Street_merchant_1 is in the data twice), and the
        // one to kill is the one in this place, not the first the table lists.
        const sheet = personById(id)?.sheet;
        let i = sheet ? session().characters.indexOf(sheet) : -1;
        if (i < 0) i = session().indexOf(id);
        if (i < 0) continue;
        const who = session().characterAt(i) as Obj;
        if (who.has("chr_ai.hpchecker")) {
          // a duel that ends short of death (LAi_SetCheckMinHP: Gervasio Serrao): beaten to that point
          who.set("chr_ai.hp", 0.5);
          session().vm.entry("LAi_ProcessCheckMinHP", [who]);
        } else session().vm.entry("LAi_KillCharacter", [who]);
        done.push(id);
      }
      return done.join(";") || "none";
    },
    /** The nameless ones (fantoms) at war with the player here: each game made its own, so each ends its own fight. */
    killfantoms() {
      const ids = (g.people as { side: number; dead: boolean; hostile: boolean; def: { id: string } }[])
        .filter((p) => p.side === 2 && p.hostile && !p.dead && /^location fantom character <\d+>$/i.test(p.def.id))
        .map((p) => p.def.id);
      return ids.length ? this.kill(ids) : "none";
    },
    /** A sea battle's end for the story: the captain is killed (LAi_KillCharacter), then the quests are checked. */
    sink(id: string) {
      const i = session().indexOf(id);
      if (i < 0) return "nonpc";
      session().vm.entry("LAi_KillCharacter", [session().characterAt(i)]);
      session().vm.entry("QuestsCheck", []);
      return "ok";
    },
    /** A battle against a fort won: its guns are silenced (Fort_SetAbordageMode), which is what quests wait for. */
    breakfort(id: string) {
      const i = session().indexOf(id);
      if (i < 0) return "nonpc";
      if (!g.helm) return "notsea";
      session().events?.run("Fort_SetAbordageMode", [session().player, session().characterAt(i)]);
      return "ok";
    },
    /** The beaten fort stormed: ashore, as the capture screen's exit does it (the fight inside is not played). */
    landfort(id: string) {
      const i = session().indexOf(id);
      if (i < 0) return "nonpc";
      if (!g.helm) return "notsea";
      session().player.set("from_interface.fortCharacterIdx", i);
      session().events?.run("ReloadAfterFortCapture");
      return "ok";
    },
    /** The item a button waits for (the idol), as E does while the player stands on the button. */
    async useitem() {
      for (let i = 0; i < 20 && !g.nearbyButton; i++) await wait(100);
      if (!g.nearbyButton) return "noitem";
      void g.interact();
      return "ok";
    },
    /** An item a quest lets the player use at sea (the artefact), only if the command menu offers it. */
    seaitem(id: string) {
      if (!g.helm) return "notsea";
      const item = (g.seaMenuState().items as { id: string; quest: string }[]).find((i) => lc(i.id) === lc(id));
      if (!item) return "notoffered";
      void g.carryOut({ kind: "item", quest: item.quest });
      return "ok";
    },
    /** A ship's hull points now. */
    hull(id: string) {
      const e = (g.enemies as { captain: Obj; war: { hp: number } }[]).find((x) => lc(x.captain.get("id")) === lc(id));
      return e ? String(e.war.hp) : "nonpc";
    },
    /** The story is over and the main menu is up. */
    ended: () => !!g.over && !!g.shops?.ui?.open,
    /** Within the loaded location only: stand on a locator. */
    tp(group: string, locator: string) {
      if (g.loading || !g.mesh) return "noloc";
      return place(group, locator) ? "ok" : "nolocator";
    },
    tpnpc(id: string, dx = 1, dz = 0) {
      const p = personById(id);
      if (!p || !g.mesh) return "nonpc";
      // As the original's harness does it (CharacterTurnByChr after the teleport): the player faces them, as one who
      // walked up would, and the camera looks the same way.
      // And as the original's harness picks the spot: on the walk mesh and on the person's own floor; if the spot asked for
      // is not (behind a counter, past a wall), the other directions round them are tried at 1 m, then closer in at 0.6 m.
      const mesh = g.mesh;
      const fits = (x: number, z: number) => {
        const found = mesh.findNode({ x, y: p.pos.y, z });
        return found.node >= 0 && Math.abs(found.y - p.pos.y) < 1.8;
      };
      let at = { x: p.pos.x + dx, y: p.pos.y, z: p.pos.z + dz };
      for (let q = 0; q < 17 && !fits(at.x, at.z); q++) {
        const r = q < 8 ? 1 : 0.6;
        const a = (Math.PI / 4) * (q % 8);
        at = { x: p.pos.x + r * Math.sin(a), y: p.pos.y, z: p.pos.z + r * Math.cos(a) };
      }
      g.player.place(mesh, at, Math.atan2(p.pos.x - at.x, p.pos.z - at.z));
      return "ok";
    },
    /** Uses the door at a reload locator: stands on it, then presses E the way the player would. */
    async door(locator: string) {
      if (g.loading || !g.mesh) return "noloc";
      if (!place("reload", locator)) return "nolocator";
      // An autoreload door is taken the moment the player stands on it, as in the original: that is the door used.
      for (let i = 0; i < 20 && g.nearbyDoor?.name !== locator && !g.loading; i++) await wait(100);
      if (g.loading) return "ok";
      if (g.nearbyDoor?.name !== locator) return `notnear:${g.nearbyDoor?.name ?? "none"}`;
      void g.interact();
      return "ok";
    },
    async talk(id: string, dx = 1, dz = 0) {
      const p = personById(id);
      if (!p) return "nonpc";
      api.tpnpc(id, dx, dz);
      // the original's harness answers the same way when LAi_Character_CanDialog refuses
      if (!g.canTalkTo(p)) return `nodialog:type=${String(p.sheet?.get("chr_ai.type") ?? "")}`;
      await wait(400);
      await g.talk(p);
      await wait(300);
      return g.status.dialog ? "ok" : "nodialog";
    },
    choose(i: number) {
      if (!g.status.dialog) return "nodialogopen";
      if (!g.status.dialog.links[i - 1]) return "nolink";
      g.chooseAnswer(i - 1);
      return "ok";
    },
    /** The sea passage, standing in for the voyage itself: arrives at an island's port the way the mooring does. */
    async sail(port: string, emerge: string) {
      g.moorShip(port);
      g.mapShip = null; // from the map or the sea, the voyage's end is the port
      g.travel = null;
      await g.enter(port, "reload", emerge);
      return "ok";
    },
    /** The sea's own way to the map. */
    async seamap() {
      if (!g.helm) return "notsea";
      await g.enterMap();
      return "ok";
    },
    /**
     * On the map: put the ship on an island's shore ring, on the side it comes from, and go to that island's sea (what
     * the map's action does when the ship is over an island). The ring is 0.6 of the radius round the centre.
     */
    async mapto(island: string) {
      const ship = g.mapShip;
      if (!ship) return "nomap";
      const isl = (g.mapIslands as { id: string; centreX: number; centreZ: number; radius: number }[]).find((i) => lc(i.id) === lc(island));
      if (!isl) return "noisland";
      const dx = ship.x - isl.centreX;
      const dz = ship.z - isl.centreZ;
      const len = Math.hypot(dx, dz) || 1;
      ship.x = isl.centreX + (dx / len) * isl.radius * 0.6;
      ship.z = isl.centreZ + (dz / len) * isl.radius * 0.6;
      for (let i = 0; i < 20 && lc(g.mapIsland?.id) !== lc(island); i++) {
        if (g.shops?.ui?.open) g.shopCommand("B_OK", "click"); // the crew's monthly wages: the map waits for the answer
        await wait(100);
      }
      if (lc(g.mapIsland?.id) !== lc(island)) return `notover:${g.mapIsland?.id ?? "none"}`;
      g.mapMerchant = null; // a ship met on the way does not keep the player from the island
      void g.interact();
      return "ok";
    },
    async save(name: string, describe: string) {
      if (!g.canSave) return "cannotsave";
      await g.saveGame(name, describe);
      const raw = await g.shops.store.read(name);
      return raw ? "ok" : "nosave";
    },
    async saveData(name: string): Promise<string | null> {
      return (await g.shops.store.read(name)) ?? null;
    },
    settle,
  };
  (window as unknown as { sbs: typeof api }).sbs = api;
}

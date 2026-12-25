import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
export const TEST_INSTALL = path.join(ROOT, "test-install");
const TEXTS = path.join(TEST_INSTALL, "RESOURCE", "INI", "TEXTS", "ENGLISH", "harness.txt");
const LOG = path.join(TEST_INSTALL, "compile.log");

export interface OrigState {
  frame: number;
  phase?: string;
  loadAge: number;
  /** Environment.time, in hours. */
  hour: number;
  loc: string;
  sea: boolean;
  map: boolean;
  money: number;
  mainLine: string;
  pos: [number, number, number] | null;
  dlg: boolean;
  /** The player's chr_ai.type: "actor" while a scene has taken them over. */
  ptype: string;
  speaker?: string;
  /** Where the speaker stands, while a talk is on. */
  spos?: [number, number, number] | null;
  node?: string;
  text?: string;
  links?: string[];
  people: string[];
  walkInfo?: string[];
  reloads: string[];
  /** The player's facing (GetCharacterAy), in radians. */
  ay: number | null;
  /** Load holds are on / the game is held after a load (time scale 0), waiting for the test to release it. */
  hold: boolean;
  held: boolean;
  /** The game's own menu would let the player save now (no scene, conversation or boarding has them). */
  canSave: boolean;
  /** Where the ship is moored (location.from_sea): its door out to sea works only there. */
  fromSea?: string;
  /** Who in the place is fighting the player (their target is the player). */
  fight: string[];
  /** On the map: the ship, the island it is over, and every island's place (name@x,z). */
  ship?: [number, number];
  isle?: string;
  islands?: string[];
  /** At sea: this island's landing points and whether one may land there now ("ok", or why not). */
  lands?: { go: string; emerge: string; why: string }[];
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The original game, driven through the script harness: commands in a language file, answers in the trace log. */
export class OriginalGame {
  private proc: ChildProcess | null = null;
  private offset = 0;
  private seq = 1;
  pid = 0;
  last: OrigState | null = null;
  private acks = new Map<number, string>();
  /** Set when the game's process ends: how (exit code / signal), for the test to stop on instead of waiting. */
  closed: string | null = null;

  private checkAlive(): void {
    if (this.closed) throw new Error(`the original game closed by itself (${this.closed}); see test-install/system.log and compile.log`);
  }

  async start(prepareHarness?: (source: string) => string): Promise<void> {
    const running = spawnSync("tasklist", ["/FI", "IMAGENAME eq ENGINE.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" }).stdout;
    if (running.includes("ENGINE.exe")) throw new Error("ENGINE.exe is already running: close the game first.");
    const py = spawnSync("python", [path.join(ROOT, "tools", "sbs_install.py"), TEST_INSTALL], { encoding: "utf8" });
    if (py.status !== 0) throw new Error(`harness install failed: ${py.stderr}`);
    // The window size follows engine.ini; 1024x768 gives the two games room to be compared.
    const ini = path.join(TEST_INSTALL, "engine.ini");
    let text = readFileSync(ini, "latin1");
    if (!existsSync(ini + ".sbs-backup")) copyFileSync(ini, ini + ".sbs-backup");
    text = text.replace(/^screen_x\s*=.*$/m, "screen_x = 1024").replace(/^screen_y\s*=.*$/m, "screen_y = 768");
    writeFileSync(ini, text, "latin1");
    writeFileSync(TEXTS, "seq {0}\r\ncmd {}\r\n");
    writeFileSync(LOG, "");
    this.offset = 0;
    const harness = path.join(TEST_INSTALL, "PROGRAM", "harness.c");
    const source = readFileSync(harness, "latin1");
    if (prepareHarness) writeFileSync(harness, prepareHarness(source), "latin1");
    try {
      this.proc = spawn(path.join(TEST_INSTALL, "ENGINE.exe"), [], { cwd: TEST_INSTALL, detached: false, stdio: "ignore" });
      this.pid = this.proc.pid ?? 0;
      this.closed = null;
      this.proc.on("exit", (code, signal) => {
        // exit codes are unsigned on Windows: 0xC0000005 is an access violation (a crash)
        this.closed = signal ? `signal ${signal}` : `exit code ${code} = 0x${((code ?? 0) >>> 0).toString(16)}`;
      });
      for (let i = 0; i < 240; i++) {
        this.poll();
        if (this.last) return;
        await wait(500);
      }
      throw new Error("the original game never reported in (see test-install/error.log)");
    } finally {
      if (prepareHarness) writeFileSync(harness, source, "latin1");
    }
  }

  stop(): void {
    this.closed ??= "stopped by the test";
    try {
      this.proc?.kill();
    } catch {
      /* already gone */
    }
    // Only this game: another test's game (by image name it would be killed too) may be running by now.
    if (this.pid) spawnSync("taskkill", ["/PID", String(this.pid), "/F"], { stdio: "ignore" });
  }

  /** Reads what the harness has traced since the last look. */
  poll(): void {
    if (!existsSync(LOG)) return;
    const size = statSync(LOG).size;
    if (size < this.offset) this.offset = 0;
    if (size === this.offset) return;
    const all = readFileSync(LOG);
    const chunk = all.subarray(this.offset).toString("latin1");
    // Only whole records: a half-written one is read next time.
    const end = chunk.lastIndexOf("|HEND");
    if (end < 0) return;
    this.offset += Buffer.byteLength(chunk.slice(0, end + 5), "latin1");
    for (const m of chunk.slice(0, end + 5).matchAll(/HST\|([\s\S]*?)\|HEND/g)) this.parse(m[1]);
  }

  private parse(record: string): void {
    const kv = new Map<string, string>();
    for (const part of record.split("|")) {
      const i = part.indexOf("=");
      if (i > 0) kv.set(part.slice(0, i), part.slice(i + 1));
    }
    if (kv.has("ack")) {
      this.acks.set(Number(kv.get("ack")), kv.get("result") ?? "");
      return;
    }
    const links: string[] = [];
    for (const [k, v] of kv) if (/^linkl\d+$/.test(k)) links.push(v);
    const pos = kv.get("pos")?.split(",").map(Number);
    const spos = kv.get("spos")?.split(",").map(Number);
    this.last = {
      frame: Number(kv.get("frame")),
      phase: kv.get("phase"),
      loadAge: Number(kv.get("loadAge") ?? 0),
      hour: Number(kv.get("hour") ?? 0),
      loc: kv.get("loc") ?? "",
      sea: kv.get("sea") === "1",
      map: kv.get("map") === "1",
      money: Number(kv.get("money") ?? 0),
      mainLine: kv.get("mainLine") === "0" ? "" : (kv.get("mainLine") ?? ""),
      pos: pos && pos.length === 3 ? [pos[0], pos[1], pos[2]] : null,
      dlg: kv.get("dlg") === "1",
      ptype: kv.get("ptype") ?? "",
      speaker: kv.get("speaker"),
      spos: spos && spos.length === 3 ? [spos[0], spos[1], spos[2]] : null,
      node: kv.get("node"),
      text: kv.get("text")?.split("\\n").join("\n"), // the engine breaks lines at a literal backslash-n in the script text
      links: kv.get("dlg") === "1" ? links : undefined,
      // A character without a position is assigned to the location but not in the scene (a patrol that has not logged in).
      people: (kv.get("people") ?? "").split(";").filter((p) => p.includes("@")),
      walkInfo: kv.get("walkInfo")?.split(";").filter(Boolean),
      reloads: (kv.get("reloads") ?? "").split(";").filter(Boolean),
      ay: kv.has("ay") ? Number(kv.get("ay")) : null,
      hold: kv.get("hold") === "1",
      held: kv.get("held") === "1",
      canSave: kv.get("cansave") === "1",
      fight: (kv.get("fight") ?? "").split(";").filter(Boolean),
      fromSea: kv.get("fromsea") || undefined,
      ship: kv.has("shipx") ? [Number(kv.get("shipx")), Number(kv.get("shipz"))] : undefined,
      isle: kv.get("isle"),
      islands: kv.has("islands") ? (kv.get("islands") ?? "").split(";").filter(Boolean) : undefined,
      lands: kv.has("lands")
        ? (kv.get("lands") ?? "")
            .split(";")
            .filter(Boolean)
            .map((e) => {
              const [go, emerge, why] = e.split(":");
              return { go, emerge, why };
            })
        : undefined,
    };
  }

  private queue: Promise<unknown> = Promise.resolve();

  /** Sends one command and waits for the game to acknowledge it. Commands go one at a time: they share one file. */
  send(cmd: string, a1 = "", a2 = "", a3 = ""): Promise<string> {
    const run = this.queue.then(() => this.sendNow(cmd, a1, a2, a3));
    this.queue = run.catch(() => {});
    return run;
  }

  private async sendNow(cmd: string, a1: string, a2: string, a3: string): Promise<string> {
    this.checkAlive();
    const seq = ++this.seq;
    const body = `seq {${seq}}\r\ncmd {${cmd}}\r\na1 {${a1}}\r\na2 {${a2}}\r\na3 {${a3}}\r\n`;
    // The game opens this file every few frames to look for a command; while it has it open Windows refuses the write
    // (EBUSY / EPERM). That lasts a moment, so try again rather than fail the run.
    for (let tries = 0; ; tries++) {
      try {
        writeFileSync(TEXTS, body, "latin1");
        break;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if ((code !== "EBUSY" && code !== "EPERM" && code !== "EACCES") || tries >= 100) throw e;
        await wait(20);
      }
    }
    for (let i = 0; i < 1500; i++) {
      await wait(100);
      this.checkAlive();
      this.poll();
      const ack = this.acks.get(seq);
      if (ack !== undefined) return ack;
    }
    return "noack";
  }

  /** A fresh look at the game's state, newer than now. */
  async look(): Promise<OrigState> {
    const before = this.last?.frame ?? 0;
    for (let i = 0; i < 100; i++) {
      this.checkAlive();
      this.poll();
      if (this.last && this.last.frame > before) return this.last;
      await wait(100);
    }
    if (!this.last) throw new Error("no state from the original game");
    return this.last;
  }

  /** The game is in a location and no load is in progress. */
  async settled(timeoutMs = 60000): Promise<OrigState> {
    const end = Date.now() + timeoutMs;
    let s = await this.look();
    while (Date.now() < end) {
      s = await this.look();
      // At sea and on the map there is no location: they are settled once the game says it is there.
      if (s.sea || s.map) return s;
      if (s.loadAge > 45 && s.loc) return s;
      await wait(300);
    }
    return s;
  }

  /**
   * Moves the ship on the world map at once, by writing its place into WorldMap.dll's memory (tools/sbs_mapship.py): no
   * fade, no reload, no sea. "nomap" when the map is not up.
   */
  mapShip(x: number, z: number): string {
    const r = spawnSync("python", [path.join(ROOT, "tools", "sbs_mapship.py"), "set", String(this.pid), String(x), String(z)], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : `error: ${r.stderr.trim().split("\n").pop()}`;
  }

  /** The map's own key for an island id, as the state reports it: only Falaise de Fleur's differs from the id. */
  mapKey(island: string): string {
    return ({ falaisedefleur: "faledefler" } as Record<string, string>)[island.toLowerCase()] ?? island.toLowerCase();
  }

  /**
   * Moves the map ship to an island's spot (its id, e.g. FalaiseDeFleur), from where the map lists the islands.
   * The map only notices island zones as the ship crosses their edge, and a jump from one zone straight into another
   * leaves it (and wdmCurrentIsland) at open sea, without the icon to go ashore. So the ship goes out to open sea first,
   * stays there a moment for the map to see it leave, and then onto the island for the map to see it arrive.
   */
  async mapShipTo(island: string): Promise<string> {
    const s = await this.look();
    if (!s.map || !s.islands) return "nomap";
    const key = this.mapKey(island);
    const isles = s.islands.map((e) => {
      const [name, c] = e.split("@");
      const [x, z, r] = c.split(",").map(Number);
      return { name: name.toLowerCase(), x, z, r };
    });
    const to = isles.find((i) => i.name === key);
    if (!to) return "noisland";
    // the nearest place to the island that is well clear of every island's zone
    let out: [number, number] | null = null;
    let best = Infinity;
    for (let gx = -1200; gx <= 1200; gx += 40)
      for (let gz = -1200; gz <= 1200; gz += 40) {
        if (isles.some((i) => Math.hypot(gx - i.x, gz - i.z) < i.r * 1.5 + 40)) continue;
        const d = Math.hypot(gx - to.x, gz - to.z);
        if (d < best) [best, out] = [d, [gx, gz]];
      }
    if (out) {
      const r = this.mapShip(out[0], out[1]);
      if (r !== "ok") return r;
      await wait(1500);
    }
    return this.mapShip(to.x, to.z);
  }

  /** The file SaveEngineState wrote for a name: the engine writes it in the game folder. */
  saveFile(name: string): string | null {
    const f = path.join(TEST_INSTALL, name);
    return existsSync(f) ? f : null;
  }
}

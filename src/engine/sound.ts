import { gameFile, gameText } from "./vfs";

/** The SoundService: aliases and schemes from RESOURCE/INI, played through Web Audio. */

export interface Alias {
  min: number;
  max: number;
  volume: number;
  files: { file: string; weight: number }[];
}

export interface Channel {
  sound: string;
  min: number;
  max: number;
  volume: number;
  loop: boolean;
}

const stripComment = (line: string) => {
  const i = line.indexOf(";");
  return (i >= 0 ? line.slice(0, i) : line).trim();
};

export function parseAliases(text: string, into = new Map<string, Alias>()): Map<string, Alias> {
  let current: Alias | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw);
    const section = /^\[([^\]]+)\]/.exec(line);
    if (section) {
      current = { min: 1, max: 50, volume: 1, files: [] };
      into.set(section[1].toLowerCase(), current);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0 || !current) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line.slice(eq + 1).trim();
    if (key === "name") {
      const [file, weight] = value.split(",").map((s) => s.trim());
      current.files.push({ file, weight: weight ? Number(weight) : 1 });
    } else if (key === "mindistance") current.min = Number(value);
    else if (key === "maxdistance") current.max = Number(value);
    else if (key === "volume") current.volume = Number(value);
  }
  return into;
}

export function parseSchemes(text: string): Map<string, Channel[]> {
  const out = new Map<string, Channel[]>();
  let current: Channel[] | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw);
    const section = /^\[([^\]]+)\]/.exec(line);
    if (section) {
      current = [];
      out.set(section[1].toLowerCase(), current);
      continue;
    }
    const m = /^(ch|ch_loop)\s*=\s*(.+)$/i.exec(line);
    if (!m || !current) continue;
    const parts = m[2].split(",").map((s) => s.trim());
    const numbers = parts.slice(1).map(Number);
    // Two numbers are a delay and a volume; three are a delay range and a volume.
    const [min, max, volume] = numbers.length >= 3 ? numbers : [0, numbers[0] ?? 0, numbers[1] ?? 1];
    current.push({ sound: parts[0], min, max, volume, loop: m[1].toLowerCase() === "ch_loop" });
  }
  return out;
}

/** The location type to scheme table in SetSchemeForLocation, sound.c. */
export function schemesFor(type: string | null): { schemes: string[]; music: string | null } {
  const land = ["land_day", "land"];
  switch (type) {
    case "port":
      return { schemes: ["port", "land_day", "seashore_weather"], music: "music_gorod" };
    case "town":
      return { schemes: ["town", ...land], music: "music_gorod" };
    case "jungle":
      return { schemes: ["jungle", ...land], music: "music_jungle" };
    case "seashore":
      return { schemes: ["land_day", "seashore_weather"], music: "music_jungle" };
    case "cave":
      return { schemes: ["cave"], music: "music_coridor" };
    case "inca_temple":
      return { schemes: ["inca_temple"], music: "music_coridor" };
    case "house":
      return { schemes: ["house"], music: "music_gorod" };
    case "tavern":
      return { schemes: ["tavern"], music: "music_tavern" };
    case "shop":
      return { schemes: ["shop"], music: "music_shop" };
    case "residence":
      return { schemes: ["residence"], music: "music_gubernator" };
    case "church":
      return { schemes: ["church"], music: "music_church" };
    case "jail":
      return { schemes: ["jail"], music: "music_coridor" };
    case "deck":
      return { schemes: ["deck"], music: "music_gorod" };
    default:
      return { schemes: [], music: null };
  }
}

export type Point = { x: number; y: number; z: number };

const MUSIC_VOLUME = 0.55; // SetMusic in sound.c
const MUSIC_FADE = 2;
const MUSIC_SILENCE_MIN = 20;
const MUSIC_SILENCE_RANGE = 20;

export interface Playing {
  stop(fade?: number): void;
}

interface LiveChannel extends Channel {
  timer: number;
}

export class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly aliases = new Map<string, Alias>();
  private schemes = new Map<string, Channel[]>();
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private channels: LiveChannel[] = [];
  private loops: Playing[] = [];
  private fxVolume = 0.5;
  private musicVolume = 0.5;
  private dialogVolume = 0.5;
  private musicName: string | null = null;
  private music: Playing | null = null;
  private wantedSchemes: string[] = [];
  private musicTimer: ReturnType<typeof setTimeout> | null = null;

  async load(): Promise<void> {
    const [sound, music, greetings, scheme, options] = await Promise.all([
      gameText("RESOURCE/INI/ALIASES/sound_alias.ini"),
      gameText("RESOURCE/INI/ALIASES/music_alias.ini"),
      gameText("RESOURCE/INI/ALIASES/Greetings_alias.ini"),
      gameText("RESOURCE/INI/sound_scheme.ini"),
      gameText("options"),
    ]);
    for (const text of [sound, music, greetings]) if (text) parseAliases(text, this.aliases);
    if (scheme) this.schemes = parseSchemes(scheme);
    const volume = (name: string, fallback: number) => {
      const m = new RegExp(`volume\\.${name}=([\\d.]+)`).exec(options ?? "");
      return m ? Number(m[1]) : fallback;
    };
    this.fxVolume = volume("sound", 0.5);
    this.musicVolume = volume("music", 0.5);
    this.dialogVolume = volume("dialog", 0.5);
  }

  /** Browsers only allow audio after a click, so the first click starts it. */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.startChannels();
    if (this.musicName) {
      const name = this.musicName;
      this.musicName = null;
      this.setMusic(name);
    }
  }

  private buffer(file: string): Promise<AudioBuffer | null> {
    const key = file.toLowerCase();
    let hit = this.buffers.get(key);
    if (!hit) {
      hit = (async () => {
        const data = await gameFile(`RESOURCE/Sounds/${file.replace(/\\/g, "/")}`);
        if (!data || !this.ctx) return null;
        try {
          return await this.ctx.decodeAudioData(data.slice(0));
        } catch {
          return null;
        }
      })();
      this.buffers.set(key, hit);
    }
    return hit;
  }

  private pick(alias: Alias): string | null {
    const total = alias.files.reduce((sum, f) => sum + f.weight, 0);
    let roll = Math.random() * total;
    for (const f of alias.files) {
      roll -= f.weight;
      if (roll <= 0) return f.file;
    }
    return alias.files[0]?.file ?? null;
  }

  /** A name is an alias, or a file path as sound_scheme.ini sometimes uses. */
  private async start(name: string, volume: number, pos: Point | null, loop: boolean, onEnded?: () => void): Promise<Playing | null> {
    const { ctx, master } = this;
    if (!ctx || !master) return null;
    const alias = this.aliases.get(name.toLowerCase());
    const file = alias ? this.pick(alias) : /\.(wav|ogg)$/i.test(name) ? name : null;
    if (!file) return null;
    const buffer = await this.buffer(file);
    if (!buffer || this.ctx !== ctx) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const gain = ctx.createGain();
    gain.gain.value = volume * (alias?.volume ?? 1);
    source.connect(gain);
    if (pos) {
      const panner = ctx.createPanner();
      panner.distanceModel = "inverse";
      panner.refDistance = Math.max(0.05, alias?.min ?? 1);
      panner.maxDistance = alias?.max ?? 50;
      panner.positionX.value = pos.x;
      panner.positionY.value = pos.y;
      panner.positionZ.value = -pos.z; // game coordinates are left-handed
      gain.connect(panner);
      panner.connect(master);
    } else {
      gain.connect(master);
    }
    if (onEnded) source.onended = onEnded;
    source.start();
    return {
      stop: (fade = 0.3) => {
        source.onended = null;
        gain.gain.setTargetAtTime(0, ctx.currentTime, Math.max(0.01, fade / 3));
        source.stop(ctx.currentTime + fade + 0.1);
      },
    };
  }

  /** A sound effect, in the world when pos is given. */
  play(name: string, pos: Point | null = null, volume = 1): void {
    void this.start(name, volume * this.fxVolume, pos, false);
  }

  /** A greeting or other speech. */
  say(name: string, onEnded?: () => void): void {
    void this.start(name, this.dialogVolume, null, false, onEnded).then((playing) => {
      if (!playing) onEnded?.();
    });
  }

  /** Ambient channels from sound_scheme.ini. Null-safe before the first click. */
  setSchemes(names: string[]): void {
    this.wantedSchemes = names;
    this.startChannels();
  }

  private startChannels(): void {
    for (const loop of this.loops) loop.stop(1);
    this.loops = [];
    for (const loop of this.held.values()) loop?.stop(1);
    this.held.clear();
    this.channels = [];
    if (!this.ctx) return;
    for (const name of this.wantedSchemes) {
      for (const channel of this.schemes.get(name.toLowerCase()) ?? []) {
        if (channel.loop) {
          void this.start(channel.sound, channel.volume * this.fxVolume, null, true).then((p) => p && this.loops.push(p));
        } else {
          this.channels.push({ ...channel, timer: channel.min + Math.random() * (channel.max - channel.min) });
        }
      }
    }
  }

  private readonly held = new Map<object, Playing | null>();

  /** A loop that lasts until its owner lets it go: Play3DSoundComplex and StopSound. */
  async startLoop(owner: object, name: string, pos: Point): Promise<void> {
    this.held.set(owner, null);
    const playing = await this.start(name, this.fxVolume, pos, true);
    if (!playing) return;
    if (this.held.has(owner)) this.held.set(owner, playing);
    else playing.stop();
  }

  stopLoop(owner: object, fade: number): void {
    this.held.get(owner)?.stop(fade);
    this.held.delete(owner);
  }

  /** Looping sounds placed on a map, such as fountains and fireplaces. */
  async addStaticLoop(name: string, pos: Point): Promise<void> {
    const playing = await this.start(name, this.fxVolume, pos, true);
    if (playing) this.loops.push(playing);
  }

  setMusic(name: string | null): void {
    if (name === this.musicName) return;
    this.musicName = name;
    if (this.musicTimer) clearTimeout(this.musicTimer);
    this.music?.stop(MUSIC_FADE);
    this.music = null;
    if (name) this.nextTrack(name);
  }

  private nextTrack(name: string): void {
    const again = () => {
      this.musicTimer = setTimeout(
        () => this.musicName === name && this.nextTrack(name),
        (MUSIC_SILENCE_MIN + Math.random() * MUSIC_SILENCE_RANGE) * 1000,
      );
    };
    void this.start(name, MUSIC_VOLUME * this.musicVolume, null, false, again).then((p) => {
      if (p && this.musicName === name) this.music = p;
      else p?.stop(0);
    });
  }

  update(dt: number, camera: Point, forward: Point): void {
    const { ctx } = this;
    if (!ctx) return;
    const l = ctx.listener;
    if (l.positionX) {
      l.positionX.value = camera.x;
      l.positionY.value = camera.y;
      l.positionZ.value = -camera.z;
      l.forwardX.value = forward.x;
      l.forwardY.value = forward.y;
      l.forwardZ.value = -forward.z;
    }
    for (const c of this.channels) {
      c.timer -= dt;
      if (c.timer > 0) continue;
      c.timer = c.min + Math.random() * (c.max - c.min);
      void this.start(c.sound, c.volume * this.fxVolume, null, false);
    }
  }
}

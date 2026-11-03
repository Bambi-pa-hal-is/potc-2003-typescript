import { Reader } from "./reader";

/** Skeleton and keyframes. Quaternions are stored per bone as [x, y, z, w] for every frame. */
export interface AnFile {
  frames: number;
  bones: number;
  fps: number;
  parents: Int32Array;
  bonePositions: Float32Array;
  rootPositions: Float32Array;
  rotations: Float32Array;
  trailingBytes: number;
}

export function parseAn(buffer: ArrayBuffer | Uint8Array): AnFile {
  const r = new Reader(buffer);
  const frames = r.i32();
  const bones = r.i32();
  const fps = r.f32();
  if (frames <= 0 || bones <= 0 || fps < 0 || fps > 1000) throw new Error("bad animation header");
  const parents = r.i32Array(bones);
  const bonePositions = r.f32Array(bones * 3);
  const rootPositions = r.f32Array(frames * 3);
  const rotations = r.f32Array(bones * frames * 4);
  return { frames, bones, fps, parents, bonePositions, rootPositions, rotations, trailingBytes: r.remaining };
}

export type ActionType = "normal" | "reverse" | "pingpong" | "rpingpong";

export interface AniAction {
  name: string;
  start: number;
  end: number;
  rate: number;
  type: ActionType;
  loop: boolean;
  data: Record<string, string>;
  /** Named moments in the clip, in absolute frames, such as "Blade to hand". */
  events: { name: string; frame: number }[];
}

export interface AniFile {
  animation: string;
  data: Record<string, string>;
  actions: Map<string, AniAction>;
}

/** The .ani action table. Keys and action names are case-insensitive in the engine. */
export function parseAni(text: string): AniFile {
  let animation = "";
  const data: Record<string, string> = {};
  const actions = new Map<string, AniAction>();
  let current: AniAction | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    const section = /^\[([^\]]+)\]$/.exec(line);
    if (section) {
      current = {
        name: section[1],
        start: -1,
        end: -1,
        rate: 1,
        type: "normal",
        loop: true,
        data: {},
        events: [],
      };
      actions.set(section[1].toLowerCase(), current);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line.slice(eq + 1).trim();
    if (key === "data") {
      const pair = /"([^"]*)"\s*,\s*"([^"]*)"/.exec(value);
      if (pair) (current ? current.data : data)[pair[1].toLowerCase()] = pair[2];
    } else if (key === "event") {
      const event = /"([^"]*)"\s*,\s*(\d+)\s*(?:,\s*(\w+))?/.exec(value);
      if (event && current && (event[3] ?? "normal").toLowerCase() === "normal") {
        current.events.push({ name: event[1], frame: Number(event[2]) });
      }
    } else if (!current) {
      if (key === "animation") animation = value;
    } else if (key === "start_time") current.start = Number(value);
    else if (key === "end_time") current.end = Number(value);
    else if (key === "speed") current.rate = Number(value);
    else if (key === "type") current.type = value.toLowerCase() as ActionType;
    else if (key === "loop") current.loop = value.toLowerCase() !== "false";
  }
  return { animation, data, actions };
}

function stripComment(line: string): string {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ";" && !quoted) return line.slice(0, i);
  }
  return line;
}

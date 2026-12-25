import type { Obj } from "../script/vm";
import { cellAt, countOf, GRID_CELL, GRID_PAD, rowText, type GridSpec } from "./grid";
import { decodeDxt } from "../formats/dxt";
import { parseTx } from "../formats/tx";
import { IniFile, type TextList, type UiNode, type XInterface } from "./xinterface";
import { separateLabels, type LabelBox } from "../engine/worldmap";
import type { MenuIcon } from "../engine/seacommands";

/** Draws XInterface's nodes with the game's own textures and bitmap fonts. */

const SCREEN_W = 720; // PC_SCREEN in interfaces.ini: a 640x480 area sits inside it at (40,30)
const SCREEN_H = 540;
const AREA_X = 40;
const AREA_Y = 30;

export interface Atlas {
  texture: string;
  width: number;
  height: number;
  pictures: Map<string, [number, number, number, number]>;
}

export function parsePictures(text: string): Map<string, Atlas> {
  const ini = new IniFile(text);
  const out = new Map<string, Atlas>();
  for (const [group, entries] of ini.sections) {
    const file = entries.find(([k]) => k === "stexturename")?.[1];
    if (!file) continue;
    const pictures = new Map<string, [number, number, number, number]>();
    for (const [key, value] of entries) {
      if (key !== "picture") continue;
      const [name, ...n] = value.split(",").map((s) => s.trim());
      pictures.set(name.toLowerCase(), n.map(Number) as [number, number, number, number]);
    }
    out.set(group, {
      texture: `interfaces\\${file}`,
      width: Number(entries.find(([k]) => k === "wtexturewidth")?.[1] ?? 1),
      height: Number(entries.find(([k]) => k === "wtextureheight")?.[1] ?? 1),
      pictures,
    });
  }
  return out;
}

export interface Font {
  texture: string;
  width: number;
  height: number;
  lineHeight: number;
  space: number;
  interval: number;
  shadow: [number, number] | null;
  glyphs: Map<string, [number, number, number, number]>;
}

/** fonts.ini. Read by hand because glyph keys are case sensitive and ';' can be a glyph. */
export function parseFonts(text: string): Map<string, Font> {
  const out = new Map<string, Font>();
  let font: Font | null = null;
  for (const line of text.split(/\r?\n/)) {
    const section = /^\s*\[([^\]]+)\]/.exec(line);
    if (section) {
      font = { texture: "", width: 1, height: 1, lineHeight: 16, space: 8, interval: 0, shadow: null, glyphs: new Map() };
      out.set(section[1].toLowerCase(), font);
      continue;
    }
    if (!font) continue;
    const glyph = /^char_(.+?)\s*=\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(line);
    if (glyph) {
      // Ini keys ignore case, so the file writes lower case as char_a_, and '=' as char_equ.
      const key = glyph[1] === "equ" ? "=" : /^[a-z]_$/.test(glyph[1]) ? glyph[1][0] : glyph[1];
      font.glyphs.set(key, [Number(glyph[2]), Number(glyph[3]), Number(glyph[4]), Number(glyph[5])]);
      continue;
    }
    if (/^\s*shadow\s*$/i.test(line)) font.shadow = [0, 0];
    const m = /^\s*(\w+)\s*=\s*([^;]*)/.exec(line);
    if (!m) continue;
    const value = m[2].trim();
    switch (m[1].toLowerCase()) {
      case "texture":
        font.texture = value;
        break;
      case "texture_xsize":
        font.width = Number(value);
        break;
      case "texture_ysize":
        font.height = Number(value);
        break;
      case "height":
        font.lineHeight = Number(value);
        break;
      case "spacebar":
        font.space = Number(value);
        break;
      case "symbol_interval":
        font.interval = Number(value);
        break;
      case "shadow_offsetx":
        if (font.shadow) font.shadow[0] = Number(value);
        break;
      case "shadow_offsety":
        if (font.shadow) font.shadow[1] = Number(value);
        break;
    }
  }
  return out;
}

/** The title font has capitals only, so lower case falls back to them. */
const glyphOf = (font: Font, ch: string) => font.glyphs.get(ch) ?? font.glyphs.get(ch.toUpperCase());

export function textWidth(font: Font, text: string, scale = 1): number {
  let w = 0;
  for (const ch of text) w += ch === " " ? font.space : (glyphOf(font, ch)?.[2] ?? font.space) + font.interval;
  return w * scale;
}

/** Breaks formatted text at spaces and at the newlines scripts put in. */
export function wrapText(font: Font, text: string, width: number, scale = 1): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && textWidth(font, next, scale) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

export type Rect = [number, number, number, number];

const DIALOG_LINE = 26; // DIALOG_LINE_HEIGHT
const GRID_FLAG_SCALE = 2;
const POINTER_FRAME_SECONDS = 0.2; // timeDelay in TextureSequence.ini
const MESSAGE_ICON_W = 64; // IconWidth in LandInterface.c
const MESSAGE_ICON_H = 24;

export interface DialogView {
  speaker: string;
  text: string;
  links: string[];
  selected: number;
}

export interface HudView {
  portrait: string;
  /** The player's officers, beside the player's own portrait: a face and how much health is left. */
  officers?: { portrait: string; health: number; poison?: boolean }[];
  /** The way to the objective, at the foot of the screen. */
  guide?: string;
  /** Poisoned: the portrait blinks green. */
  poison?: boolean;
  /** MessageIcons.tga: 0 level up, 1 logbook (the feather), 2 item. */
  icons?: number[];
  /** 0..1 */
  health: number;
  /** 0..1 reload, or -1 with no pistol equipped. */
  gun: number;
  alarm: boolean;
  /** An icon of land_fast_commands.tga, or -1. */
  action: number;
  /** ActiveActions at sea, from CreateSeaActionsEnvironment: an IconNum in cicons_command.tga, or -1. */
  seaAction?: number;
  navigator?: NavigatorView;
  /** The player's ship at the lower left, in place of the land portrait. */
  shipIcon?: { texture: string; rect: Rect; hull: number; sail: number; crew: number };
  /** The companions' ships, each with its own icon and bars, in a row beside the flagship's. */
  fleet?: { texture: string; rect: Rect; hull: number; sail: number; crew: number }[];
  prompt: string;
  message: string;
  /** ILogAndActions' strings, when the log is kept: each with its place under the first and how strong it shows. */
  log?: { text: string; y: number; alpha: number }[];
  /** Names on the world map, as fractions of the screen. */
  labels: MapLabel[];
  /** ActivePerkShower: the perks running now, each a cell of its texture. */
  perks?: { texture: string; uv: [number, number, number, number] }[];
  /** The sea's command menu while it is up: its row and the one chosen. */
  commands?: { icons: MenuIcon[]; index: number };
}

/**
 * A word on the world map. Without a pivot it is centred on its point. With one it is laid out as WdmIslands does:
 * an icon then the text, the box placed by the pivot from the point, and kept off the earlier labels of its group.
 */
export interface MapLabel {
  text: string;
  x: number;
  y: number;
  font?: string;
  alpha?: number;
  pivot?: [number, number];
  group?: number;
  /** A cell of an icon strip: rows are icons, columns are frames. */
  icon?: { texture: string; row: number; rows: number; frame: number; frames: number; width: number; height: number };
}

/** What BATTLE_NAVIGATOR::Update reads. Angles are radians, as ship yaw measures them. */
export interface NavigatorView {
  yaw: number;
  windAngle: number;
  windSpeed: number;
  /** Knots. */
  speed: number;
  speedRate: number;
  cannonRange: number;
  /** ChargeRatio of each battery: 1 is loaded. */
  port: number;
  starboard: number;
  bow: number;
  stern: number;
  /** A picture of small_cannons.tga, from GetCurrentCharge. */
  charge: number;
  /** Other ships, already relative to the player: metres east and north, and their yaw. */
  ships: { x: number; z: number; yaw: number; dead: boolean }[];
}

export interface OverlayView {
  dialog: DialogView | null;
  hud: HudView;
  /** The loading picture fading in or out, over everything. */
  fade?: { image: string; alpha: number } | null;
  /** The spyglass's eyepiece. */
  scope?: string | null;
}

/** BattleInterface.navigation in SetParameterData, in pixels. */
const NAV_SIZE = 192;
const NAV_MAP_RADIUS = 54;
const NAV_WORLD_RADIUS = 400;
const NAV_SHIP_RADIUS = 8;
const NAV_WIND_WIDTH = 30;
const NAV_WIND_HEIGHT = 120;
const NAV_SPEED_Y = -88;
const NAV_SPEED_X = 80;
const NAV_ARC_STEP = 6;
const DEG = Math.PI / 180;

/**
 * A node's rectangle in PC_SCREEN units. bAbsoluteRectangle bits free an edge from the 640x480 area,
 * so it reaches the screen edge: 1 left, 2 top, 4 right, 8 bottom.
 */
export function placeRect(rect: Rect, absolute = 0): Rect {
  const xScale = SCREEN_W / 640;
  const yScale = SCREEN_H / 480;
  return [
    absolute & 1 ? rect[0] * xScale : rect[0] + AREA_X,
    absolute & 2 ? rect[1] * yScale : rect[1] + AREA_Y,
    absolute & 4 ? rect[2] * xScale : rect[2] + AREA_X,
    absolute & 8 ? rect[3] * yScale : rect[3] + AREA_Y,
  ];
}

const numbers = (s: string | undefined): number[] => (s ?? "").split(",").map((n) => Number(n.trim()));
const rectOf = (s: string | undefined): Rect => numbers(s).slice(0, 4) as Rect;
/** a,r,g,b as 0..255 in the ini. */
const argb = (s: string | undefined, fallback = [255, 128, 128, 128]): number[] => (s ? numbers(s) : fallback);
const fromInt = (c: number) => [(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];
/** The field of "name:{1,2,3}" or "name:x" within a picture or string line. */
const field = (line: string, name: string) => {
  const m = new RegExp(`${name}:(?:\\{([^}]*)\\}|([^,]*))`, "i").exec(line);
  return m ? (m[1] ?? m[2]) : undefined;
};

interface Sprite {
  rect: Rect;
  uv: Rect; // left, top, right, bottom
  color: number[]; // a,r,g,b
  double?: boolean; // modulate2x: 128 is neutral
}

const VERTEX = `#version 300 es
in vec2 pos; in vec2 uv; in vec4 color;
uniform vec2 view;
out vec2 vUv; out vec4 vColor;
void main() { vUv = uv; vColor = color; gl_Position = vec4(pos / view * vec2(2, -2) + vec2(-1, 1), 0, 1); }`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv; in vec4 vColor; uniform sampler2D map; uniform float gain; uniform bool mask;
out vec4 frag;
void main() {
  vec4 t = texture(map, vUv);
  if (mask) { frag = vec4(0.0, 0.0, 0.0, 1.0 - dot(t.rgb, vec3(0.3333))); return; }
  frag = vec4(gain > 0.0 ? t.rgb * vColor.rgb * gain : vColor.rgb, t.a * vColor.a);
}`;

/** What drawing needs from a device: WebGL in the browser, a CPU rasteriser in tools/ui-shot.ts. */
export interface UiBackend<T = unknown> {
  readonly white: T;
  resize(width: number, height: number): void;
  clear(transparent: boolean): void;
  upload(width: number, height: number, rgba: Uint8Array): T;
  /** xy, uv and rgba for four corners: top-left, bottom-left, top-right, bottom-right. */
  quad(texture: T, x: number[], y: number[], uv: number[], colors: number[][], gain: number): void;
  /** Draws dark as cover and bright as clear, for what the original multiplies over the frame. */
  mask?(on: boolean): void;
}

export class GlBackend implements UiBackend<WebGLTexture> {
  readonly white: WebGLTexture;
  private readonly maskAt: WebGLUniformLocation;

  mask(on: boolean): void {
    this.gl.uniform1i(this.maskAt, on ? 1 : 0);
  }

  private readonly gl: WebGL2RenderingContext;
  private readonly gainAt: WebGLUniformLocation;
  private readonly viewAt: WebGLUniformLocation;
  private readonly data = new Float32Array(32);

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: false });
    if (!gl) throw new Error("This browser has no WebGL2 for the interface.");
    this.gl = gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "interface shader");
    gl.useProgram(program);
    this.gainAt = gl.getUniformLocation(program, "gain")!;
    this.maskAt = gl.getUniformLocation(program, "mask")!;
    this.viewAt = gl.getUniformLocation(program, "view")!;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    const bind = (name: string, size: number, offset: number) => {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 32, offset);
    };
    bind("pos", 2, 0);
    bind("uv", 2, 8);
    bind("color", 4, 16);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.white = this.upload(1, 1, new Uint8Array([255, 255, 255, 255]));
  }

  resize(width: number, height: number): void {
    const { gl, canvas } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(this.viewAt, width, height);
  }

  clear(transparent: boolean): void {
    const { gl } = this;
    if (transparent) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(0.01, 0.02, 0.08, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  upload(width: number, height: number, rgba: Uint8Array): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return texture;
  }

  quad(texture: WebGLTexture, x: number[], y: number[], uv: number[], colors: number[][], gain: number): void {
    const { gl, data } = this;
    for (let i = 0; i < 4; i++) {
      const o = i * 8;
      const c = colors[i];
      data[o] = x[i];
      data[o + 1] = y[i];
      data[o + 2] = uv[i * 2];
      data[o + 3] = uv[i * 2 + 1];
      data[o + 4] = c[1] / 255;
      data[o + 5] = c[2] / 255;
      data[o + 6] = c[3] / 255;
      data[o + 7] = c[0] / 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(this.gainAt, gain);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

export class UiRenderer<T = unknown> {
  private readonly textures = new Map<string, T | null>();
  private time = 0;
  private scale = 1;
  private originX = 0;
  private originY = 0;
  private dialogRows: [number, number][] = [];
  /** Texture loads under way, so an offline shot can wait for them. */
  readonly loading: Promise<void>[] = [];

  constructor(
    private readonly device: UiBackend<T>,
    private readonly fonts: Map<string, Font>,
    private readonly atlases: Map<string, Atlas>,
    private readonly file: (path: string) => Promise<ArrayBuffer | null>,
    private readonly convert: (key: string) => string,
  ) {}

  private texture(path: string): T | null {
    const key = path.toLowerCase();
    if (this.textures.has(key)) return this.textures.get(key)!;
    this.textures.set(key, null);
    this.loading.push(
      this.file(`RESOURCE/Textures/${path.replace(/\\/g, "/")}.tx`).then((buffer) => {
        if (!buffer) {
          console.warn(`no interface texture ${path}`);
          return;
        }
        const tx = parseTx(buffer);
        const mip = tx.mips[0];
        this.textures.set(key, this.device.upload(mip.width, mip.height, decodeDxt(mip, tx.format)));
      }),
    );
    return null;
  }

  /** A picture the port took itself. */
  private photo(url: string): T | null {
    if (this.textures.has(url)) return this.textures.get(url)!;
    this.textures.set(url, null);
    this.loading.push(
      (async () => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        this.textures.set(url, this.device.upload(canvas.width, canvas.height, new Uint8Array(data.buffer)));
      })().catch(() => console.warn("a save's picture could not be read")),
    );
    return null;
  }

  /** Four corners in the order top-left, bottom-left, top-right, bottom-right. */
  private corners(texture: T, rect: Rect, uv: number[], colors: number[][], gain: number): void {
    const { scale, originX, originY } = this;
    const x = [rect[0], rect[0], rect[2], rect[2]].map((v) => originX + v * scale);
    const y = [rect[1], rect[3], rect[1], rect[3]].map((v) => originY + v * scale);
    this.device.quad(texture, x, y, uv, colors, gain);
  }

  private sprite(path: string, s: Sprite): void {
    const texture = this.texture(path);
    if (!texture) return;
    const [l, t, r, b] = s.uv;
    this.corners(texture, s.rect, [l, t, l, b, r, t, r, b], [s.color, s.color, s.color, s.color], s.double === false ? 1 : 2);
  }

  private picture(group: string, name: string, rect: Rect, color = [255, 128, 128, 128]): void {
    const atlas = this.atlases.get(group.toLowerCase());
    const p = atlas?.pictures.get(name.toLowerCase());
    if (!atlas || !p) return;
    this.sprite(atlas.texture, {
      rect,
      uv: [p[0] / atlas.width, p[1] / atlas.height, p[2] / atlas.width, p[3] / atlas.height],
      color,
    });
  }

  private font(name: string): Font | undefined {
    return this.fonts.get(name.toLowerCase());
  }

  /** x and y are in PC_SCREEN units. align: 0 left, 1 right, 2 centre, as SCRIPT_ALIGN_*. */
  private text(fontName: string, text: string, x: number, y: number, color: number[], align = 0, scale = 1): void {
    const font = this.font(fontName);
    if (!font) return;
    const width = textWidth(font, text, scale);
    const start = align === 2 ? x - width / 2 : align === 1 ? x - width : x;
    if (font.shadow) this.glyphs(font, text, start + font.shadow[0] * scale, y + font.shadow[1] * scale, [color[0], 0, 0, 0], scale);
    this.glyphs(font, text, start, y, color, scale);
  }

  private glyphs(font: Font, text: string, x: number, y: number, color: number[], scale: number): void {
    let pen = x;
    for (const ch of text) {
      const g = glyphOf(font, ch);
      if (ch === " " || !g) {
        pen += font.space * scale;
        continue;
      }
      this.sprite(font.texture, {
        rect: [pen, y, pen + g[2] * scale, y + g[3] * scale],
        uv: [g[0] / font.width, g[1] / font.height, (g[0] + g[2]) / font.width, (g[1] + g[3]) / font.height],
        color,
        double: false,
      });
      pen += (g[2] + font.interval) * scale;
    }
  }

  private place(n: UiNode): Rect {
    return placeRect(n.rect ?? rectOf(n.value("position")), Number(n.value("babsoluterectangle") ?? 0));
  }

  /** videoTexture on a button: a sequence from TextureSequence.ini. The skill pointer is the only one. */
  private skillPointer(n: UiNode): void {
    const frame = Math.floor(this.time / POINTER_FRAME_SECONDS) % 4;
    const u = (frame % 2) / 2;
    const v = Math.floor(frame / 2) / 2;
    this.sprite("TextureSequence\\SkillUpPointer.tga", { rect: this.place(n), uv: [u, v, u + 0.5, v + 0.5], color: [255, 128, 128, 128] });
  }

  /** CXI_QUESTTITLE: a row for each quest, with an icon for how it stands. */
  private questTitles(n: UiNode, ui: XInterface): void {
    const [l, t, r] = this.place(n);
    const space = Number(n.value("linespace") ?? 36);
    const size = Number(n.value("iconwidth") ?? 32);
    const fontName = n.value("font") ?? "interface_normal";
    const selected = argb(n.value("selectcolor"), [105, 0, 0, 0]);
    ui.questTitles.forEach((quest, i) => {
      const y = t + i * space;
      if (i === ui.questRow) this.corners(this.device.white, [l, y, r, y + space], [0, 0, 0, 1, 1, 0, 1, 1], [selected, selected, selected, selected], 1);
      this.picture(n.value("icongroup") ?? "ICONS", n.value(quest.complete ? "completeicon" : "noncompleteicon") ?? "", [l, y, l + size, y + size]);
      const color = argb(n.value(quest.complete ? "completecolor" : "noncompletecolor"), [255, 255, 255, 255]);
      this.text(fontName, quest.title, l + size + 8, y + Number(n.value("fontoffset") ?? 4), color);
    });
  }

  /** The list row under a canvas point, or -1. */
  questRowAt(n: UiNode, y: number, canvasX: number): number {
    const [, ay] = this.toArea(canvasX, y);
    const top = this.place(n)[1] - AREA_Y;
    return Math.floor((ay - top) / Number(n.value("linespace") ?? 36));
  }

  /** CXI_QUESTTEXTS: the logbook's records, scrolled by line. */
  private questText(n: UiNode, ui: XInterface): void {
    const fontName = n.value("font") ?? "interface_normal";
    const font = this.font(fontName);
    if (!font) return;
    const [l, t, r, b] = this.place(n);
    const space = font.lineHeight + 2;
    const color = argb(n.value(ui.questPageDone ? "completecolor" : "noncompletecolor"), [255, 255, 255, 255]);
    const lines = wrapText(font, ui.questPage, r - l);
    ui.questScroll = Math.min(ui.questScroll, Math.max(0, lines.length - 1));
    const fits = Math.floor((b - t) / space);
    lines.slice(ui.questScroll, ui.questScroll + fits).forEach((line, i) => this.text(fontName, line, l, t + i * space, color));
  }

  private rectangle(n: UiNode): void {
    const left = argb(n.value("leftcolor"), [0, 0, 0, 0]);
    const right = argb(n.value("rightcolor"), [0, 0, 0, 0]);
    const top = argb(n.value("topcolor"), [0, 0, 0, 0]);
    const bottom = argb(n.value("bottomcolor"), [0, 0, 0, 0]);
    const mix = (a: number[], b: number[]) => a.map((v, i) => (v * b[i]) / 256);
    const quad = [mix(left, top), mix(left, bottom), mix(right, top), mix(right, bottom)];
    this.corners(this.device.white, this.place(n), [0, 0, 0, 1, 1, 0, 1, 1], quad, 1);
  }

  private bounder(n: UiNode): void {
    const [l, t, r, b] = this.place(n);
    const [angle, line] = (n.value("pictures") ?? "").split(",").map((s) => s.trim());
    const [size, thick] = numbers(n.value("linesize"));
    const group = n.value("groupname") ?? "ICONS";
    const color = argb(n.value("color"));
    this.picture(group, line, [l + size, t, r - size, t + thick], color);
    this.picture(group, line, [l + size, b, r - size, b - thick], color);
    this.picture(group, angle, [l, t, l + size, t + size], color);
    this.picture(group, angle, [r, t, r - size, t + size], color);
    this.picture(group, angle, [l, b, l + size, b - size], color);
    this.picture(group, angle, [r, b, r - size, b - size], color);
  }

  private textButton(n: UiNode, ui: XInterface): void {
    const [l, t, r, b] = this.place(n);
    const group = n.value("group") ?? "ICONS";
    const cap = b - t;
    const current = ui.current === n.name;
    this.picture(group, n.value("buttonleft") ?? "", [l, t, l + cap, b]);
    this.picture(group, n.value("buttonleft") ?? "", [r, t, r - cap, b]);
    this.picture(group, n.value("buttonmiddle") ?? "", [l + cap, t, r - cap, b]);
    if (current) {
      const glow = 128 + 40 * Math.sin(this.time * 4);
      this.picture(group, n.value("selectbuttonmiddle") ?? "", [l + cap, t, r - cap, b], [255, glow, glow, glow]);
    }
    const label = n.label ?? this.convert(n.value("string") ?? "");
    const fontName = n.value("font") ?? "interface_normal";
    const color = argb(n.selectable ? n.value("fontcolor") : n.value("unselectablefontcolor"), [255, 255, 255, 255]);
    const height = this.font(fontName)?.lineHeight ?? 16;
    this.text(fontName, label, (l + r) / 2, t + (b - t - height) / 2 + Number(n.value("stroffset") ?? 0), color, 2);
  }

  private scrollBar(n: UiNode, ui: XInterface): void {
    const [l, t, r, b] = this.place(n);
    const group = n.value("group") ?? "ICONS";
    const side = b - t;
    this.picture(group, n.value("leftpicture") ?? "", [l, t, l + side, b]);
    this.picture(group, n.value("rightpicture") ?? "", [r - side, t, r, b]);
    const name = ui.current === n.name ? n.value("selectcenterpicture") : n.value("centerpicture");
    this.picture(group, name ?? "", [l + side, t, r - side, b]);
  }

  /** Text to draw over every node this frame. */
  private readonly overlay: (() => void)[] = [];

  /** CXI_SCROLLIMAGE: a row of pictures with the current one in the middle. */
  private scrollImage(n: UiNode, ui: XInterface): void {
    const list = ui.root.path(n.name, false);
    if (!list) return;
    const spec = ui.grid(n.name);
    if (spec) return this.itemGrid(n, ui, list, spec);
    const [l, t, r] = this.place(n);
    const size = Number(list.get("ListSize") || 0);
    const current = Number(list.get("current") || 0);
    const [w, h] = numbers(n.value("imagesize"));
    const step = w + Number(n.value("wdelta") ?? 0);
    const middle = (l + r) / 2;
    const layers = Number(n.value("layerquantity") ?? 1);
    const groups = list.path("ImagesGroup", false);
    const fontA = n.value("font1") ?? "interface_normal";
    const fontB = n.value("font2") ?? "interface_normal";
    for (let d = -3; d <= 3; d++) {
      const i = ((current + d) % size + size) % size;
      if (!size || (Math.abs(d) > size / 2 && size < 7)) continue;
      const pic = list.path(`pic${i + 1}`, false);
      if (!pic) continue;
      const x = middle - w / 2 + d * step;
      const selected = d === 0;
      const rect: Rect = [x, t, x + w, t + h];
      for (let layer = 1; layer <= layers; layer++) {
        const image = pic.get(`img${layer}`);
        const taken = !image && layer === 1 ? ui.photos.get(pic.get("descr")) : undefined;
        const photo = taken && this.photo(taken);
        if (photo) {
          const color = argb(n.value("dwnormalcolorargb1"));
          this.corners(photo, rect, [0, 0, 0, 1, 1, 0, 1, 1], [color, color, color, color], 2);
          continue;
        }
        if (!image) {
          // BadPicture1: a save with no screenshot shows the disk.
          const bad = layer === 1 ? list.get("BadPicture1") : "";
          if (bad) this.sprite(bad, { rect, uv: [0, 0, 1, 1], color: argb(n.value("dwnormalcolorargb1")) });
          continue;
        }
        // texN counts the group list in order, whatever its entries are called.
        const group = [...(groups?.children.values() ?? [])][Number(pic.get(`tex${layer}`) || 0)]?.value ?? "";
        const offset = Number(n.value(`picoffset${layer}`) ?? 0); // m_pPicOffset moves a layer down
        const slot = layer === 1 ? 1 : 2;
        const color = argb(n.value(`dwnormalcolorargb${slot}`));
        // The middle picture pulses between its two colours, over blindDelay milliseconds each way.
        if (selected) {
          const other = argb(n.value(`dwselectcolorargb${slot}`));
          const k = 0.5 - 0.5 * Math.cos((this.time * Math.PI * 1000) / Number(n.value("blinddelay") ?? 400));
          color.forEach((c, i) => (color[i] = c + (other[i] - c) * k));
        }
        this.picture(group, image, [rect[0], rect[1] + offset, rect[2], rect[3] + offset], color);
      }
      const first = pic.get("str1");
      const shownFirst = first.startsWith("#") ? first.slice(1) : this.convert(first);
      this.text(fontA, shownFirst, (rect[0] + rect[2]) / 2, t + Number(n.value("dwyoffset1") ?? 0), argb(n.value("dwforecolor1"), [255, 255, 255, 255]), 2);
      const second = pic.get("str2");
      if (second) {
        const shownSecond = second.startsWith("#") ? second.slice(1) : this.convert(second);
        this.text(fontB, shownSecond, (rect[0] + rect[2]) / 2, t + Number(n.value("dwyoffset2") ?? 0), argb(n.value("dwforecolor2"), [255, 255, 255, 255]), 2);
      }
    }
    if (size) {
      const [group, name] = (n.value("border") ?? "ICONS,select border").split(",").map((s) => s.trim());
      this.picture(group, name, [middle - w / 2, t, middle + w / 2, t + h]);
    }
  }

  /** PotcGridDraw: the same list as a page of tiles, each with its counts in the corners. */
  private itemGrid(n: UiNode, ui: XInterface, list: Obj, spec: GridSpec): void {
    const size = Number(list.get("ListSize") || 0);
    const current = Number(list.get("current") || 0);
    const first = ui.gridTop(n.name);
    const groups = [...(list.path("ImagesGroup", false)?.children.values() ?? [])];
    const groupOf = (tex: string) => groups[Number(tex || 0)]?.value ?? "";
    const white = [255, 255, 255, 255];
    const green = [255, 110, 255, 110];
    const [ox, oy] = placeRect([0, 0, 0, 0]);
    for (let k = 0; k < spec.cols * spec.rows; k++) {
      const entry = first + k < size ? list.path(`pic${first + k + 1}`, false) : null;
      if (!entry) continue;
      const left = ox + spec.x + (k % spec.cols) * GRID_CELL;
      const top = oy + spec.y + Math.floor(k / spec.cols) * GRID_CELL;
      const image = entry.get(`img${spec.layer}`);
      const group = groupOf(entry.get(`tex${spec.layer}`));
      if (image && group) this.picture(group, image, [left + GRID_PAD, top + GRID_PAD, left + GRID_CELL - GRID_PAD, top + GRID_CELL - GRID_PAD]);
      const flag = spec.flag ? entry.get(`img${spec.flag}`) : "";
      const flagGroup = spec.flag ? groupOf(entry.get(`tex${spec.flag}`)) : "";
      // A layer of the tile, with the tick in its lower right corner. The game's size is hard to read, so double it
      // from that corner: the rest of the picture is clear.
      const right = left + GRID_CELL - GRID_PAD;
      const bottom = top + GRID_CELL - GRID_PAD;
      const flagSize = (right - left - GRID_PAD) * GRID_FLAG_SCALE;
      if (flag && flagGroup) this.picture(flagGroup, flag, [right - flagSize, bottom - flagSize, right, bottom]);
      const counts = spec.counts ? ui.gridCounts(spec.counts, entry) : null;
      const baseline = top + GRID_CELL - 18;
      const theirs = counts?.number ?? (counts?.theirs !== undefined ? (counts.theirs ? String(counts.theirs) : "") : countOf(entry.get("str1")));
      if (theirs && theirs !== "0") this.text("bold_numbers", theirs, left + GRID_CELL - GRID_PAD, baseline, white, 1, 0.6);
      // In the corner above, not beside it: two four-figure numbers do not fit across a tile.
      if (counts?.mine) this.text("bold_numbers", String(counts.mine), left + GRID_CELL - GRID_PAD, top + GRID_PAD, green, 1, 0.6);
    }
    const page = rowText(spec, first, size);
    if (page) this.text("interface_normal", page, ox + spec.x + spec.cols * GRID_CELL, oy + spec.y - 16, white, 1, 0.75);
    const middle = ox + 320;
    const under = oy + 168;
    // The panels draw after the list and would cover these, so they wait for the end of the frame.
    if (spec.counts && spec.counts !== "caliber") this.overlay.push(() => this.text("interface_normal", "Green number: yours     White number: seller's", middle, under, white, 2, 0.75));
    if (spec.caption && size) {
      const name = list.path(`pic${current + 1}`, false)?.get(spec.caption) ?? "";
      this.overlay.push(() => this.text("interface_normal", name.startsWith("#") ? name.slice(1) : this.convert(name), middle, under - 3, white, 2, 0.8));
    }
    if (!size) return;
    const k = current - first;
    const left = ox + spec.x + (k % spec.cols) * GRID_CELL;
    const top = oy + spec.y + Math.floor(k / spec.cols) * GRID_CELL;
    this.picture("ICONS", "select border", [left, top, left + GRID_CELL, top + GRID_CELL]);
  }

  /** The list entry of a grid under a canvas point, or -1. */
  gridCellAt(n: UiNode, ui: XInterface, x: number, y: number): number {
    const spec = ui.grid(n.name);
    if (!spec) return -1;
    const [ax, ay] = this.toArea(x, y);
    const [ox, oy] = placeRect([0, 0, 0, 0]);
    const size = Number(ui.root.path(n.name, false)?.get("ListSize") || 0);
    return cellAt(spec, ui.gridTop(n.name), size, ax + AREA_X - ox, ay + AREA_Y - oy);
  }

  /** CXI_LINECOLLECTION: thin lines between two points, one colour each. */
  private lines(n: UiNode): void {
    for (const line of n.values("line")) {
      const m = /\((\d+),(\d+)\)-\((\d+),(\d+)\)/.exec(line);
      if (!m) continue;
      const [x1, y1, x2, y2] = m.slice(1).map(Number);
      const [l, t, r, b] = placeRect([Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]);
      const color = argb(field(line, "col"), [255, 255, 255, 255]);
      this.corners(this.device.white, [l, t, Math.max(r, l + 1), Math.max(b, t + 1)], [0, 0, 0, 1, 1, 0, 1, 1], [color, color, color, color], 1);
    }
  }

  /** CXI_STATUSLINE: the filled picture up to Value of Max, the empty one after. */
  private statusLine(n: UiNode, ui: XInterface): void {
    const line = ui.root.path(`StatusLine.${n.name}`, false);
    if (!line) return;
    const [l, t, r, b] = this.place(n);
    const min = Number(line.get("Min")) || 0;
    const span = (Number(line.get("Max")) || 0) - min;
    const share = span > 0 ? Math.max(0, Math.min(1, ((Number(line.get("Value")) || 0) - min) / span)) : 0;
    const group = n.value("groupname") ?? "ICONS";
    this.picture(group, n.value("emptypicture") ?? "", [l, t, r, b]);
    this.picture(group, n.value("filledpicture") ?? "", [l, t, l + (r - l) * share, b]);
  }

  /** CXI_CHANGER: a pulsing frame on the current place of its list. */
  private changer(n: UiNode, ui: XInterface): void {
    const place = n.values("place")[Number(ui.root.get(`${n.name}.current`)) || 0];
    if (!place) return;
    const [l, t, r, b] = placeRect(numbers(place) as Rect);
    const k = 0.5 - 0.5 * Math.cos(this.time * Math.PI);
    const color = [Math.round(40 + 60 * k), 255, 255, 255];
    this.corners(this.device.white, [l, t, r, b], [0, 0, 0, 1, 1, 0, 1, 1], [color, color, color, color], 1);
  }

  /** The place of a CHANGER under a canvas point, or -1. */
  changerPlaceAt(n: UiNode, x: number, y: number): number {
    const [ax, ay] = this.toArea(x, y);
    return n.values("place").findIndex((p) => {
      const [l, t, r, b] = numbers(p);
      return ax >= l && ax <= r && ay >= t && ay <= b;
    });
  }

  /** m_imgRect for one slot of a FOURIMAGES node. */
  private fourRect(n: UiNode, slot: number): Rect {
    const [l, t, r, b] = numbers(n.value(`position${slot + 1}`));
    return placeRect([l, t, r, b]);
  }

  /** CXI_FOURIMAGE::Draw: back pictures, the select border, front pictures, then the strings. */
  private fourImages(n: UiNode, ui: XInterface): void {
    const four = ui.root.path("FourImage", false);
    if (!four) return;
    const groups = [...(four.path("ImagesGroup", false)?.children.values() ?? [])].map((g) => g.value);
    const selected = Number(four.get("current") || 0);
    const active = ui.current.toLowerCase() === n.name.toLowerCase();
    const base = argb(n.value("commoncolor"));
    const delay = Number(n.value("wblinddelay") ?? 500) / 1000 || 0.5;
    const phase = (this.time / delay) % 2;
    const k = phase > 1 ? 2 - phase : phase;
    const dark = argb(n.value("darkselectcol"));
    const light = argb(n.value("lightselectcol"));
    const color = (i: number) => (i === selected && active ? dark.map((c, j) => c + (light[j] - c) * k) : base);
    const layer = (i: number, which: 1 | 2) => {
      const pic = four.path(`pic${i + 1}`, false);
      const tex = pic?.get(`tex${which}`);
      if (!pic || tex === undefined || tex === "") return;
      const group = groups[Number(tex)];
      if (group === undefined) return;
      const image = pic.get(`img${which}`);
      if (image) this.picture(group, image, this.fourRect(n, i), color(i));
      else {
        const bad = four.get(which === 1 ? "BadOnePicture" : "BadTwoPicture");
        if (bad) this.sprite(bad, { rect: this.fourRect(n, i), uv: [0, 0, 1, 1], color: color(i) });
      }
    };
    for (let i = 0; i < 4; i++) layer(i, 1);
    if (active) {
      const [group, name] = (n.value("border") ?? "ICONS,select border").split(",").map((s) => s.trim());
      this.picture(group, name, this.fourRect(n, selected));
    }
    for (let i = 0; i < 4; i++) layer(i, 2);
    for (let i = 0; i < 4; i++) {
      const rect = this.fourRect(n, i);
      const pic = four.path(`pic${i + 1}`, false);
      for (const which of [1, 2]) {
        const spec = n.value(which === 1 ? "onestring" : "twostring");
        const raw = pic?.get(`str${which}`);
        if (!spec || !raw) continue;
        const off = /off:\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/.exec(spec);
        const dx = Number(off?.[1] ?? 0);
        const dy = Number(off?.[2] ?? 0);
        const font = /font:([^,]+)/.exec(spec)?.[1]?.trim() ?? "interface_normal";
        const shown = raw.startsWith("#") ? raw.slice(1) : this.convert(raw);
        this.text(font, shown, (rect[0] + rect[2]) / 2 + dx, rect[1] + dy, [255, 255, 255, 255], dx > 0 ? 1 : dx < 0 ? 0 : 2);
      }
    }
  }

  /** FindClickedImageNum: which picture of a SCROLLIMAGE is under a canvas point, counted from the middle. */
  scrollSlotAt(n: UiNode, x: number, y: number): number | null {
    const [ax, ay] = this.toArea(x, y);
    const [l, t, r] = this.place(n);
    const [w, h] = numbers(n.value("imagesize"));
    const step = w + Number(n.value("wdelta") ?? 0);
    const sx = ax + AREA_X - (l + r) / 2;
    const sy = ay + AREA_Y;
    if (sy < t || sy > t + h) return null;
    const slot = Math.round(sx / step);
    return Math.abs(sx - slot * step) <= w / 2 && Math.abs(slot) <= 3 ? slot : null;
  }

  /** The slot of a FOURIMAGES node under a canvas point, or -1. */
  fourSlotAt(n: UiNode, x: number, y: number): number {
    const [ax, ay] = this.toArea(x, y);
    for (let i = 0; i < 4; i++) {
      const [l, t, r, b] = this.fourRect(n, i).map((v, j) => v - (j % 2 ? AREA_Y : AREA_X));
      if (ax >= l && ax <= r && ay >= t && ay <= b) return i;
    }
    return -1;
  }

  /** CXI_LRCHANGER: two arrows with shadows. The selected one pulses between the select colours. */
  private lrChanger(n: UiNode, ui: XInterface): void {
    const [l, t, r, b] = this.place(n);
    const space = Number(n.value("spacewidth") ?? 0);
    const group = n.value("group") ?? "ICONS";
    const [sx, sy] = numbers(n.value("shadowoffset"));
    const shadow = argb(n.value("shadowcolor"));
    let face = argb(n.value("facecolor"));
    if (ui.current.toLowerCase() === n.name.toLowerCase()) {
      const delay = Number(n.value("blinddelay") ?? 400) / 1000 || 0.4;
      const phase = (this.time / delay) % 2;
      const k = phase > 1 ? 2 - phase : phase;
      const dark = argb(n.value("darkselectcolor"));
      const light = argb(n.value("lightselectcolor"));
      face = dark.map((c, i) => c + (light[i] - c) * k);
    }
    const left: Rect = [l, t, l + (r - l - space) / 2, b];
    const right: Rect = [l + (r - l + space) / 2, t, r, b];
    for (const [rect, name] of [[left, n.value("lpicture")], [right, n.value("rpicture")]] as [Rect, string | undefined][]) {
      this.picture(group, name ?? "", [rect[0] + (sx ?? 0), rect[1] + (sy ?? 0), rect[2] + (sx ?? 0), rect[3] + (sy ?? 0)], shadow);
      this.picture(group, name ?? "", rect, face);
    }
  }

  private collection(n: UiNode): void {
    const group = n.value("groupname") ?? "ICONS";
    for (const line of n.values("picture")) {
      const name = line.split(",")[0].trim();
      const pos = field(line, "pos");
      if (!pos) continue;
      this.picture(group, name, placeRect(rectOf(pos)), argb(field(line, "col")));
    }
  }

  private stringCollection(n: UiNode, ui: XInterface): void {
    for (const line of n.values("string")) {
      const key = line.split(",")[0].trim();
      const [x, y] = numbers(field(line, "pos"));
      const state = field(line, "state") ?? "";
      const scale = Number(field(line, "scale") ?? 1);
      const color = argb(field(line, "fc"), [255, 255, 255, 255]);
      const [px, py] = placeRect([x, y, x, y]);
      const flags = state.toUpperCase();
      this.text(field(line, "font") ?? "interface_normal", this.convert(key), px, py, color, flags.includes("C") ? 2 : flags.includes("R") ? 1 : 0, scale);
    }
    for (const s of n.added?.values() ?? []) {
      const [px, py] = placeRect([s.x, s.y, s.x, s.y]);
      const line = ui.root.get(`strings.${s.name}`);
      const font = this.font(s.font);
      const wide = font && s.width ? textWidth(font, line, s.scale) : 0; // one too long for its place is drawn smaller
      const color = [24, 16, 8, 0].map((shift) => (s.color >>> shift) & 255);
      this.text(s.font, line, px, py, color, s.align, wide > s.width ? (s.scale * s.width) / wide : s.scale);
    }
  }

  private formatted(n: UiNode, ui: XInterface): void {
    const list = ui.textList(n.name);
    if (list) return this.textList(n, ui, list);
    const fontName = n.value("font") ?? "interface_normal";
    const font = this.font(fontName);
    if (!font || !n.text) return;
    const [l, t, r] = this.place(n);
    const scale = Number(n.value("fontscale") ?? 1);
    const space = Number(n.value("linespace") ?? font.lineHeight);
    const centred = (n.value("alignment") ?? "").toLowerCase() === "center";
    const color = argb(n.value("color"), [255, 255, 255, 255]);
    wrapText(font, n.text, r - l, scale).forEach((line, i) => {
      this.text(fontName, line, centred ? (l + r) / 2 : l, t + i * space, color, centred ? 2 : 0, scale);
    });
  }

  /** CXI_FORMATEDTEXT with groups: rows lineSpace high, the chosen one lit by the `bigbutton` sequence. */
  private textList(n: UiNode, ui: XInterface, list: TextList): void {
    const fontName = n.value("font") ?? "interface_normal";
    const [l, t, r] = this.place(n);
    const space = Number(n.value("linespace") ?? 32);
    const color = argb(n.value("color"), [255, 255, 255, 255]);
    const scale = Number(n.value("fontscale") ?? 1);
    const centred = (n.value("alignment") ?? "").toLowerCase() === "center";
    const x = l + Number(n.value("leftoffset") ?? 0);
    // xi_formttext.cpp: the text starts at the box, and the light behind a row upOffset above its text.
    const up = Number(n.value("upoffset") ?? 0);
    for (let i = 0; i < ui.listRows(n) && list.first + i < list.groups.length; i++) {
      const group = list.first + i;
      const y = t - up + i * space;
      if (group === list.sel && ui.current === n.name) this.bigButton([l, y, r, y + space]);
      this.text(fontName, list.groups[group], centred ? (l + r) / 2 : x, y + up, color, centred ? 2 : 0, scale);
    }
  }

  /** TextureSequence.ini's BIGBUTTON: 64 frames of back.tga, 100 ms each. */
  private bigButton(rect: Rect): void {
    const frame = Math.floor(this.time / 0.1) % 64;
    const [u, v] = [(frame % 8) / 8, Math.floor(frame / 8) / 8];
    this.sprite("TextureSequence\\Back.tga", { rect, uv: [u, v, u + 1 / 8, v + 1 / 8], color: [255, 128, 128, 128] });
  }

  /** CXI_SCROLLER: a track with end caps and a roller where the list stands. */
  private scroller(n: UiNode, ui: XInterface): void {
    const [l, t, r, b] = this.place(n);
    const tex = n.value("basetexture") ?? "interfaces\\icons.tga";
    const [u0, v0, u1, v1] = numbers(n.value("scrolltexpos"));
    const capV = Number(n.value("begendtexsize") ?? 0.0835);
    const cap = Number(n.value("begendbasesize") ?? 21);
    const color = [255, 128, 128, 128];
    this.sprite(tex, { rect: [l, t, r, t + cap], uv: [u0, v0, u1, v0 + capV], color });
    this.sprite(tex, { rect: [l, t + cap, r, b - cap], uv: [u0, v0 + capV, u1, v1 - capV], color });
    this.sprite(tex, { rect: [l, b - cap, r, b], uv: [u0, v1 - capV, u1, v1], color });
    const [ru0, rv0, ru1, rv1] = numbers(n.value("rolltexpos"));
    const height = Number(n.value("rollerheight") ?? 21);
    const y = t + (ui.scrollers.get(n.name.toLowerCase()) ?? 0) * (b - t - height);
    this.sprite(n.value("rollertexture") ?? tex, { rect: [l, y, r, y + height], uv: [ru0, rv0, ru1, rv1], color });
  }

  /** The row of a text list under a canvas point, or -1. */
  textRowAt(n: UiNode, y: number, canvasX: number): number {
    const [, ay] = this.toArea(canvasX, y);
    const top = this.place(n)[1] - AREA_Y - Number(n.value("upoffset") ?? 0);
    return Math.floor((ay - top) / Number(n.value("linespace") ?? 32));
  }

  /** Where on a scroller's track a canvas point is, 0 to 1, with the roller's middle under it. */
  scrollerAt(n: UiNode, x: number, y: number): number {
    const [, ay] = this.toArea(x, y);
    const [, t, , b] = this.place(n);
    const height = Number(n.value("rollerheight") ?? 21);
    return Math.max(0, Math.min(1, (ay + AREA_Y - t - height / 2) / (b - t - height)));
  }

  /** CXI_CONTEXTHELP: a framed line saying what the current node does. */
  private contextHelp(n: UiNode, ui: XInterface): void {
    const [l, t, r, b] = this.place(n);
    const { white } = this.device;
    const box = (rect: Rect, color: number[]) => this.corners(white, rect, [0, 0, 0, 1, 1, 0, 1, 1], [color, color, color, color], 1);
    const edge = argb(n.value("bordercolor"));
    box([l, t, r, b], argb(n.value("color")));
    box([l, t, r, t + 1], edge);
    box([l, b - 1, r, b], edge);
    box([l, t, l + 1, b], edge);
    box([r - 1, t, r, b], edge);
    const fontName = n.value("font") ?? "interface_normal";
    const height = this.font(fontName)?.lineHeight ?? 16;
    const line = this.convert(ui.helpKey(n));
    const font = this.font(fontName);
    // CXI_CONTEXTHELP draws at 0.8, and smaller when a line would not fit.
    const full = font ? textWidth(font, line, 0.8) : 0;
    const scale = full > r - l - 8 ? (0.8 * (r - l - 8)) / full : 0.8;
    this.text(fontName, line, (l + r) / 2, t + (b - t - height * scale) / 2, argb(n.value("fontcolor"), [255, 255, 255, 255]), 2, scale);
  }

  private drawNode(n: UiNode, ui: XInterface): void {
    switch (n.kind) {
      case "CONTEXTHELP":
        this.contextHelp(n, ui);
        break;
      case "SLIDEPICTURE": {
        const [ul, vt, ur, vb] = numbers(n.value("texturerect"));
        const shift = (this.time * Number(numbers(n.value("speed"))[1] ?? 0)) % 1;
        const color = argb(n.value("color"));
        const spin = numbers(n.value("rotate"))[0] ?? 0;
        const texture = this.texture(n.value("texturename") ?? "");
        // iRotate technique pictures turn about their middle.
        if (texture && (n.value("techniquename") ?? "").toLowerCase() === "irotate") {
          const a = this.time * spin * Math.PI * 2;
          const corner = (x: number, y: number) => [0.5 + x * Math.cos(a) - y * Math.sin(a), 0.5 + x * Math.sin(a) + y * Math.cos(a)];
          const uv = [...corner(-0.5, -0.5), ...corner(-0.5, 0.5), ...corner(0.5, -0.5), ...corner(0.5, 0.5)];
          this.corners(texture, this.place(n), uv, [color, color, color, color], 2);
        } else this.sprite(n.value("texturename") ?? "", { rect: this.place(n), uv: [ul + shift, vt, ur + shift, vb], color });
        break;
      }
      case "PICTURE": {
        const uv = n.value("texturerect") ? (numbers(n.value("texturerect")) as Rect) : ([0, 0, 1, 1] as Rect);
        const file = n.picture ?? n.value("texturename") ?? "";
        if (file) this.sprite(file, { rect: this.place(n), uv, color: argb(n.value("color")) });
        break;
      }
      case "RECTANGLE":
        this.rectangle(n);
        break;
      case "BOUNDER":
        this.bounder(n);
        break;
      case "TITLE": {
        const [l, t, r, b] = this.place(n);
        this.picture(n.value("imggroupname") ?? "ICONS", n.value("titletiled") ?? "", [l, t, r, b], argb(n.value("imagecolor")));
        const raw = ui.root.get("title");
        const title = raw.startsWith("#") ? raw.slice(1) : this.convert(raw);
        const fontName = n.value("font") ?? "interface_title";
        const height = this.font(fontName)?.lineHeight ?? 24;
        this.text(fontName, title, (l + r) / 2, t + (b - t - height) / 2, argb(n.value("fontcolor"), [255, 255, 255, 255]), 2);
        break;
      }
      case "IMAGECOLLECTION":
        this.collection(n);
        break;
      case "STRINGCOLLECTION":
        this.stringCollection(n, ui);
        break;
      case "BUTTON":
        if (n.value("videotexture")) this.skillPointer(n);
        else this.picture(n.value("group") ?? "ICONS", n.value("picture") ?? "", this.place(n));
        break;
      case "QUESTTITLE":
        this.questTitles(n, ui);
        break;
      case "QUESTTEXT":
        this.questText(n, ui);
        break;
      case "TEXTBUTTON":
        this.textButton(n, ui);
        break;
      case "SCROLLIMAGE":
        this.scrollImage(n, ui);
        break;
      case "SCROLLBAR":
        this.scrollBar(n, ui);
        break;
      case "LRCHANGER":
        this.lrChanger(n, ui);
        break;
      case "FOURIMAGES":
        this.fourImages(n, ui);
        break;
      case "LINECOLLECTION":
        this.lines(n);
        break;
      case "STATUSLINE":
        this.statusLine(n, ui);
        break;
      case "CHANGER":
        this.changer(n, ui);
        break;
      case "FORMATEDTEXT":
        this.formatted(n, ui);
        break;
      case "SCROLLER":
        this.scroller(n, ui);
        break;
    }
  }

  /** Canvas pixels to the 640x480 area the .ini positions use. */
  toArea(x: number, y: number): [number, number] {
    return [(x - this.originX) / this.scale - AREA_X, (y - this.originY) / this.scale - AREA_Y];
  }

  /** The top node under a point that has a command for it. */
  hit(ui: XInterface, x: number, y: number): UiNode | null {
    const [ax, ay] = this.toArea(x, y);
    for (let i = ui.nodes.length - 1; i >= 0; i--) {
      const n = ui.nodes[i];
      if (!n.use || !n.selectable || !n.value("command") || ui.hiddenByGrid(n) || !ui.reachable(n)) continue;
      if (n.kind === "FOURIMAGES") {
        if (this.fourSlotAt(n, x, y) >= 0) return n;
        continue;
      }
      if (n.kind === "CHANGER") {
        if (this.changerPlaceAt(n, x, y) >= 0) return n;
        continue;
      }
      if (!n.value("position")) continue;
      const [l, t, r, b] = this.place(n).map((v, j) => v - (j % 2 ? AREA_Y : AREA_X));
      const up = ui.textList(n.name) ? Number(n.value("upoffset") ?? 0) : 0; // its first row starts above the box
      if (ax >= l && ax <= r && ay >= t - up && ay <= b) return n;
    }
    return null;
  }

  draw(ui: XInterface, dt: number, w: number, h: number): void {
    this.time += dt;
    this.scale = Math.min(w / SCREEN_W, h / SCREEN_H);
    this.originX = (w - SCREEN_W * this.scale) / 2;
    this.originY = (h - SCREEN_H * this.scale) / 2;
    this.device.resize(w, h);
    this.device.clear(false);
    for (const n of ui.nodes) if (n.use && !ui.hiddenByGrid(n)) this.drawNode(n, ui);
    for (const draw of this.overlay.splice(0)) draw();
    if (ui.gridHover) this.text("interface_normal", ui.gridHover, placeRect([0, 0, 0, 0])[0] + 320, placeRect([0, 0, 0, 0])[1] + 170, [255, 255, 255, 255], 2, 0.8);
    for (const s of ui.strings.values()) {
      if (!s.enabled) continue;
      const [x, y] = placeRect([s.x, s.y, s.x, s.y]);
      this.text(s.font, ui.stringText(s), x, y, fromInt(s.color), s.align, s.scale);
    }
    for (const image of ui.images.values()) {
      const tex = ui.root.get(`pictures.${image.name}.tex`);
      if (tex) this.picture(tex, ui.root.get(`pictures.${image.name}.pic`), placeRect([image.left, image.top, image.right, image.bottom]));
    }
  }

  /** One 1024x256 cell of dialog.tga to a rectangle in the dialog's 640x480 space. */
  private dialogSprite(px: number[], uv: number[], sx: number, sy: number): void {
    const white = [255, 255, 255, 255];
    const [l, t, r, b] = uv;
    const texture = this.texture("dialog\\dialog.tga");
    if (!texture) return;
    const u = [l / 1024, t / 256, l / 1024, b / 256, r / 1024, t / 256, r / 1024, b / 256];
    this.device.quad(texture, [px[0] * sx, px[0] * sx, px[2] * sx, px[2] * sx], [px[1] * sy, px[3] * sy, px[1] * sy, px[3] * sy], u, [white, white, white, white], 1);
  }

  /** LegacyDialog::Realize, with a portrait in the window where the original shows a talking head. */
  private drawDialog(d: DialogView, w: number, h: number): void {
    const main = this.font("dialog2");
    const sub = this.font("dialog3");
    if (!main || !sub) return;
    const sx = w / 640;
    const sy = h / 480;
    const limit = 570 * sx;
    // The window grows upward with the text. A long speech would run behind the portrait, so the type shrinks until
    // the top edge stays under it (the portrait ends at 216 in this 640x480 space).
    const layout = (fontScale: number) => {
      const lineH = main.lineHeight * fontScale;
      const lines = wrapText(main, d.text, limit, fontScale);
      const links = d.links.map((text) => wrapText(sub, text, limit, fontScale));
      const linksH = links.reduce((n, l) => n + l.length, 0) * lineH;
      const rows = Math.floor((lines.length * lineH + linksH) / sy / DIALOG_LINE) + (linksH ? 1 : 0);
      return { fontScale, lineH, lines, links, linksH, rows };
    };
    let fit = layout(h / 600); // text is laid out in pixels from here on
    for (let i = 0; i < 8 && 425 - DIALOG_LINE * fit.rows < 222; i++) fit = layout(fit.fontScale * 0.9);
    const { fontScale, lineH, lines, links, linksH, rows } = fit;

    this.dialogSprite([-39, -39, 169, 216], [0, 0, 208, 255], sx, sy);
    this.dialogSprite([169, -39, 678, 79], [208, 0, 757, 118], sx, sy);
    this.dialogSprite([-39, 451, 678, 518], [209, 189, 1023, 255], sx, sy);
    for (let i = 0; i < rows; i++) this.dialogSprite([-39, 425 - DIALOG_LINE * i, 678, 451 - DIALOG_LINE * i], [209, 155, 1023, 186], sx, sy);
    this.dialogSprite([-39, 425 - DIALOG_LINE * rows, 678, 451 - DIALOG_LINE * rows], [209, 119, 1023, 156], sx, sy);
    if (linksH) this.dialogSprite([35, 445 - linksH / sy, 605, 462 - linksH / sy], [209, 94, 602, 116], sx, sy);

    this.dialogSprite([29, 25, 147, 37], [904, 91, 1023, 103], sx, sy);
    this.dialogSprite([29, 173, 146, 185], [904, 105, 1023, 116], sx, sy);

    const nameFont = this.font("interface_title");
    if (nameFont) this.text("interface_title", d.speaker, 168 * sx, 28 * sy, [255, 255, 255, 255], 0, fontScale);
    const textTop = (445 - rows * DIALOG_LINE) * sy;
    lines.forEach((line, i) => this.text("dialog2", line, 35 * sx, textTop + i * lineH, [255, 255, 255, 255], 0, fontScale));

    this.dialogRows = [];
    let y = 450 * sy - linksH;
    links.forEach((wrapped, i) => {
      const color = i === d.selected ? [255, 255, 255, 255] : [255, 127, 127, 127];
      this.dialogRows.push([y, y + wrapped.length * lineH]);
      for (const line of wrapped) {
        this.text("dialog3", line, 35 * sx, y, color, 0, fontScale);
        y += lineH;
      }
    });
  }

  /** Which answer is under a canvas row, from the last dialog drawn. */
  dialogAnswerAt(y: number): number {
    return this.dialogRows.findIndex(([top, bottom]) => y >= top && y < bottom);
  }

  private drawMapLabels(labels: MapLabel[], w: number, h: number, scale: number): void {
    const placed: { label: MapLabel; box: LabelBox; font: Font; iconW: number; iconH: number }[] = [];
    for (const label of labels) {
      const font = this.font(label.font ?? "dialog2");
      if (!font) continue;
      if (!label.pivot) {
        this.text(label.font ?? "dialog2", label.text, label.x * w, label.y * h, [255, 255, 255, 255], 2, scale);
        continue;
      }
      const iconW = label.icon ? label.icon.width * scale : 0;
      const iconH = label.icon ? label.icon.height * scale : 0;
      const bw = iconW + textWidth(font, label.text, scale);
      const bh = Math.max(iconH, font.lineHeight * scale);
      placed.push({ label, font, iconW, iconH, box: { x: label.x * w - label.pivot[0] * bw, y: label.y * h - label.pivot[1] * bh, w: bw, h: bh } });
    }
    const groups = new Map<number, LabelBox[]>();
    for (const p of placed) {
      const g = p.label.group ?? -1;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(p.box);
    }
    for (const boxes of groups.values()) separateLabels(boxes);
    for (const { label, box, font, iconW, iconH } of placed) {
      const a = Math.round(255 * (label.alpha ?? 1));
      if (a < 1) continue;
      const icon = label.icon;
      if (icon && icon.row >= 0) {
        const u = icon.frame / icon.frames;
        const v = icon.row / icon.rows;
        const top = box.y + (box.h - iconH) / 2;
        this.sprite(icon.texture, { rect: [box.x, top, box.x + iconW, top + iconH], uv: [u, v, u + 1 / icon.frames, v + 1 / icon.rows], color: [a, 128, 128, 128] });
      }
      this.glyphs(font, label.text, box.x + iconW, box.y + (box.h - font.lineHeight * scale) / 2, [a, 255, 255, 255], scale);
    }
  }

  /**
   * BattleInterface.CommandShowParam: 64 by 64 icons 4 apart from the left at 80 above the bottom, five at most in
   * view, the chosen one lit, its note above it and any count over it, and arrows where more lie to either side.
   */
  private commandRowStart(menu: { icons: MenuIcon[]; index: number }): number {
    return Math.max(0, Math.min(menu.index - 4, menu.icons.length - 5));
  }

  /** Hit-test the same 640 by 480 HUD coordinates used to draw the command row. */
  commandAt(menu: { icons: MenuIcon[]; index: number }, x: number, y: number): number | "left" | "right" | null {
    if (y < 400 || y >= 464) return null;
    const from = this.commandRowStart(menu);
    if (from > 0 && x >= 4 && x < 12) return "left";
    if (from + 5 < menu.icons.length && x >= 356 && x < 364) return "right";
    const offset = x - 16;
    const slot = Math.floor(offset / 68);
    return slot >= 0 && slot < 5 && offset % 68 < 64 && from + slot < menu.icons.length ? from + slot : null;
  }

  private drawCommands(menu: { icons: MenuIcon[]; index: number }, sx: number, sy: number, fontScale: number): void {
    const neutral = [255, 128, 128, 128];
    const shown = 5;
    const from = this.commandRowStart(menu);
    const top = (480 - 80) * sy;
    const left = 16 * sx;
    const step = (64 + 4) * sx;
    const visible = menu.icons.slice(from, from + shown);
    visible.forEach((icon, i) => {
      const x = left + i * step;
      const lit = from + i === menu.index;
      const [l, t, r, b] = lit ? icon.lit : icon.normal;
      this.sprite(icon.texture, { rect: [x, top, x + 64 * sx, top + 64 * sy], uv: [l, t, r, b], color: neutral });
      if (icon.count !== undefined) this.text("bold_numbers", String(icon.count), x + 32 * sx, top + (64 - 26) * sy, [255, 255, 255, 255], 2, fontScale);
      if (lit && icon.note) this.text("interface_normal", icon.note, x, top - 28 * sy, [255, 255, 255, 255], 0, fontScale);
    });
    // lr_buttons.tga: the left arrow over the right one's half.
    const arrow = (x: number, right: boolean) =>
      this.sprite("battle_interface\\lr_buttons.tga", { rect: [x, top, x + 8 * sx, top + 64 * sy], uv: right ? [0.5, 0, 1, 1] : [0, 0, 0.5, 1], color: neutral });
    if (from > 0) arrow(left - 12 * sx, false);
    if (from + shown < menu.icons.length) arrow(left + shown * step, true);
  }

  /**
   * InitActivePerkShower's PosRect: from 16+132 in from the right and 200 down, 64 by 64 icons 4 apart, as many
   * across as the 132 holds and then the next row down.
   */
  private drawPerks(perks: { texture: string; uv: [number, number, number, number] }[], sx: number, sy: number): void {
    const left = 640 - 16 - 132;
    const across = Math.floor((132 + 4) / (64 + 4));
    perks.forEach((p, i) => {
      const x = (left + (i % across) * 68) * sx;
      const y = (200 + Math.floor(i / across) * 68) * sy;
      this.sprite(p.texture, { rect: [x, y, x + 64 * sx, y + 64 * sy], uv: p.uv, color: [255, 128, 128, 128] });
    });
  }

  /** BLI_SetShowParameters and CreateLandActionsEnvironment. The icons use pixel offsets. */
  private drawHud(hud: HudView, w: number, h: number): void {
    // LandInterface uses pixel offsets even at 1024x768.
    const map = !!hud.labels?.length;
    const sx = map ? w / 640 : 1;
    const sy = map ? h / 480 : 1;
    const neutral = [255, 128, 128, 128];
    if (hud.action >= 0) {
      const u = hud.action / 8;
      this.sprite("battle_interface\\land_fast_commands.tga", { rect: [16 * sx, 16 * sy, 80 * sx, 80 * sy], uv: [u, 0, u + 1 / 8, 1], color: neutral });
    }
    if (hud.navigator) this.drawNavigator(hud.navigator, w);
    if (hud.seaAction !== undefined && hud.seaAction >= 0) {
      const u = (hud.seaAction % 8) / 8; // horzQ 8, vertQ 4
      const v = Math.floor(hud.seaAction / 8) / 4;
      this.sprite("battle_interface\\cicons_command.tga", { rect: [16 * sx, 16 * sy, 80 * sx, 80 * sy], uv: [u, v, u + 1 / 8, v + 1 / 4], color: neutral });
    }
    const fontScale = h / 600;
    if (hud.perks?.length) this.drawPerks(hud.perks, sx, sy);
    if (hud.log) {
      // CreateLogEnvironment: from (88, 16), in interface_normal, white.
      for (const line of hud.log) this.text("interface_normal", line.text, 88 * sx, (16 + line.y) * sy, [Math.round(255 * line.alpha), 255, 255, 255], 0, fontScale);
    } else if (hud.message) this.text("interface_normal", hud.message, 88 * sx, 16 * sy, [255, 255, 255, 255], 0, fontScale);
    // The port's own prompt, kept clear of the log under it.
    const below = hud.log?.length ? 16 + Math.max(...hud.log.map((l) => l.y)) + 28 : 56;
    if (hud.prompt) this.text("interface_normal", hud.prompt, 88 * sx, Math.max(56, below) * sy, [255, 255, 200, 100], 0, fontScale);

    if (hud.guide) this.text("interface_normal", hud.guide, w / 2, h - 34 * sy, [255, 255, 200, 100], 2, fontScale);
    this.drawMapLabels(hud.labels, w, h, fontScale);

    const left = 16 * sx;
    const top = h - 80 * sy;
    const size = 64;
    if (hud.commands) return this.drawCommands(hud.commands, w / 640, h / 480, fontScale);
    if (hud.shipIcon) {
      // indicators.tga: three bright rows over three dark ones.
      const draw = ({ texture, rect, hull, sail, crew }: { texture: string; rect: Rect; hull: number; sail: number; crew: number }, x: number) => {
        this.sprite(texture, { rect: [x, top, x + size * sx, top + size * sy], uv: rect, color: neutral });
        const bar = (row: number, share: number, y: number) => {
          const v = row / 6;
          const b = y + 16 * sy / 3;
          share = Math.max(0, Math.min(1, share));
          this.sprite("battle_interface\\indicators.tga", { rect: [x, y, x + size * sx, b], uv: [0, (row + 3) / 6, 1, (row + 4) / 6], color: neutral });
          this.sprite("battle_interface\\indicators.tga", { rect: [x, y, x + size * sx * share, b], uv: [0, v, share, v + 1 / 6], color: neutral });
        };
        bar(0, sail, top - 16 * sy);
        bar(1, crew, top - (32 / 3) * sy);
        bar(2, hull, top - (16 / 3) * sy);
      };
      draw(hud.shipIcon, left);
      hud.fleet?.forEach((icon, i) => draw(icon, left + (i + 1) * (size + 8) * sx));
      return;
    }
    // AlarmColorLight and AlarmColorDark, blinking while the player is wanted.
    const beat = 0.5 + 0.5 * Math.sin(this.time * Math.PI);
    const tint = hud.alarm ? [255, 128 + 20 * beat, 128 - 90 * beat, 128 - 90 * beat] : neutral;
    // PoisonColorLight and PoisonColorDark, in the same beat and over the alarm's (battle_interface.dll 0x1000b8b7).
    const green = [255, 38 + 90 * beat, 148 - 20 * beat, 38 + 90 * beat];
    // LandInterface.c places a 16px state strip above each portrait, with a 4px gap.
    const width = size * sx;
    const portrait = (x: number, face: string, health: number, charge: number, color: number[]) => {
      this.device.mask?.(true);
      this.sprite("battle_interface\\portraits_shadow.tga", {
        rect: [x - 20 * sx, top - (20 + 18) * sy, x + width + 20 * sx, top + (size + 28) * sy],
        uv: [0, 0, 1, 1], color: neutral,
      });
      this.device.mask?.(false);
      this.sprite(face, { rect: [x, top, x + width, top + size * sy], uv: [0, 0, 1, 1], color });
      for (const [offset, share, v] of [[20, charge, 0], [12, health, 0.25]]) {
        const y = top - offset * sy;
        const bottom = y + 8 * sy;
        this.sprite("battle_interface\\officerstate.tga", { rect: [x, y, x + width, bottom], uv: [0, 0.5 + v, 1, 0.75 + v], color: neutral });
        this.sprite("battle_interface\\officerstate.tga", { rect: [x, y, x + width * share, bottom], uv: [0, v, share, v + 0.25], color: neutral });
      }
    };
    portrait(left, hud.portrait, hud.health, hud.gun >= 0 ? Math.min(1, hud.gun) : 1, hud.poison ? green : tint);
    hud.officers?.forEach((officer, i) => portrait(left + (i + 1) * (size + 8) * sx, officer.portrait, officer.health, 1, officer.poison ? green : neutral));
    // BLI's MessageIcons: stacked over the portrait, blinking between argbLowBlind and argbHighBlind.
    const blink = 98 + 30 * Math.sin((this.time * Math.PI * 2) / 1.5);
    hud.icons?.forEach((pic, i) => {
      const bottom = top - (40 + i * (MESSAGE_ICON_H + 2)) * sy; // above the bars and the bullet icon
      const u = (pic % 2) / 2;
      const v = Math.floor(pic / 2) / 2;
      this.sprite("battle_interface\\MessageIcons.tga", {
        rect: [left, bottom - MESSAGE_ICON_H * sy, left + MESSAGE_ICON_W * sx, bottom],
        uv: [u, v, u + 0.5, v + 0.5],
        color: [255, blink, blink, blink],
      });
    });
    if (hud.gun >= 0) {
      const gunTop = top - 38 * sy;
      // GunCharge is a two-frame strip: loaded on the left, empty on the right.
      const u = hud.gun >= 1 ? 0 : 0.5;
      this.sprite("battle_interface\\guncharge.tga", { rect: [left, gunTop, left + 16 * sx, gunTop + 16 * sy], uv: [u, 0, u + 0.5, 1], color: neutral });
    }
  }

  /** A texture turned clockwise about a point: SetRectangleVertexPos with an angle. Pixels. */
  private turned(path: string, cx: number, cy: number, w: number, h: number, angle: number, sx: number, sy: number): void {
    const texture = this.texture(path);
    if (!texture) return;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const at = (dx: number, dy: number): [number, number] => [cx + (dx * cos - dy * sin) * sx, cy + (dx * sin + dy * cos) * sy];
    const corners = [at(-w / 2, -h / 2), at(-w / 2, h / 2), at(w / 2, -h / 2), at(w / 2, h / 2)];
    const white = [255, 128, 128, 128];
    this.device.quad(texture, corners.map((c) => c[0]), corners.map((c) => c[1]), [0, 0, 0, 1, 1, 0, 1, 1], [white, white, white, white], 2);
  }

  /** A wedge of a square texture between two angles, clockwise from up: SetRectangleSegVertexPos. gain 0 paints the texture's shape in colour. */
  private wedge(texture: T, cx: number, cy: number, half: number, from: number, to: number, color: number[], gain: number, sx: number, sy: number): void {
    const edge = (deg: number): [number, number] => {
      const s = Math.sin(deg * DEG);
      const c = -Math.cos(deg * DEG);
      const k = 1 / Math.max(Math.abs(s), Math.abs(c));
      return [s * k, c * k];
    };
    const steps = Math.max(1, Math.ceil(Math.abs(to - from) / NAV_ARC_STEP));
    for (let i = 0; i < steps; i++) {
      const a = edge(from + ((to - from) * i) / steps);
      const b = edge(from + ((to - from) * (i + 1)) / steps);
      const x = [cx, cx + a[0] * half * sx, cx + b[0] * half * sx, cx + b[0] * half * sx];
      const y = [cy, cy + a[1] * half * sy, cy + b[1] * half * sy, cy + b[1] * half * sy];
      const uv = [0.5, 0.5, 0.5 + a[0] / 2, 0.5 + a[1] / 2, 0.5 + b[0] / 2, 0.5 + b[1] / 2, 0.5 + b[0] / 2, 0.5 + b[1] / 2];
      this.device.quad(texture, x, y, uv, [color, color, color, color], gain);
    }
  }

  /** BATTLE_NAVIGATOR::Draw: the compass at the top right. */
  private drawNavigator(n: NavigatorView, w: number): void {
    const sx = 1, sy = 1;
    const cx = w - NAV_SIZE / 2;
    const cy = (NAV_SIZE / 2) * sy;
    const { white } = this.device;
    const sea = [255, 10, 30, 80]; // argbSeaColor
    for (let a = 0; a < 360; a += NAV_ARC_STEP * 2) {
      const p = (d: number): [number, number] => [cx + Math.sin(d * DEG) * NAV_MAP_RADIUS * sx, cy - Math.cos(d * DEG) * NAV_MAP_RADIUS * sy];
      const [ax, ay] = p(a);
      const [bx, by] = p(a + NAV_ARC_STEP * 2);
      this.device.quad(white, [cx, ax, bx, bx], [cy, ay, by, by], [0, 0, 0, 0, 0, 0, 0, 0], [sea, sea, sea, sea], 1);
    }
    // Ships_init.c gives the bow and stern 30-degree sectors and each broadside 80.
    const radius = NAV_MAP_RADIUS * Math.min(1, n.cannonRange / NAV_WORLD_RADIUS);
    const zone = [60, 250, 250, 250];
    for (const heading of [0, 90, 180, 270]) {
      const half = heading % 180 === 0 ? 15 : 40;
      for (let a = heading - half; a < heading + half; a += 5) {
        const x = (d: number) => cx + Math.sin(d * DEG) * radius;
        const y = (d: number) => cy - Math.cos(d * DEG) * radius;
        this.device.quad(white, [cx, x(a), x(a + 5), x(a + 5)], [cy, y(a), y(a + 5), y(a + 5)],
          [0, 0, 0, 0, 0, 0, 0, 0], [zone, zone, zone, zone], 1);
      }
    }
    for (const ship of n.ships) {
      // SetAnotherShip: the ship's offset on the map, turned with the player's heading.
      const fx = (ship.x * NAV_MAP_RADIUS) / NAV_WORLD_RADIUS;
      const fy = (ship.z * NAV_MAP_RADIUS) / NAV_WORLD_RADIUS;
      if (fx * fx + fy * fy > NAV_MAP_RADIUS * NAV_MAP_RADIUS) continue;
      const x = cx + (fx * Math.cos(n.yaw) - fy * Math.sin(n.yaw)) * sx;
      const y = cy - (fy * Math.cos(n.yaw) + fx * Math.sin(n.yaw)) * sy;
      const a = ship.yaw - n.yaw;
      const color = ship.dead ? [255, 0, 0, 255] : [255, 255, 0, 0];
      const px = [x + NAV_SHIP_RADIUS * Math.sin(a) * sx, x + NAV_SHIP_RADIUS * Math.sin(a - Math.PI * 0.9) * sx, x + NAV_SHIP_RADIUS * Math.sin(a + Math.PI * 0.9) * sx];
      const py = [y - NAV_SHIP_RADIUS * Math.cos(a) * sy, y - NAV_SHIP_RADIUS * Math.cos(a - Math.PI * 0.8) * sy, y - NAV_SHIP_RADIUS * Math.cos(a + Math.PI * 0.8) * sy];
      this.device.quad(white, [px[0], px[1], px[2], px[2]], [py[0], py[1], py[2], py[2]], [0, 0, 0, 0, 0, 0, 0, 0], [color, color, color, color], 1);
    }
    this.turned("battle_interface\\indicators_dark_and_center_ship.tga", cx, cy, NAV_SIZE, NAV_SIZE, 0, sx, sy);
    this.turned("battle_interface\\compass.tga", cx, cy, NAV_SIZE, NAV_SIZE, -n.yaw, sx, sy);
    const speed = this.texture("battle_interface\\indicators_wind_and_ship.tga");
    if (speed) {
      const neutral = [255, 128, 128, 128];
      this.wedge(speed, cx, cy, NAV_SIZE / 2, 180, 180 + 230 * Math.min(1, n.windSpeed / 20), neutral, 2, sx, sy);
      this.wedge(speed, cx, cy, NAV_SIZE / 2, 175, 175 - 120 * Math.min(1, Math.abs(n.speed) / Math.max(1, n.speedRate)), neutral, 2, sx, sy);
    }
    const reload = this.texture("battle_interface\\indicators_cannons_reload.tga");
    if (reload) {
      const arc = (beg: number, end: number, ratio: number) => {
        const color = ratio >= 1 ? [255, 0, 155, 0] : [255, 255, 0, 0]; // argbReadyCannonColor, argbChargeCannonColor
        this.wedge(reload, cx, cy, NAV_SIZE / 2, beg, beg + (end - beg) * ratio, color, 0, sx, sy);
      };
      arc(215, 325, n.port); // leftChargeBegAngle, leftChargeEndAngle
      arc(145, 35, n.starboard);
      arc(335, 385, n.bow); // forwardChargeBegAngle, forwardChargeEndAngle
      arc(205, 155, n.stern);
    }
    this.turned("battle_interface\\wind_pointer.tga", cx, cy, NAV_WIND_WIDTH, NAV_WIND_HEIGHT, n.windAngle - n.yaw, sx, sy);
    const scale = 0.75; // fontScale
    const white255 = [255, 255, 255, 255];
    this.text("bold_numbers", n.windSpeed.toFixed(1), cx - NAV_SPEED_X * sx, cy + NAV_SPEED_Y * sy, white255, 0, scale);
    this.text("bold_numbers", n.speed.toFixed(1), cx + NAV_SPEED_X * sx, cy + NAV_SPEED_Y * sy, white255, 1, scale);
    // chargePos counts from the navigator's corner: from its middle, as storm-engine has it, it would be off the screen.
    const size = 32;
    const px = w - NAV_SIZE + 160;
    const py = 174 * sy;
    const v = n.charge / 4;
    this.sprite("battle_interface\\small_cannons.tga", { rect: [px - (size / 2) * sx, py - (size / 2) * sy, px + (size / 2) * sx, py + (size / 2) * sy], uv: [0, v, 1, v + 1 / 4], color: [255, 128, 128, 128] });
  }

  /** Everything over the 3D view. The canvas stays clear apart from what this draws. */
  drawOverlay(view: OverlayView, dt: number, w: number, h: number): void {
    this.time += dt;
    this.scale = 1;
    this.originX = 0;
    this.originY = 0;
    this.device.resize(w, h);
    this.device.clear(true);
    // The eyepiece goes under everything the battle interface shows.
    if (view.scope) {
      this.device.mask?.(true);
      this.sprite(view.scope, { rect: [0, 0, w, h], uv: [0, 0, 1, 1], color: [255, 128, 128, 128], double: false });
      this.device.mask?.(false);
    }
    if (view.dialog) this.drawDialog(view.dialog, w, h);
    else this.drawHud(view.hud, w, h);
    if (view.fade) {
      const alpha = Math.min(255, view.fade.alpha * 255);
      this.corners(this.device.white, [0, 0, w, h], [0, 0, 0, 1, 1, 0, 1, 1], Array(4).fill([alpha, 0, 0, 0]), 1);
      if (view.fade.image) this.sprite(view.fade.image, { rect: [0, 0, w, h], uv: [0, 0, 1, 1], color: [alpha, 128, 128, 128] });
    }
  }
}

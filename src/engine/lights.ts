import { IniFile } from "../ui/xinterface";

/** Location::Lights: the point lights of RESOURCE/INI/lights.ini, placed on a location's locators. */

export const MAX_LIGHTS = 8; // the D3D lights a character is drawn with

/** The locator groups LocationInitOne gives lights by day (models.day.lights). */
export const DAY_LIGHTS: Record<string, string> = {
  candles: "candle",
  candles_medium: "candelabrum",
  chandeliers: "chandelier",
  heaters: "heater",
  torchlightes: "torchlight",
  outside: "outside_day",
  incas_light: "incas",
  incas_sky: "incasskyday",
  lamp: "lamp",
  blueteleport: "blueteleport",
  redteleport: "redteleport",
  greenteleport: "greenteleport",
  magsteleport: "magsteleport",
};

/** And by night (models.night.lights). */
export const NIGHT_LIGHTS: Record<string, string> = {
  candles: "candle",
  candles_medium: "candelabrum",
  chandeliers: "chandelier",
  heaters: "heater",
  torchlightes: "torchlight",
  torchlightes_o: "torchlight",
  fonar: "lamp",
  outside: "outside_night",
  incas_light: "incas",
  incas_sky: "incasskynight",
  lamp: "lamp",
  blueteleport: "blueteleport",
  redteleport: "redteleport",
  greenteleport: "greenteleport",
  magsteleport: "magsteleport",
};

export interface LightType {
  color: [number, number, number];
  range: number;
  att0: number;
  att1: number;
  att2: number;
  flicker: number;
  freq: number;
  flickerSlow: number;
  freqSlow: number;
  corona: string;
  coronaRange: number;
  coronaSize: number;
}

export function parseLights(text: string): Map<string, LightType> {
  const ini = new IniFile(text);
  const out = new Map<string, LightType>();
  for (const name of ini.sections.keys()) {
    const n = (key: string, fallback: number) => {
      const v = Number(ini.get(name, key));
      return ini.get(name, key) === undefined || Number.isNaN(v) ? fallback : v;
    };
    out.set(name, {
      color: [n("r", 1), n("g", 1), n("b", 1)],
      range: n("range", 10),
      att0: n("att0", 0),
      att1: n("att1", 0),
      att2: n("att2", 1),
      flicker: n("flicker", 0),
      freq: n("freq", 0),
      flickerSlow: n("flickerslow", 0),
      freqSlow: n("freqslow", 0),
      corona: ini.get(name, "corona") ?? "",
      coronaRange: n("coronarange", 20),
      coronaSize: n("coronasize", 1),
    });
  }
  return out;
}

export interface Light {
  type: LightType;
  x: number;
  y: number;
  z: number;
  /** Colour after flicker. */
  r: number;
  g: number;
  b: number;
  /** ls.i, the current flicker, which also sizes the corona. */
  flick: number;
  time: number;
  timeSlow: number;
  itens: number;
  itensSlow: number;
  itensDlt: number;
}

/** What Lights::Execute does to one light. */
export function flickerLight(l: Light, dt: number, random: () => number = Math.random): void {
  const t = l.type;
  if (t.flicker === 0 && t.flickerSlow === 0) return;
  const period = t.freq > 0 ? 1 / t.freq : Infinity;
  const periodSlow = t.freqSlow > 0 ? 1 / t.freqSlow : Infinity;
  l.time += dt;
  if (l.time > period) {
    l.time -= period;
    l.itens = (1 - random() * 2) * t.flicker;
  }
  l.timeSlow += dt;
  let k = Math.max(0, l.timeSlow * t.freqSlow);
  if (k >= 1) {
    k = 0;
    l.timeSlow -= periodSlow;
    l.itensDlt = l.itensSlow;
    l.itensSlow = (1 - random() * 2) * t.flickerSlow;
    l.itensDlt = l.itensSlow - l.itensDlt;
  }
  l.flick = l.itensSlow - l.itensDlt + k * l.itensDlt + l.itens;
  const gain = Math.max(0, 1 + l.flick);
  l.r = gain * t.color[0];
  l.g = gain * t.color[1];
  l.b = gain * t.color[2];
}

export function makeLight(type: LightType, x: number, y: number, z: number): Light {
  const [r, g, b] = type.color;
  return { type, x, y, z, r, g, b, flick: 0, time: 0, timeSlow: 0, itens: 0, itensSlow: 0, itensDlt: 0 };
}

/** The closest lights that reach a point. */
export function nearestLights(lights: Light[], x: number, y: number, z: number, count = MAX_LIGHTS): Light[] {
  const reach = (l: Light) => (l.x - x) ** 2 + (l.y - y) ** 2 + (l.z - z) ** 2;
  return lights
    .filter((l) => reach(l) < l.type.range ** 2)
    .sort((a, b) => reach(a) - reach(b))
    .slice(0, count);
}

/** Lights::Realize: a corona fades in close up and out with distance, and breathes with the flicker. */
export function coronaGlow(l: Light, distance: number): { alpha: number; size: number } {
  const t = l.type;
  const d = Math.min(1, distance / t.coronaRange);
  if (distance >= t.coronaRange) return { alpha: 0, size: 0 };
  let alpha = 1;
  if (d < 0.3) alpha *= 0.2 + (0.8 * d) / 0.3;
  if (d > 0.4) {
    const far = 1 - (d - 0.4) / 0.6;
    alpha *= far * far;
  }
  const breath = 1 + Math.max(-0.1, Math.min(0.1, l.flick * 0.4));
  return { alpha: Math.min(1, alpha * breath), size: breath * t.coronaSize };
}

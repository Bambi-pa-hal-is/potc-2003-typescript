/** One preset from PROGRAM/Weather/Init, read from the script rather than copied into the port. */
export interface Weather {
  /** Sun.AzimuthAngle and Sun.HeightAngle, in radians. */
  sunAzimuth: number;
  sunHeight: number;
  sunColor: Rgb;
  sunAmbient: Rgb;
  fogColor: Rgb;
  fogDensity: number;
  fogSeaDensity: number;
  fogHeight: number;
  /** SpecialSeaFog: what this weather has instead of its fog out at sea, where Morning's would hide the ship. */
  seaFog: { color: Rgb; density: number; seaDensity: number; height: number } | null;
  windAngle: number;
  windMin: number;
  windMax: number;
  skyDir: string;
  /** Sun.Glow.Enable. Night and storms have none. */
  glow: boolean;
  sea: {
    transparency: number;
    fresnel: number;
    reflection: number;
    attenuation: number;
    skyColor: Rgb;
    waterColor: Rgb;
    foamColor: Rgb;
    bumpTile: number;
    bumpAngle: number;
    bumpSpeed: number;
    bumpAnimSpeed: number;
    roadStart: number;
    roadPower: number;
    roadColor1: Rgb;
    roadColor2: Rgb;
  };
}

export type Rgb = [number, number, number];

const DEGREE_TO_RADIAN = Math.PI / 180;

/** Every Weathers[n].A.B = value line of one preset, with names lowercased. */
function fields(source: string, id: string): Map<string, string> {
  const out = new Map<string, string>();
  let inside = false;
  for (const line of source.split(/\r?\n/)) {
    const m = /^\s*Weathers\[n\]\.([\w.]+)\s*=\s*(.+?)\s*;/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "id") inside = m[2] === `"${id}"`;
    else if (inside && !out.has(key)) out.set(key, m[2]);
  }
  return out;
}

export function parseWeather(source: string, id: string): Weather {
  const f = fields(source, id);
  if (!f.size) throw new Error(`weather preset ${id} not found`);

  const raw = (key: string): string => {
    const value = f.get(key.toLowerCase());
    if (value === undefined) throw new Error(`weather ${id} has no ${key}`);
    return value;
  };
  const num = (key: string): number => {
    const value = raw(key);
    const degrees = /^Degree2Radian\(([-\d.]+)\)$/.exec(value);
    return degrees ? Number(degrees[1]) * DEGREE_TO_RADIAN : Number(value);
  };
  const color = (key: string): Rgb => {
    const m = /argb\(\s*\d+\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(raw(key));
    if (!m) throw new Error(`weather ${id}: ${key} is not a colour`);
    return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  };

  return {
    sunAzimuth: num("Sun.AzimuthAngle"),
    sunHeight: num("Sun.HeightAngle"),
    sunColor: color("Sun.Color"),
    sunAmbient: color("Sun.Ambient"),
    fogColor: color("Fog.Color"),
    fogDensity: num("Fog.Density"),
    fogSeaDensity: num("Fog.SeaDensity"),
    fogHeight: num("Fog.Height"),
    seaFog: f.has("specialseafog.density")
      ? { color: color("SpecialSeaFog.Color"), density: num("SpecialSeaFog.Density"), seaDensity: num("SpecialSeaFog.SeaDensity"), height: num("SpecialSeaFog.Height") }
      : null,
    windAngle: num("Wind.Angle"),
    windMin: num("Wind.Speed.Min"),
    windMax: num("Wind.Speed.Max"),
    skyDir: raw("Sky.Dir").replace(/"/g, "").replace(/\\/g, "/"),
    glow: raw("Sun.Glow.Enable") === "true",
    sea: {
      transparency: num("Sea.Transparency"),
      fresnel: num("Sea.FrenelCoefficient"),
      reflection: num("Sea.WaterReflection"),
      attenuation: num("Sea.WaterAttenuation"),
      skyColor: color("Sea.Sky.Color"),
      waterColor: color("Sea.Water.Color"),
      foamColor: color("Sea.Pena.Color"),
      bumpTile: num("Sea.Bump.Tile"),
      bumpAngle: num("Sea.Bump.Ang"),
      bumpSpeed: num("Sea.Bump.Speed"),
      bumpAnimSpeed: num("Sea.Bump.AnimSpeed"),
      roadStart: num("Sea.SunRoad.Start"),
      roadPower: num("Sea.SunRoad.Power"),
      roadColor1: color("Sea.SunRoad.Color1"),
      roadColor2: color("Sea.SunRoad.Color2"),
    },
  };
}

/** Sun direction in game coordinates, as sea.dll builds it at 0x10002690. */
export function sunDirection(w: Weather): [number, number, number] {
  const c = Math.cos(w.sunHeight);
  return [Math.cos(w.sunAzimuth) * c, Math.sin(w.sunHeight), -Math.sin(w.sunAzimuth) * c];
}

/**
 * The pier captures put the 350° morning shadow on the same side of the
 * east-west axis as the daytime shadow. Fold only the projected shadow
 * direction, leaving the signed sun vector for water and character lighting.
 */
export function shadowSunDirection(w: Weather): [number, number, number] {
  const [x, y, z] = sunDirection(w);
  return [x, y, -Math.abs(z)];
}

/** Fresnel table entry at sea.dll 0x10006be0, for the cosine between view and normal. */
export function seaFresnel(cosine: number, coefficient: number): number {
  const index = Math.max(0, Math.min(511, Math.round(cosine * 255 + 256)));
  const x = (index - 256) / 256;
  const n = coefficient;
  const g = Math.sqrt(n * n * (x * x - 1) + 1);
  const a = (x - g * n) / (g * n + x);
  const b = (n * x - g) / (n * x + g);
  return Math.max(0, Math.min(0.9, (a * a + b * b) * 0.5));
}

/** Attenuation table entry, indexed by how steeply the camera looks down at the water. */
export function seaAttenuation(viewY: number, attenuation: number): number {
  const index = Math.round(Math.abs(viewY) * 511);
  return index === 0 ? 0 : Math.exp(-attenuation / (index / 512));
}

/** Ambient set by each location type: PROGRAM/Locations/locations_loader.c and location/loc_ambient.sha. */
const INTERIOR_AMBIENT: Record<string, number> = {
  cave: 0x2c2c30,
  inca_temple: 0x30302c,
  house: 0x303030,
  tavern: 0x302c2c,
  shop: 0x303030,
  residence: 0x858580,
  church: 0x606058,
  jail: 0x20201c,
  dungeon: 0x202030,
};
const DEFAULT_AMBIENT = 0x303030;

export function interiorAmbient(type: string | null): Rgb {
  const v = INTERIOR_AMBIENT[type ?? ""] ?? DEFAULT_AMBIENT;
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

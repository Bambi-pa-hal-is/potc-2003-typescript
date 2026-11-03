/**
 * The sea surface, from the shipped sea.dll (SHA-256 e2265923...ca24). Function addresses are given so
 * each rule can be checked against the binary. Storm Engine's public source has no equivalent: its later
 * sea replaced this model.
 *
 * Each Sea.Harmonics string is "direction, frequency, amplitude, phase, speed", parsed at 0x10007cd1.
 * The engine works in units of 1/2048 of a cycle, through a 2048-entry cosine table.
 */

const TABLE_SIZE = 2048;
const TABLE_MASK = TABLE_SIZE - 1;
/** 2 pi / 2048, the constant at 0x100241b0. */
export const CYCLE_TO_RADIANS = 0.0030679617;
/** Stored multiplier applied to frequency, phase and speed as they load. */
const UNIT_SCALE = 4;
/** Default of MaxWaveDistance at SEA +0x154. No script overrides it. */
export const MAX_WAVE_DISTANCE = 10000;
/** Sea.MaxSeaHeight in every walking location: PROGRAM/Locations/locations_loader.c, line 322. */
export const LOCATION_MAX_SEA_HEIGHT = 1.15;

const cosines = Float32Array.from({ length: TABLE_SIZE }, (_, i) => Math.cos(i * CYCLE_TO_RADIANS));

export interface Harmonic {
  /** Cycle units per metre along x and z. */
  dirX: number;
  dirZ: number;
  amplitude: number;
  /** Cycle units. */
  phase: number;
  /** Cycle units per second. */
  speed: number;
}

export function parseHarmonic(text: string): Harmonic {
  const [direction, frequency, amplitude, phase, speed] = text.split(",").map(Number);
  const f = frequency * UNIT_SCALE;
  return {
    dirX: Math.cos(direction) * f,
    dirZ: Math.sin(direction) * f,
    amplitude,
    phase: phase * UNIT_SCALE,
    speed: speed * UNIT_SCALE,
  };
}

/** The harmonics of one weather preset in a PROGRAM/Weather/Init file. */
export function harmonicsOf(source: string, weatherId: string): Harmonic[] {
  const harmonics: Harmonic[] = [];
  let inside = false;
  for (const line of source.split(/\r?\n/)) {
    const id = /Weathers\[n\]\.id\s*=\s*"([^"]+)"/.exec(line);
    if (id) inside = id[1] === weatherId;
    const value = /Weathers\[n\]\.Sea\.Harmonics\.h\d+\s*=\s*"([^"]+)"/.exec(line);
    if (inside && value) harmonics.push(parseHarmonic(value[1]));
  }
  return harmonics;
}

export interface SeaSample {
  y: number;
  /** Surface normal. */
  nx: number;
  ny: number;
  nz: number;
}

export interface ShipRide {
  y: number;
  pitch: number;
  roll: number;
}

const RIDE_POINTS = 6;

/**
 * ship.dll at 0x10002130: a live ship sits exactly on the water, every frame, with nothing smoothing it. Six
 * by six samples span the hull's box and turn with it. Height is the middle four, and pitch and roll are the
 * slopes between each opposite pair of rows, averaged. length and width are the whole box.
 */
export function rideWaves(waves: SeaWaves, x: number, z: number, yaw: number, length: number, width: number): ShipRide {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const heights: number[][] = [];
  for (let across = 0; across < RIDE_POINTS; across++) {
    const row: number[] = [];
    const lx = across * 0.2 * width - width * 0.5;
    for (let along = 0; along < RIDE_POINTS; along++) {
      const lz = along * 0.2 * length - length * 0.5;
      row.push(waves.sample(x + lx * cos + lz * sin, z - lx * sin + lz * cos).y);
    }
    heights.push(row);
  }
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const alongRow = (i: number) => mean(heights.map((row) => row[i]));
  const acrossRow = (i: number) => mean(heights[i]);
  let pitch = 0;
  let roll = 0;
  for (let k = 0; k < 3; k++) {
    pitch += Math.atan((alongRow(k) - alongRow(5 - k)) * 0.5 / (0.5 * length - 0.2 * k * length));
    roll -= Math.atan((acrossRow(k) - acrossRow(5 - k)) * 0.5 / (0.5 * width - 0.2 * k * width));
  }
  return { y: (heights[2][2] + heights[2][3] + heights[3][2] + heights[3][3]) / 4, pitch: pitch / 3, roll: roll / 3 };
}

export class SeaWaves {
  /** Sum of amplitudes, SEA +0x14c. */
  readonly total: number;
  /**
   * Lift added to every height, SEA +0x150 (0x10007d8f). It keeps troughs near zero, so the surface
   * rises and falls above y = 0 rather than around it.
   */
  readonly offset: number;
  /** Squeezes the waves into MaxSeaHeight when they would exceed it. */
  readonly scale: number;
  private time = 0;
  private cameraX = 0;
  private cameraZ = 0;

  constructor(readonly harmonics: Harmonic[], readonly maxHeight = LOCATION_MAX_SEA_HEIGHT) {
    this.total = harmonics.reduce((sum, h) => sum + h.amplitude, 0);
    this.offset = this.total < maxHeight ? this.total : maxHeight * 0.5;
    const span = this.total * 2;
    this.scale = maxHeight < span ? maxHeight / span : 1;
  }

  /** Time in seconds and the camera, which the height fades with distance from. */
  update(time: number, cameraX: number, cameraZ: number): void {
    this.time = time;
    this.cameraX = cameraX;
    this.cameraZ = cameraZ;
  }

  /** Phase of a harmonic now, in cycle units. */
  phaseOf(h: Harmonic): number {
    const p = (h.phase + h.speed * this.time) % TABLE_SIZE;
    return p < 0 ? p + TABLE_SIZE : p;
  }

  /** SEA::WaveXZ, 0x10006820. */
  sample(x: number, z: number): SeaSample {
    if (!this.harmonics.length) return { y: 0, nx: 0, ny: 1, nz: 0 };
    const distance = Math.hypot(this.cameraX - x, this.cameraZ - z);
    const k = Math.max(0, 1 - distance / MAX_WAVE_DISTANCE) * this.scale;
    let height = 0;
    let slopeX = 0;
    let slopeZ = 0;
    for (const h of this.harmonics) {
      const index = Math.round(h.dirZ * z + this.phaseOf(h) + h.dirX * x) & TABLE_MASK;
      height += h.amplitude * cosines[index];
      const quarter = cosines[(index - TABLE_SIZE / 4) & TABLE_MASK];
      slopeX += quarter * h.dirX * h.amplitude * CYCLE_TO_RADIANS;
      slopeZ += quarter * h.dirZ * h.amplitude * CYCLE_TO_RADIANS;
    }
    const nx = slopeX * k;
    const nz = slopeZ * k;
    const length = Math.hypot(nx, 1, nz);
    return { y: height * k + this.offset, nx: nx / length, ny: 1 / length, nz: nz / length };
  }
}

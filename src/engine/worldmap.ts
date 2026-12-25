/** The world map, from WdmPlayerShip, WdmEnemyShip and WdmShip in WorldMap.dll and worldmap_init.c. */

export const MAP_TO_SEA_SCALE = 19.607843; // WDM_MAP_TO_SEA_SCALE

const THRUST = 75; // WdmPlayerShip::Move and WdmEnemyShip::Move, per kMaxSpeed
const PLAYER_TURN = 12.5; // WdmPlayerShip::Move
const ENEMY_TURN = 5; // WdmEnemyShip::Move
const DRAG = 3; // WdmShip::ShipUpdate
const MAX_SPEED = 20; // per kMaxSpeed
const MAX_ASTERN = 8;
const MAX_TURN = 0.7;
const WORLD_EDGE = 1000; // ShipUpdate holds every ship inside this
const MAX_STEP = 0.1; // WdmShip::Update splits a frame into steps this long
const MAX_FRAME = 0.5;
const MERCHANT_RATE = 0.2; // WDM_MERCHANTS_RATE
const FOLLOW_RATE = 0.06; // WDM_FOLLOW_RATE
const WARRING_RATE = 0.03; // WDM_WARRING_RATE
/** WdmShip::modelRadius: the half length and half beam's diagonal. */
const MODEL_RADIUS = Math.hypot(6, 1.9);
const MAX_ENCOUNTERS = 5;
const STORM_RATE = 0.002; // WDM_STORM_RATE
const STORM_MIN_LIFE = 60; // WDM_STORM_LIVETIME_MIN
const STORM_MAX_LIFE = 120; // WDM_STORM_LIVETIME_MAX
const STORM_MIN_SPEED = 5; // WDM_STORM_DIR_SPD_MIN
const STORM_MAX_SPEED = 8; // WDM_STORM_DIR_SPD_MAX
export const STORM_RADIUS = 30; // WDM_STORM_CLDRADIUS
const ROLL_PERIOD = 1; // WorldMap_EncounterCreate fires once a second
const MIN_LIFE = 60; // WDM_ENEMYSHIP_MINTIME
const MAX_LIFE = 180; // WDM_ENEMYSHIP_MAXTIME
const SPAWN_MIN = 80; // worldMap.enemyshipBrnDistMin
const SPAWN_MAX = 130; // worldMap.enemyshipBrnDistMax
const STORM_SPAWN_MIN = 100; // worldMap.stormBrnDistMin
const STORM_SPAWN_MAX = 140; // worldMap.stormBrnDistMax
const VIEW_MIN = 60; // worldMap.enemyshipViewDistMin: solid inside this
const VIEW_MAX = 120; // worldMap.enemyshipViewDistMax: gone past this
const DISTANCE_KILL = 140; // worldMap.enemyshipDistKill
const SPAWN_TRIES = 64; // WdmEnemyShip's GeneratePosition gives up after this many
const FADE_IN = 1 / 3; // per second
const FADE_OUT = 0.5;
const HOURS_PER_SECOND = 4; // worldMap.date.hourPerSec
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const DAYS_IN_MONTH = 30; // the engine's calendar treats every month alike

export interface MapIsland {
  /** The id in Islands[]. */
  id: string;
  label: string;
  /** Where the island's own sea origin sits on the map: position.rx and rz. */
  x: number;
  z: number;
  radius: number;
  /** position.x and z, the centre ships steer round. */
  centreX: number;
  centreZ: number;
  /** kradius: how much of the radius pushes ships away. */
  kRadius: number;
}

export interface MapControls {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
}

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** WdmShip's half length and half beam, which shape its wake. */
const MODEL_L05 = 6;
const MODEL_W05 = 1.9;
/** WdmShip::lines: the wake's eight cross-lines, the first at the stern. */
export const TRACK_LINES = 8;

interface TrackLine {
  x: number;
  z: number;
  ay: number;
  size: number;
}

/** WdmShip. Heading is m[2] of the ship's matrix, which is (sin yaw, cos yaw) with the bow along +z. */
export class MapShip {
  /** WdmShip::UpdateWaterMark's lines, each following the one before it. */
  readonly track: TrackLine[] = Array.from({ length: TRACK_LINES }, () => ({ x: 0, z: 0, ay: 0, size: 0 }));
  /** Scrolls the wake texture with the distance sailed. */
  baseV = 0;
  speed = 0;
  turn = 0;
  /** W sets her going and she keeps going, until S or a coast stops her. */
  goForward = false;
  /** WdmShip's slide: the push a coast gives her, eased off like her speed. */
  slideX = 0;
  slideZ = 0;
  /** kMaxSpeed, from the speed percent the script rolls for each ship. */
  speedScale = 1;
  /** The rocking ShipUpdate adds to the matrix. Only the model shows it. */
  pitch = 0;
  roll = 0;
  private bank = 0;
  private phasePitch = 0;
  private phaseRoll = 0;
  private readonly ratePitch: number;
  private readonly rateRoll: number;

  constructor(
    public x: number,
    public z: number,
    public yaw: number,
    random: () => number = Math.random,
  ) {
    this.ratePitch = (random() * 0.005 + 0.01) * 60;
    this.rateRoll = (random() * 0.005 + 0.02) * 60;
  }

  /** WdmPlayerShip::Update then Move. S takes her astern if it is held. */
  step(dt: number, c: MapControls): void {
    this.advance(dt);
    if (c.forward) this.goForward = true;
    if (this.goForward) this.speed += THRUST * dt;
    if (c.back) {
      this.goForward = false;
      this.speed -= THRUST * dt;
    }
    if (c.left) this.turn -= PLAYER_TURN * dt;
    if (c.right) this.turn += PLAYER_TURN * dt;
  }

  private advance(dt: number): void {
    let left = Math.min(dt, MAX_FRAME);
    while (left > 0) {
      const d = Math.min(left, MAX_STEP);
      this.update(d);
      left -= d;
    }
  }

  /**
   * WdmEnemyShip::Move: turn towards the pull, and hold speed only while it is ahead. With the pull
   * behind, the ship slows to a crawl and comes right round. It never goes astern.
   */
  steer(dt: number, dx: number, dz: number, fade = 1): void {
    const vx = Math.sin(this.yaw);
    const vz = Math.cos(this.yaw);
    const length = dx * dx + dz * dz;
    let sn = vz * dx - vx * dz;
    if (length > 0) sn /= Math.sqrt(length);
    const cs = vx * dx + vz * dz;
    if (cs < 0) sn = sn < 0 ? -1 : 1;
    this.turn += ENEMY_TURN * sn * dt;
    const change = this.speedScale * THRUST * dt;
    if (cs >= 0) this.speed += change;
    else if (this.speed > 0.1) this.speed = Math.max(0.1, this.speed - change);
    this.speed *= fade;
    this.turn *= fade;
    this.advance(dt);
  }

  /** WdmShip::ShipUpdate. */
  private update(dt: number): void {
    this.speed = clamp(this.speed, -MAX_ASTERN * this.speedScale, MAX_SPEED * this.speedScale);
    this.turn = clamp(this.turn, -MAX_TURN, MAX_TURN);
    this.phasePitch = (this.phasePitch + this.ratePitch * dt) % (Math.PI * 2);
    this.phaseRoll = (this.phaseRoll + this.rateRoll * dt) % (Math.PI * 2);
    this.yaw += this.turn * dt;
    const move = this.speed * dt * Math.cos(this.pitch);
    this.baseV -= move * 0.04;
    if (this.baseV < -1) this.baseV += 1;
    this.x = clamp(this.x + Math.sin(this.yaw) * move + this.slideX * dt, -WORLD_EDGE, WORLD_EDGE);
    this.z = clamp(this.z + Math.cos(this.yaw) * move + this.slideZ * dt, -WORLD_EDGE, WORLD_EDGE);
    const k = Math.min(1, DRAG * dt);
    this.turn -= this.turn * k;
    this.speed -= this.speed * k;
    this.slideX -= this.slideX * k;
    this.slideZ -= this.slideZ * k;
    this.bank += (this.turn * this.speed * 0.025 - this.bank) * k;
    this.pitch = Math.sin(this.phasePitch) * 0.1;
    this.roll = this.bank + Math.sin(this.phaseRoll) * 0.1;
  }

  /** WdmPlayerShip::Collide. */
  collide(): void {
    this.goForward = false;
    this.speed = 0;
  }

  /**
   * WdmShip::ShipUpdate on striking land (0x1000dfc0), once the move is undone: the ship is pushed away from the
   * middle of the land her box touched, harder the faster she went, and turned off it, twice as hard when it
   * lay ahead; then she stops.
   */
  strike(landX: number, landZ: number): void {
    let dx = landX - this.x;
    let dz = landZ - this.z;
    const length = Math.hypot(dx, dz);
    if (length > 0) {
      dx /= length;
      dz /= length;
      const push = this.speed < 0 ? -0.1 : Math.max(0.8, this.speed);
      this.slideX -= dx * 0.8 * push;
      this.slideZ -= dz * 0.8 * push;
      const slide = this.slideX * this.slideX + this.slideZ * this.slideZ;
      // The engine scales by 5 over the square, not the length: past 5 the push shrinks fast.
      if (slide > 25) {
        this.slideX *= 5 / slide;
        this.slideZ *= 5 / slide;
      }
      const ahead = dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw);
      const across = dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw);
      this.turn = clamp((ahead > 0 ? 2 : 1) * across * ahead * -3, -MAX_TURN, MAX_TURN);
    }
    this.collide();
  }
}

/** One of worldMap.islands.*.locations: a town or shore, marked on the map once the player has been there. */
export interface MapLocation {
  island: string;
  /** What wdmOpenIslandLocation matches with a location's .worldmap. */
  name: string;
  text: string;
  /** A nation, as a row of icons.tga, or -1. */
  icon: number;
  model: string;
  x: number;
  y: number;
  z: number;
  ay: number;
  visible: boolean;
}

/** A label on screen, in pixels from the top left. */
export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * WdmIslands' label pass: each label after the first that lands on one already placed is pushed off it, along
 * whichever axis needs the shorter move, away from the other's middle. The first keeps its place.
 */
export function separateLabels(boxes: LabelBox[]): void {
  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i];
    let sx = 0;
    let sy = 0;
    for (let j = 0; j < i; j++) {
      const p = boxes[j];
      if (!(b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y)) continue;
      if (!sx) sx = b.x * 2 + b.w <= p.x * 2 + p.w ? -1 : 1;
      if (!sy) sy = b.y * 2 + b.h <= p.y * 2 + p.h ? -1 : 1;
      const dx = sx < 1 ? p.x - (b.x + b.w) : p.x + p.w - b.x;
      const dy = sy < 1 ? p.y - (b.y + b.h) : p.y + p.h - b.y;
      if (Math.abs(dy) <= Math.abs(dx)) b.y += dy;
      else b.x += dx;
    }
  }
}

/** WdmIslands' fade for town labels: in over two thirds of a second below heightViewLabel, out above it. */
export function fadeLocationLabels(alpha: number, cameraHeight: number, heightView: number, dt: number): number {
  return Math.min(1, Math.max(0, alpha + (cameraHeight < heightView ? 1.5 : -1.5) * dt));
}

/**
 * WdmShip::UpdateWaterMark: the first line sits just behind the bow, as wide as the speed allows, and every
 * other line eases towards the one before it, so the wake bends behind a turning ship and fades as she slows.
 */
export function updateTrack(ship: MapShip, dt: number): void {
  const { track } = ship;
  const kSpeed = clamp(ship.speed * (1.5 / MAX_SPEED), 0, 0.8);
  const head = track[0];
  head.x = ship.x + Math.sin(ship.yaw) * MODEL_L05 * 0.4 * kSpeed;
  head.z = ship.z + Math.cos(ship.yaw) * MODEL_L05 * 0.4 * kSpeed;
  head.ay = ship.yaw;
  head.size = kSpeed * MODEL_W05 * 0.36;
  const kp = Math.min(1, 5.5 * dt);
  const ka = Math.min(1, 3.5 * dt);
  const ks = Math.min(1, 12 * dt * MODEL_W05 * 1.33);
  for (let i = 1; i < TRACK_LINES; i++) {
    const a = track[i - 1];
    const b = track[i];
    b.x += (a.x - b.x) * kp;
    b.z += (a.z - b.z) * kp;
    while (a.ay - b.ay > Math.PI) b.ay += 2 * Math.PI;
    while (a.ay - b.ay < -Math.PI) b.ay -= 2 * Math.PI;
    b.ay += (a.ay - b.ay) * ka;
    const fall = 1 - i / TRACK_LINES;
    b.size += (a.size - b.size + fall * fall * kSpeed * 0.6) * ks;
  }
}

/**
 * WdmShip::LRender's strip: a point at the stern and a pair of points across each line, brightness falling off
 * down the wake and scaled by the ship's own fade. x, z, brightness, u, v for each of the 17 points.
 */
export function trackStrip(ship: MapShip, alpha: number): Float32Array {
  const { track } = ship;
  const out = new Float32Array((TRACK_LINES * 2 + 1) * 5);
  const al = clamp(alpha, 0, 1);
  out.set([ship.x + (track[0].x - ship.x) * 1.2, ship.z + (track[0].z - ship.z) * 1.2, al, 0.5, 0], 0);
  for (let i = 0; i < TRACK_LINES; i++) {
    const line = track[i];
    const k = (7.5 / 5) * Math.pow((i + 1) / TRACK_LINES, 0.4) * line.size; // WDM_SHIP_SPEED / 5
    const dx = -Math.cos(line.ay) * k;
    const dz = Math.sin(line.ay) * k;
    const c = clamp(al * (1 - Math.pow(i / (TRACK_LINES - 1), 0.3)), 0, 1);
    const v = ship.baseV + (i + 1) / TRACK_LINES;
    out.set([line.x - dx, line.z - dz, c, 0, v], (i * 2 + 1) * 5);
    out.set([line.x + dx, line.z + dz, c, 1, v], (i * 2 + 2) * 5);
  }
  return out;
}

/**
 * The island whose waters the ship is in, nearest first. Measured from the island's centre (position.x, z), as
 * WorldMap.dll does it at 0x10009848; position.rx, rz (x, z here) only place the ship in the island's own sea.
 */
export function islandAt(islands: MapIsland[], x: number, z: number): MapIsland | null {
  let best: MapIsland | null = null;
  let bestDistance = Infinity;
  for (const island of islands) {
    const d = Math.hypot(island.centreX - x, island.centreZ - z);
    if (d < island.radius && d < bestDistance) {
      best = island;
      bestDistance = d;
    }
  }
  return best;
}

/** worldMap.date, starting where wdmInitWorldMap does. */
export class MapDate {
  year = 1630;
  month = 4;
  day = 15;
  hour = 10;
  minute = 24;

  /** seconds of play on the map. */
  advance(seconds: number): void {
    this.minute += seconds * HOURS_PER_SECOND * 60;
    while (this.minute >= 60) {
      this.minute -= 60;
      this.hour++;
    }
    while (this.hour >= 24) {
      this.hour -= 24;
      this.day++;
    }
    while (this.day > DAYS_IN_MONTH) {
      this.day -= DAYS_IN_MONTH;
      this.month++;
    }
    while (this.month > 12) {
      this.month -= 12;
      this.year++;
    }
  }

  get text(): string {
    const hour = String(this.hour).padStart(2, "0");
    const minute = String(Math.floor(this.minute)).padStart(2, "0");
    return `${this.day} ${MONTHS[this.month - 1]} ${this.year}, ${hour}:${minute}`;
  }
}

export type EncounterKind = "merchant" | "follow" | "warring";

/** Nations[] in order, ENGLAND to PORTUGAL. */
export const PIRATE = 3;
/** rNation.worldMapShip, from nations_init.c. */
export const NATION_MODELS = ["british", "french", "spanish", "pirates", "dutch", "portuguese"];
export const NATION_SAILS = ["parus_england.tga", "parus_france.tga", "parus_spain.tga", "parus_pirate.tga", "parus_holland.tga", "parus_portugal.tga"];
/** The player sails for England, and quests_reaction.c sets these against England at the start. */
const HOSTILE = [1, PIRATE];
/** Two of the three trade encounters in Encounters_init.c leave pirates out. */
const PIRATE_TRADE_CHANCE = 1 / 3;
/** iNearIslandNation is always PIRATE, and that nation wins outright on rand(2) == 1. */
const PIRATE_WINS = 1 / 3;

/** The nation loop in GenerateMapEncounter_Merchant and GenerateMapEncounter_War. */
export function rollNation(kind: EncounterKind, random: () => number = Math.random): number {
  const pirates = kind === "follow" || random() < PIRATE_TRADE_CHANCE;
  if (pirates && random() < PIRATE_WINS) return PIRATE;
  const nations = kind === "follow" ? HOSTILE : NATION_MODELS.map((_, i) => i).filter((i) => i !== PIRATE || pirates);
  return nations[Math.floor(random() * nations.length)];
}

export interface MapEncounter {
  /** Its slot in MapEncounters[]. */
  slot?: number;
  kind: EncounterKind;
  ship: MapShip;
  life: number;
  goal: { x: number; z: number } | null;
  nation: number;
  /** Rises over three seconds after the ship appears. */
  fadeIn: number;
  /** Starts falling for good when the ship has to go, and the ship slows with it. */
  fade: number;
  /** A warring ship's opponent, which lives and dies with it: WdmWarringShip::attack. */
  partner?: MapEncounter;
}

/** The script's speed percent as kMaxSpeed: wdmCreateMerchantShip and wdmCreateFollowShip. */
export function speedFromPercent(percent: number): number {
  const k = percent / 100;
  return k >= 0 ? k + 1 : 1 / (1 - k);
}

function limitLength(v: { x: number; z: number }): { x: number; z: number } {
  const length = v.x * v.x + v.z * v.z;
  if (length < 1) return v;
  const k = 1 / Math.sqrt(length);
  return { x: v.x * k, z: v.z * k };
}

/** WdmEnemyShip::FindShipsForce. Only merchants give way to the player. */
function shipsForce(e: MapEncounter, player: MapShip, others: MapShip[]): { x: number; z: number } {
  const me = e.ship;
  let sx = 0;
  let sz = 0;
  for (const ship of others) {
    if (ship === me || (ship === player && e.kind !== "merchant")) continue;
    const fx = me.x - ship.x;
    const fz = me.z - ship.z;
    const distance = fx * fx + fz * fz - 25 * 25;
    if (distance > 25 * 25) continue;
    const k = 0.2 / Math.sqrt(Math.max(0.1, distance));
    const ax = fx * k;
    const az = fz * k;
    sx += ax - az * Math.cos(ship.yaw) * 0.01;
    sz += az + ax * Math.sin(ship.yaw) * 0.01;
  }
  return limitLength({ x: sx, z: sz });
}

/** The push off every island, from WdmIslands, with FindIslandForce's slide along it. */
export function islandForce(x: number, z: number, move: { x: number; z: number }, islands: MapIsland[]): { x: number; z: number } {
  let fx = 0;
  let fz = 0;
  for (const island of islands) {
    const dx = x - island.centreX;
    const dz = z - island.centreZ;
    const k = 1 / Math.pow(Math.max(0.01, dx * dx + dz * dz - island.kRadius * island.radius * island.radius), 0.8);
    fx += dx * k;
    fz += dz * k;
  }
  const f = limitLength({ x: fx, z: fz });
  // Round the island on whichever side is nearer the way the ship wants to go.
  const side = -f.x * move.z + f.z * move.x < 0 ? -1 : 1;
  return { x: f.x + f.z * side * 1.5, z: f.z - f.x * side * 1.5 };
}

/** WdmEnemyShip::Move's sum of forces. */
export function steerEncounter(e: MapEncounter, player: MapShip, dt: number, others: MapShip[] = [], islands: MapIsland[] = []): void {
  const to = e.kind === "follow" ? player : (e.goal ?? player);
  // WdmWarringShip keeps WdmEnemyShip's FindMoveForce, which wants nothing: the fight and the coasts move it.
  const move = e.kind === "warring" ? { x: 0, z: 0 } : limitLength({ x: to.x - e.ship.x, z: to.z - e.ship.z });
  const land = islandForce(e.ship.x, e.ship.z, move, islands);
  const s = shipsForce(e, player, others);
  e.ship.steer(dt, move.x + 1.5 * land.x + 1.1 * s.x, move.z + 1.5 * land.z + 1.1 * s.z, e.fade);
  e.life -= dt;
}

/**
 * WdmEnemyShip::Update: how solid the ship is. Past the view distance it cannot be seen at all, and once
 * it has to go it fades and slows to a stop. Returns the alpha. A fade of 0 means the ship is gone.
 */
export function fadeEncounter(e: MapEncounter, dt: number, distance: number, arrived: boolean): number {
  e.fadeIn = Math.min(1, e.fadeIn + FADE_IN * dt);
  if (e.fade >= 1) {
    if (distance > DISTANCE_KILL || e.life <= 0 || arrived) e.fade = 0.99999;
  } else e.fade = Math.max(0, e.fade - FADE_OUT * dt);
  return clamp((1 - (distance - VIEW_MIN) / (VIEW_MAX - VIEW_MIN)) * e.fadeIn * e.fade, 0, 1);
}

/**
 * WorldMap::CreateWarringShips: two ships either side of a point, a little more than a hull's length apart,
 * each facing across the line between them. Their nations are
 * the scripts' to choose.
 */
export function warringPair(x: number, z: number, life: number, random: () => number = Math.random): MapEncounter {
  const moveRadius = 2 * MODEL_RADIUS * (0.4 + Math.floor(random() * 4) * (0.1 / 3));
  const angle = random() * Math.PI * 2;
  const dx = moveRadius * Math.cos(angle);
  const dz = -moveRadius * Math.sin(angle);
  const make = (sx: number, sz: number): MapEncounter => ({
    kind: "warring",
    ship: new MapShip(sx, sz, angle + Math.PI * Math.floor(random() * 2), random),
    life,
    goal: null,
    nation: PIRATE,
    fadeIn: 0,
    fade: 1,
  });
  const one = make(x + dx, z + dz);
  const two = make(x - dx, z - dz);
  one.partner = two;
  two.partner = one;
  return one;
}

/** One puff of a broadside's smoke, as an RS_RECT of WdmWarringShip. */
export interface SmokePuff {
  x: number;
  y: number;
  z: number;
  angle: number;
  size: number;
  alpha: number;
  time: number;
  rate: number;
  spin: number;
  vx: number;
  vz: number;
}

/**
 * WdmWarringShip::Update's smoke: now and then a broadside, twelve puffs out of each side, that burst out,
 * stop, swell and fade over two to four seconds. Another comes only once the last has gone.
 */
export class WarSmoke {
  readonly puffs: SmokePuff[] = [];
  private wait = 5;

  update(dt: number, ship: MapShip, alpha: number, random: () => number = Math.random): void {
    this.wait += dt;
    if (!this.puffs.length && random() * 20 < this.wait - 5) {
      this.wait = 0;
      const fx = Math.sin(ship.yaw);
      const fz = Math.cos(ship.yaw);
      for (const side of [1, -1]) {
        for (let i = 0; i < 12; i++) {
          const along = 2.5 * (1 - random() * 2);
          const speed = side * 30 * (0.6 + random() * 0.4);
          this.puffs.push({
            x: ship.x + fx * along,
            y: 2,
            z: ship.z + fz * along,
            angle: random() * 6,
            size: 0,
            alpha: 0,
            time: 0,
            rate: 1 / (2 + random() * 2),
            spin: 0.3 * (1 - random() * 2),
            // The ship's right hand, Vx, is (cos yaw, -sin yaw).
            vx: fz * speed,
            vz: -fx * speed,
          });
        }
      }
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.time += p.rate * dt;
      if (p.time >= 1) {
        this.puffs.splice(i, 1);
        continue;
      }
      const k = Math.max(0, 1 - 12 * p.time);
      p.x += p.vx * k * k * dt;
      p.z += p.vz * k * k * dt;
      p.angle += p.spin * dt;
      p.size = 3 * (0.5 + p.time * p.time * 0.9);
      const a = Math.sqrt(p.time);
      p.alpha = (1 - 4 * (a - 0.5) * (a - 0.5)) * 0.3 * clamp(alpha, 0, 1);
    }
  }
}

/** wdmShipEncounter: chances build with time, and the map never holds more than five. */
export class EncounterGenerator {
  private merchant = 0;
  private follow = 0;
  private warring = 0;
  private clock = 0;

  /** isLand says whether a ship could lie at a spot. With no clear water found, no ship appears this time. */
  update(
    dt: number,
    count: number,
    x: number,
    z: number,
    islands: MapIsland[],
    random: () => number = Math.random,
    isLand: (x: number, z: number) => boolean = () => false,
  ): MapEncounter | null {
    this.clock += dt;
    if (this.clock < ROLL_PERIOD) return null;
    dt = this.clock;
    this.clock = 0;
    if (count >= MAX_ENCOUNTERS) {
      this.merchant = 0;
      this.follow = 0;
      this.warring = 0;
      return null;
    }
    this.merchant += dt * MERCHANT_RATE * 1000;
    this.warring += dt * WARRING_RATE * 1000;
    this.follow += dt * FOLLOW_RATE * 1000;
    let kind: EncounterKind | null = null;
    if (random() * 1001 + 1 < this.merchant) {
      this.merchant = 0;
      kind = "merchant";
    } else if (random() * 1001 + 1 < this.warring) {
      this.warring = 0;
      kind = "warring";
    } else if (random() * 1001 + 1 < this.follow) {
      this.follow = 0;
      kind = "follow";
    }
    if (!kind) return null;
    let spot: { x: number; z: number } | null = null;
    for (let i = 0; i < SPAWN_TRIES && !spot; i++) {
      const angle = random() * Math.PI * 2;
      const distance = SPAWN_MIN + random() * (SPAWN_MAX - SPAWN_MIN);
      const at = { x: x + Math.sin(angle) * distance, z: z + Math.cos(angle) * distance };
      if (!isLand(at.x, at.z)) spot = at;
    }
    if (!spot) return null;
    const life = MIN_LIFE + random() * (MAX_LIFE - MIN_LIFE);
    if (kind === "warring") return warringPair(spot.x, spot.z, life, random);
    const ship = new MapShip(spot.x, spot.z, random() * Math.PI * 2, random);
    ship.speedScale = speedFromPercent(Math.floor(random() * 51) - 20); // rand(50) - 20
    const goal = islands.length ? islands[Math.floor(random() * islands.length)] : null;
    return { kind, ship, life, goal, nation: rollNation(kind, random), fadeIn: 0, fade: 1 };
  }
}

export interface MapStorm {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  life: number;
}

/** wdmStormGen: one storm at a time, far rarer than ships. */
export class StormGenerator {
  private chance = 0;
  private clock = 0;

  update(dt: number, storms: number, x: number, z: number, random: () => number = Math.random): MapStorm | null {
    this.clock += dt;
    if (this.clock < ROLL_PERIOD) return null;
    dt = this.clock;
    this.clock = 0;
    if (storms >= 1) {
      this.chance = 0;
      return null;
    }
    this.chance += dt * STORM_RATE * 1000;
    if (random() * 1001 >= this.chance) return null;
    this.chance = 0;
    const angle = random() * Math.PI * 2;
    const distance = STORM_SPAWN_MIN + random() * (STORM_SPAWN_MAX - STORM_SPAWN_MIN);
    const heading = random() * Math.PI * 2;
    return {
      x: x + Math.sin(angle) * distance,
      z: z + Math.cos(angle) * distance,
      dirX: Math.sin(heading),
      dirZ: Math.cos(heading),
      speed: STORM_MIN_SPEED + random() * (STORM_MAX_SPEED - STORM_MIN_SPEED),
      life: STORM_MIN_LIFE + random() * (STORM_MAX_LIFE - STORM_MIN_LIFE),
    };
  }
}

/** Fight rules from PROGRAM/Loc_ai/LAi_fightparams.c. */

export const SKILL_MAX = 10; // SKILL_MAX in the scripts
export const LAI_DEFAULT_HP = 40;
/** Character::CheckAttackHit defaults, as man.ani gives no "Dist" or "Ang" data. */
export const ATTACK_DISTANCE = 2.4;
export const ATTACK_ANGLE_DEGREES = 60;
/** Damage a block lets through, from LAi_ApplyCharacterBladeDamage. */
const BLOCKED_DAMAGE = 0.3;

export interface Weapon {
  damageMin: number;
  damageMax: number;
}

/** Item stats in initItems.c are percentages. */
export interface Fighter {
  hp: number;
  maxHp: number;
  fencing: number;
  blade: Weapon;
  piercing: number;
  block: number;
  gun: Weapon;
  accuracy: number;
  immortal: boolean;
  blocking: boolean;
  /** character.rank, which experience is weighed by. */
  rank: number;
  /** The perks these rules ask about, by name. */
  perks: ReadonlySet<string>;
}

export const BLADE_1: Weapon = { damageMin: 10, damageMax: 15 };
export const PISTOL_1: Weapon = { damageMin: 30, damageMax: 45 };

export function makeFighter(hp: number, maxHp: number, fencing: number): Fighter {
  return {
    hp,
    maxHp,
    fencing,
    blade: BLADE_1,
    piercing: 0.1,
    block: 0.1,
    gun: PISTOL_1,
    accuracy: 0.3,
    immortal: false,
    blocking: false,
    rank: 1,
    perks: new Set(),
  };
}

/** LAi_GetCharacterFightLevel */
export function fightLevel(f: Fighter): number {
  return Math.max(0, Math.min(SKILL_MAX, f.fencing)) / SKILL_MAX;
}

/**
 * Reputation lost for a blow, from LAi_ApplyCharacterBladeDamage: striking anyone without a blade
 * drawn costs 1, and killing them 3 more. Fair fights cost nothing.
 */
export function reputationLoss(targetHadBlade: boolean, killed: boolean): number {
  if (targetHadBlade) return 0;
  return killed ? -4 : -1;
}

/** Seconds a blocked hit takes off a held block, per point of fight level: NPCharacter::HitChild. */
export const BLOCK_WEAR = 0.01;

/** How long an NPC holds a block: NPCharacter::DoFightBlock. Weak fighters cower behind it longer. */
export function blockSeconds(f: Fighter, random: () => number = Math.random): number {
  const level = fightLevel(f);
  const min = 0.8 + (1 - level) * 0.8;
  const max = min + (1.1 - level) * 2.5;
  return min + random() * (max - min);
}

const roll = (random: () => number) => Math.floor(random() * 101) * 0.01;

/** LAi_BladeCalcDamage */
function bladeDamage(attacker: Fighter, random: () => number): number {
  const { damageMin: min, damageMax: max } = attacker.blade;
  return min + (max - min) * roll(random);
}

/** LAi_BladeApplySkills */
export function applySkills(attacker: Fighter, enemy: Fighter, damage: number): number {
  const a = fightLevel(attacker);
  const e = fightLevel(enemy);
  return a >= e ? damage * (1 + 2 * (a - e)) : damage * (1 + 0.5 * (a - e));
}

/** LAi_BladeFindPiercingProbability */
export function piercingChance(attacker: Fighter, enemy: Fighter, hitDamage: number): number {
  let a = fightLevel(attacker);
  const e = fightLevel(enemy);
  if (a < e) a = e;
  const p = attacker.piercing - enemy.block + (a - e) * 0.5;
  const k = hitDamage * 0.5 + 0.5;
  const perk = enemy.perks.has("AdvancedDefense") ? 0.5 : enemy.perks.has("BasicDefense") ? 0.75 : 1;
  return p * perk * k * k;
}

export interface HitResult {
  damage: number;
  killed: boolean;
  /** What the blow itself was worth, before skills, which experience is reckoned from. */
  raw: number;
  critical: boolean;
}

const MISS: HitResult = { damage: 0, killed: false, raw: 0, critical: false };

/** The chance of a critical blow, and what it adds. */
function criticalHit(attacker: Fighter, enemy: Fighter, random: () => number): number {
  const chance = attacker.perks.has("SwordplayProfessional") ? { p: 25, by: 2 } : attacker.perks.has("CriticalHit") ? { p: 5, by: 1.5 } : null;
  if (!chance || Math.floor(random() * 101) > chance.p) return 0;
  return 20 + enemy.rank * chance.by;
}

/** LAi_ApplyCharacterBladeDamage. hitDamage is the swing's 0..1 strength. */
export function bladeHit(attacker: Fighter, enemy: Fighter, blocked: boolean, hitDamage = 1, random: () => number = Math.random): HitResult {
  if (enemy.immortal) return MISS;
  const critical = criticalHit(attacker, enemy, random);
  let breakBlock = attacker.perks.has("SwordplayProfessional") ? 0.25 : 0;
  if (attacker.perks.has("Rush")) breakBlock += 0.5;
  if (enemy.perks.has("Rush")) breakBlock += 0.9;
  if (blocked) {
    const p = piercingChance(attacker, enemy, hitDamage) + breakBlock;
    if (p < 0 || Math.floor(random() * 10001) > p * 10000) return MISS;
  }
  let raw = bladeDamage(attacker, random) * (attacker.perks.has("Rush") ? 1.5 : 1);
  raw *= enemy.perks.has("SwordplayProfessional") ? 0.6 : enemy.perks.has("AdvancedDefense") ? 0.8 : enemy.perks.has("BasicDefense") ? 0.9 : 1;
  let damage = applySkills(attacker, enemy, raw);
  if (blocked) damage *= BLOCKED_DAMAGE;
  return { ...applyDamage(enemy, Math.trunc(damage + critical + 0.5)), raw, critical: critical > 0 };
}

/** LAi_BladeCalcExperience, and the same for a shot: how much the blow was worth, by the two ranks. */
function byRank(attacker: Fighter, enemy: Fighter, value: number): number {
  return (value * (1 + Math.max(1, enemy.rank) * 0.5)) / (1 + Math.max(1, attacker.rank) * 0.5);
}

/**
 * What LAi_ApplyCharacterBladeDamage and LAi_ApplyCharacterFireDamage pay. Killing adds LAi_CalcDeadExp, and striking
 * someone with no blade drawn earns nothing.
 */
export function hitExperience(attacker: Fighter, enemy: Fighter, hit: HitResult, enemyArmed: boolean): number {
  if (!enemyArmed) return 0;
  let exp = byRank(attacker, enemy, hit.raw);
  if (hit.killed) exp += byRank(attacker, enemy, (0.5 + 4 * fightLevel(enemy)) * enemy.maxHp) * 0.5;
  return Math.trunc(exp * 0.5 + 0.5);
}

/** itm.chargespeed of pistol1: seconds for one charge, before skill. */
export const GUN_CHARGE_SECONDS = 8;

/** LAi_GunReloadSpeed: charging is a quarter faster at full skill. */
export function gunReloadSeconds(f: Fighter): number {
  const perk = f.perks.has("GunProfessional") ? 1.5 : f.perks.has("Gunman") ? 1.1 : 1;
  return GUN_CHARGE_SECONDS / ((1 + 0.25 * fightLevel(f)) * perk);
}

/** What LAi_fightparams.c tells NPCharacter, per second, by fight level. */
export function npcRates(f: Fighter): { attack: number; defence: number; fire: number; canFire: boolean } {
  const level = fightLevel(f);
  return {
    attack: 0.3 + level * 0.7, // LAi_NPC_GetAttackActive
    defence: 0.008 + level * 0.08, // LAi_NPC_GetAttackDefence
    fire: 0.001 + level * 0.06, // LAi_NPC_GetFireActive
    canFire: level > 0.1, // LAi_NPC_EnableFire
  };
}

/** A body for a shot to hit, standing at feet. */
export interface ShotTarget {
  x: number;
  y: number;
  z: number;
}

const BODY_RADIUS = 0.45;
const BODY_HEIGHT = 1.9;

/**
 * The nearest body the line of the crosshair passes through, or -1, and how far along the line it is.
 * The line is checked at the body's height, a slice at a time, against an upright cylinder.
 */
export function bodyOnLine(from: ShotTarget, along: ShotTarget, bodies: ShotTarget[], reach: number): { index: number; distance: number } {
  let index = -1;
  let distance = Infinity;
  bodies.forEach((body, i) => {
    const dx = body.x - from.x;
    const dz = body.z - from.z;
    const flat = Math.hypot(along.x, along.z);
    if (flat < 1e-4) return;
    const t = (dx * along.x + dz * along.z) / (flat * flat); // the closest approach, seen from above
    const side = Math.abs(dx * along.z - dz * along.x) / flat;
    if (side > BODY_RADIUS || t <= 0) return;
    const halfChord = Math.sqrt(BODY_RADIUS * BODY_RADIUS - side * side) / flat;
    for (const s of [t - halfChord, t, t + halfChord]) {
      const height = from.y + along.y * s - body.y;
      if (s > 0 && s <= reach && s < distance && height >= 0 && height <= BODY_HEIGHT) {
        index = i;
        distance = s;
        break;
      }
    }
  });
  return { index, distance };
}

/** LAi_GunCalcProbability. closeness is 1 at the muzzle and 0 at the end of the shot. */
export function gunHitChance(attacker: Fighter, closeness: number): number {
  if (closeness >= 0.9) return 1;
  const pmin = attacker.accuracy + 0.3 * fightLevel(attacker);
  const perk = attacker.perks.has("GunProfessional") ? 0.25 : attacker.perks.has("Gunman") ? 0.1 : 0;
  return pmin + (1 - pmin) * (closeness / 0.9) + perk;
}

/** LAi_ApplyCharacterFireDamage */
export function gunHit(attacker: Fighter, enemy: Fighter, closeness: number, random: () => number = Math.random): HitResult {
  if (enemy.immortal) return MISS;
  if (Math.floor(random() * 10001) > gunHitChance(attacker, closeness) * 10000) return MISS;
  const { damageMin: min, damageMax: max } = attacker.gun;
  const raw = min + (max - min) * roll(random);
  return { ...applyDamage(enemy, Math.trunc(raw + 0.5)), raw, critical: false };
}

function applyDamage(enemy: Fighter, damage: number): { damage: number; killed: boolean } {
  enemy.hp = Math.max(0, enemy.hp - damage);
  return { damage, killed: enemy.hp <= 0 };
}

/** The swing's reach: inside ATTACK_DISTANCE and within the arc either side of the facing. */
export function inAttackArc(fromX: number, fromZ: number, yaw: number, toX: number, toZ: number): boolean {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const d = Math.hypot(dx, dz);
  if (d > ATTACK_DISTANCE) return false;
  if (d < 1e-4) return true;
  const cos = (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / d;
  return cos >= Math.cos((ATTACK_ANGLE_DEGREES * Math.PI) / 180);
}

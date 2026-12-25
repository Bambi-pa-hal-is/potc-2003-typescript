import { bring2Range, KNOTS_TO_METRES } from "./sailing";

/** Boarding, from Ship_CheckMainCharacter in AIShip.c, AIAbordage.c and LAi_boarding.c. */

export const DECK_CREW = 4; // the rld locators: maxcrew starts at 4 and each further deck adds 4
export const BRDLT_MAXCREW = 24;
const MORALE_NORMAL = 45;
const MORALE_MAX = 99;
const MORALE_MIN = 0;
/** LAi_BoardingGroupKill: PostEvent("LAi_event_boarding_EnableReload", 5000). */
export const ENABLE_RELOAD_SECONDS = 5;
/** LAi_SetAdjustFencingSkill(chr, 2.0, 5.0) stores the minimum in both fields, so the range never applies. */
const ADJUST_FENCING = 2;

export interface HullAt {
  x: number;
  z: number;
  yaw: number;
  /** Knots, as the helm keeps it. */
  speed: number;
  /** Ship.BoxSize.x: the model's whole width. */
  width: number;
}

/** The player's max abordage parameters. grappling is TmpSkill.Grappling, 0..1. */
/** reach: fGrapplingPerk, 1.15 for LongRangeGrappling and 1.25 more for GrapplingProfessional. */
export function abordageLimits(grappling: number, reach = 1): { distance: number; angle: number; speed: number } {
  return {
    distance: reach * bring2Range(15, 40, 0, 1, grappling),
    angle: bring2Range(0.7, 0.45, 0, 1, grappling),
    speed: bring2Range(3, 5, 0, 1, grappling),
  };
}

/** The dot of the two headings: d_ay in AIShip::CheckStartPosition's neighbour, ai_ship.cpp. */
export function headingDot(a: HullAt, b: HullAt): number {
  return Math.sin(a.yaw) * Math.sin(b.yaw) + Math.cos(a.yaw) * Math.cos(b.yaw);
}

/** GetCurrentSpeed is in metres a second, and the other ship counts along its share of our heading. */
export function relativeSpeed(a: HullAt, b: HullAt): number {
  return (a.speed - headingDot(a, b) * b.speed) * KNOTS_TO_METRES;
}

/** The gap the grapnels must reach. Negative when the boxes overlap. */
export function abordageDistance(a: HullAt, b: HullAt): number {
  return Math.hypot(a.x - b.x, a.z - b.z) - b.width / 2 - a.width / 2;
}

/** bAbordageShipCanBe: about level with the enemy, near enough, and not going much faster than they are. */
export function canBoard(ours: HullAt, theirs: HullAt, grappling: number, reach = 1): boolean {
  const limit = abordageLimits(grappling, reach);
  const angled = Math.abs(headingDot(ours, theirs)) > limit.angle && relativeSpeed(ours, theirs) < limit.speed;
  return angled && abordageDistance(ours, theirs) < limit.distance;
}

/** The one place the original boards the player unasked: a crew that outfights them by a fifth. */
export function enemyWantsBoarding(ourFencing: number, ourCrew: number, enemyCrew: number, pirate: boolean): boolean {
  const ours = 0.1 + ourFencing * ourCrew;
  // The script reads fEnemyFencing from the player's own TmpSkill. Kept: it is what the game does.
  const theirs = 0.1 + ourFencing * enemyCrew;
  return (theirs / ours) * (pirate ? 1.4 : 1) > 1.2;
}

/** Abordage_ReloadEndFade. Equal hulls skip both branches, which leaves a tiny fraction of a hit point. */
export function grappleDamage(enemyHp: number, ourHp: number, random: () => number = Math.random): number {
  const share = 0.1 + random() * 0.2;
  if (enemyHp > ourHp) return share * ourHp;
  if (enemyHp < ourHp) return share * enemyHp;
  return share;
}

/** Ship_ApplyHullHitpoints's argument: fHP * (1.05 - TmpSkill.Sneak). */
export function afterGrapple(hp: number, damage: number, sneak: number): number {
  return Math.max(0, hp - damage * (1.05 - sneak));
}

function moraleShare(morale: number): number {
  return Math.max(-0.5, Math.min(0.5, (morale - MORALE_NORMAL) / (MORALE_MAX - MORALE_MIN)));
}

export function playerSideHp(maxHp: number, morale: number): number {
  return maxHp * (moraleShare(morale) * 0.3 + 1);
}

export function enemySideHp(maxHp: number, morale: number): number {
  return maxHp * (moraleShare(morale) * 0.3 + 1.2);
}

/** boarding_exp. Levels are LAi_GetCharacterFightLevel, 0..1. */
export function boardingExperience(enemyRank: number, enemyCrew: number, enemyLevel: number, ourLevel: number): number {
  return 100 + Math.max(0, enemyRank * 100) + (10 * enemyCrew * (enemyLevel * 9 + 1)) / (ourLevel * 9 + 1);
}

/** How many people one chain of decks holds. decks is the number of locations, nextdeck by nextdeck. */
export function deckCapacity(decks: number): number {
  return Math.min(BRDLT_MAXCREW, DECK_CREW * Math.max(1, decks));
}

/**
 * Both crews, scaled so the larger fits the decks and the odds hold. `rel` comes from two ints, and the
 * script language divides those as ints before the result lands in the float.
 */
export function scaleCrews(ourCrew: number, enemyCrew: number, capacity: number): { ours: number; enemy: number } {
  let m = Math.max(1, ourCrew);
  let e = Math.max(1, enemyCrew);
  if (m > e) {
    if (m > capacity) {
      const rel = Math.trunc(m / capacity);
      m = capacity;
      e = Math.trunc(e / rel + 0.5);
    }
  } else if (e > capacity) {
    const rel = Math.trunc(e / capacity);
    e = capacity;
    m = Math.trunc(m / rel + 0.5);
  }
  return { ours: Math.max(1, m), enemy: Math.max(1, e) };
}

/** LAi_AdjustFencingSkill for the people on deck. */
export function adjustedFencing(playerFencing: number): number {
  return Math.max(1, Math.min(10, Math.trunc(playerFencing + ADJUST_FENCING + 0.5)));
}

export function allyHp(base: number, random: () => number = Math.random): number {
  return Math.trunc(base + Math.floor(random() * 26) - 10);
}

export function enemyHp(base: number, random: () => number = Math.random): number {
  return Math.trunc(base + Math.floor(random() * 21) - 10);
}

/** LAi_NPC_Equip's r: rank + rand(3) - 1. At zero or below the fighter keeps the saber they were given. */
export function equipRank(rank: number, random: () => number = Math.random): number {
  return Math.min(15, rank + Math.floor(random() * 4) - 1);
}

/** What is left of the enemy's crew: boarding_enemy_base_crew * (0.1 + rand(20) * 0.01). */
export function survivingEnemyCrew(baseCrew: number, random: () => number = Math.random): number {
  return Math.trunc(baseCrew * (0.1 + Math.floor(random() * 21) * 0.01) + 0.5);
}

/** The state LAi_boarding.c holds in its globals. */
export class Boarding {
  /** boarding_player_crew and boarding_enemy_crew: people not yet on deck. */
  ourCrew: number;
  enemyCrew: number;
  /** How many real sailors one fighter stands for. */
  readonly perFighter: number;
  readonly enemyBaseCrew: number;
  readonly experience: number;
  /** Seconds until LAi_EnableReload, once the enemy on this deck are down. */
  reloadIn = -1;
  /** LAi_EnableReload has run: "Reload" is the active action. */
  canLeave = false;
  /** With other players: what this fight is called, who began it, and that its people are yet to be seen here. */
  battle = "";
  by = 0;
  waiting = false;

  constructor(
    readonly deck: string,
    readonly decks: number,
    ourCrew: number,
    enemyCrew: number,
    readonly ourHp: number,
    readonly enemyHpBase: number,
    readonly enemyRank: number,
    enemyLevel: number,
    ourLevel: number,
    /** boarding_officers: they come over with the player, on top of the crew. */
    readonly officers = 0,
  ) {
    this.enemyBaseCrew = enemyCrew;
    const sized = scaleCrews(ourCrew, enemyCrew, deckCapacity(decks));
    this.ourCrew = sized.ours;
    this.enemyCrew = sized.enemy;
    this.perFighter = (ourCrew + officers + 1) / (sized.ours + officers + 1);
    this.experience = boardingExperience(enemyRank, enemyCrew, enemyLevel, ourLevel);
  }

  /** LAi_SetBoardingActors: the crew in what is left of loc1..3 by the officers still standing, and four of the enemy at aloc0..3. */
  muster(officers = 0): { allies: number; enemies: number } {
    const allies = Math.max(0, Math.min(DECK_CREW - 1 - officers, this.ourCrew));
    const enemies = Math.min(DECK_CREW, this.enemyCrew);
    this.ourCrew -= allies;
    this.enemyCrew -= enemies;
    this.reloadIn = -1;
    this.canLeave = false;
    return { allies, enemies };
  }

  /** The player's crew at the end: (boarding_player_crew + officers + 1) * crew_per_chr. */
  finalCrew(): number {
    return Math.trunc((this.ourCrew + this.officers + 1) * this.perFighter + 0.5);
  }
}

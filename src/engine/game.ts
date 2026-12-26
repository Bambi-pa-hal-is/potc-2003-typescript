import * as THREE from "three";
import { computeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";
import { parsePtc } from "../formats/ptc";
import { parseGm, type GmLabel } from "../formats/gm";
import { applyModelSetup, collisionGeometry, getTexture, loadStaticModel, setLightmapPath, type Lighting } from "./assets";
import { Character } from "./character";
import { CharacterGroups, installGroups, type GroupsWorld } from "./groups";
import { adjustedFencing, afterGrapple, allyHp, Boarding, canBoard, DECK_CREW, ENABLE_RELOAD_SECONDS, enemyHp, enemySideHp, enemyWantsBoarding, equipRank, grappleDamage, playerSideHp, survivingEnemyCrew, type HullAt } from "./boarding";
import { coronaGlow, DAY_LIGHTS, flickerLight, makeLight, MAX_LIGHTS, nearestLights, NIGHT_LIGHTS, parseLights, type Light, type LightType } from "./lights";
import { bodyOnLine, gunReloadSeconds, BLOCK_WEAR, bladeHit, blockSeconds, fightLevel, gunHit, hitExperience, inAttackArc, LAI_DEFAULT_HP, makeFighter, npcRates, reputationLoss, type Fighter, type HitResult } from "./combat";
import { parseFaces, parseStrings } from "./texts";
import type { HudView, MapLabel, OverlayView } from "../ui/renderer";
import { Shops, type IslandInfo, type IslandReload } from "../ui/shop";
import { type SailOrder, waveringWind, bring2Range, Helm, KNOTS_TO_METRES, stormHullDamage, stormSailDamage, stormShove, type Wind } from "./sailing";
import { ShadowSystem, type ShadowCaster, type V3 } from "./shadows";
import { BrowserStore, dumpObj, dumpTables, packOrder, QUEST_FLAGS, restoreObj, restoreTables, SAVE_VERSION, type SavedGame, unpackOrder } from "./savegame";
import { ShipModel } from "./ship";
import { Crew, SHIP_SAIL, SHIP_STORM, SHIP_WAR, ShipCrew } from "./shipcrew";
import { FireEffects } from "./shipfire";
import { PRESETS, type Look, SeaParticles, type ParticleSystem, type PresetName } from "./particles";
import { BladeTrail } from "./bladetrail";
import { BodySplash, Flies } from "./landanimals";
import { planWildlife, Wildlife } from "./wildlife";
import { periscopeDay, SeaCreatures } from "./seacreatures";
import { dropCargo, goodDepth, PICKUP_CHECK_SECONDS, type FloatingGood } from "./seagoods";
import { Battery, cannonDamage, FORT_ABORDAGE, FORT_NORMAL, type FortCannon } from "./fort";
import { Captain, type Shot, type Task, type Waters } from "./captain";
import { parseGraph, pursuitStart, SeaChart, startBerth, type SeaPoint } from "./seachart";
import { COLLISION_DEPTH, grind, onStrand, ramShips, strikeLand, traceHull } from "./collision";
import { branderDistance, BRANDER_FUSE, detonate, rigDamageFactor, SIDES, Ball, BALL_TIME_SCALE, CANNON_12, maxRange, Warship, type SeaPerks, type ShipClass } from "./seabattle";
import { MapCompass, MapCounter } from "./mapcounter";
import { Splashes } from "./splash";
import { Rain } from "./rain";
import { AmbientCloudField, stormClouds, stormOpacity, STORM_CLOUD_HEIGHT, STORM_KILL_DISTANCE, type WdmCloud } from "./wdmcloud";
import { BowSpray, ShipFoam } from "./seafoam";
import { GameLog } from "../ui/gamelog";
import { WaterRings, type RingKind } from "./waterrings";
import { ShipBlots, hullTriangles, rayToHull } from "./blots";
import { ShipFlags } from "./flags";
import { Seagulls } from "./seagulls";
import { ButterflyFlight, ButterflyMeshes } from "./butterflies";
import { FLOTSAM_MODELS, SinkSchedule, oneFlotsam, stepFlotsam, type Flotsam } from "./sinkeffect";
import { ABILITIES, CommandMenu, rowIcons, type AbilityId, type MenuRows, type SeaMenuState, type SeaOrder } from "./seacommands";
import { landRow, type LandChoice, type LandCommandId, type LandMenuState, type LandOrder, type LandStage } from "./landcommands";
import { MapInstance, MapSea, MapWake } from "./mapscene";
import { SHIRT_COLOURS, type ShirtColour } from "./shirt";
import { rideWaves } from "./waves";
import { DAYS_IN_MONTH, EncounterGenerator, WarSmoke, fadeEncounter, fadeLocationLabels, islandAt, TRACK_LINES, trackStrip, updateTrack, type MapLocation, MAP_TO_SEA_SCALE, MapDate, MapShip, NATION_MODELS, NATION_SAILS, PIRATE, steerEncounter, STORM_RADIUS, StormGenerator, type MapEncounter, type MapIsland, type MapStorm } from "./worldmap";
import { config } from "./config";
import { DialogSession, rolls, seeded, type DialogLine } from "./dialog";
import { loadGrass } from "./grass";
import { indoors, islandKey, landing, nearest, nextDoors, WORLD, type LandMapState, type MapDoor } from "./landmap";
import { liveModels, loadLocationTable, type LocationDef, type ModelSetup, type ReloadLink } from "./locations";
import { bearing, destination, isDestination, nextStep } from "./hints";
import { currentObjective, peopleAwaited, type Objective, type StoryState } from "./objectives";
import { isOnDuty, loadPeople, type PersonDef } from "./people";
import { cameraReach, followRadius, emptyInput, Player, SCENE_WALK_SPEED, START_PITCH, zoomBy, ZOOM_MIN, type PlayerInput } from "./player";
import { schemesFor, SoundSystem, type Point } from "./sound";
import { loadShoreMap, type ShoreMap, Sea, WEATHER_ID } from "./sea";
import { Plasma, PLASMA_AFT, PLASMA_LIGHT, PLASMA_UP } from "./plasma";
import { SeaMirror } from "./reflection";
import { overSea, OVER_SEA_LAYER } from "./oversea";
import type { Skies } from "../net/protocol";
import { Heavens, LAST_LAYER, REFLECTED_LAYER, skySettings } from "./sky";
import { Wakes } from "./wake";
import {  compositeFragment, quadVertex, skyFragment, skyVertex } from "./shaders";
import type { Avatar, Together } from "../net/together";
import type { Boarded } from "../net/fleet";
import { ALONE, type Rules } from "../net/rules";
import { also, type Order, type Stage } from "./actors";
import { bootStory, doorOpen, LOCATION_LOAD, LOCATION_UNLOAD, location as storyLocation } from "./story";
import { Obj, toNumber, toText, type Value } from "../script/vm";
import { gameFile, gameText } from "./vfs";
import { approach } from "./approach";
import { Fright, Habit, TICK, type Body } from "./habits";
import { CITIZEN_PACE, WALK_SPEED, Walker, partBodies } from "./walker";
import { interiorAmbient, parseWeather, shadowSunDirection, sunDirection, type Weather } from "./weather";
import { WalkMesh, type Vec3 } from "./walkmesh";

const FIREFLY: Look = { texture: "LocEfx/firefly.tga", frames: 4, grey: true };
const SPLASH_DROP: Look = { texture: "LocEfx/chrsplprt.tga" };

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const FIRST_LOCATION = "Tutorial_Deck";

const CHARACTER_HEIGHT = 1.8;
const LOOK_HEIGHT = 0.8; // LocationCamera::lookHeight
const CAMERA_RADIUS = 3.0;
const CAMERA_CLEARANCE = 0.25;
/** Eye height from the "camera" locator on the character model. */
const EYE_HEIGHT = 1.67;
const REACH = 2.2;
/** Closer than this the camera would sit inside the model, so the engine fades it out. */
const CHARACTER_FADE_DISTANCE = 0.8;
const ABSENT_ACTOR_SECONDS = 2;
/** How long someone whose address is this place may take to be logged in before their errand is called absent. */
const ABSENT_ARRIVING_SECONDS = 10;
/**
 * A quest errand's walk as Location.dll does it, measured with Frida on Massoni's walk to Oxbay_town's gate: about
 * 1.52 m a second, a turn of about 0.13 s before the first step, and there within 0.3 m (the goto's arrival radius).
 */
const ERRAND_WALK_SPEED = SCENE_WALK_SPEED;
const ERRAND_ARRIVE = 0.3;
const ERRAND_SET_OFF = 0.13;
/** What actors are told and finish, beside the scripts' Trace lines, when the side-by-side test asks for it. */
const sbsTrace = (line: string) => {
  if ((globalThis as { potcTrace?: boolean }).potcTrace) console.log(`[trace] ${line}`);
};
const QUEST_FADE_SECONDS = 0.5; // LAi_Fade's quests run at 0.5 and 1
const DEFAULT_LOCATOR_RADIUS = 1;
/** Enemies block the player as circles of this radius. */
const BODY_RADIUS = 0.55;
/**
 * How far apart people at peace and the player are kept: the original shoves each of them 0.32 m from a shared spot. Wider,
 * and the two guards outside Greenford's prison, 1.8 m apart, shut the player in when a quest walks them out between them.
 */
const PASSING_GAP = 0.64;
/**
 * Locator checks are on a character's centre, and bodies here keep each other 1.1 m apart, which the original's smaller
 * characters did not. Tutorial_FollowTheSpyglass needs the player and Hatcher both inside 0.5 m of one locator, which
 * 1.1 m of separation made impossible. Every radius gets this much extra.
 */
const LOCATOR_BODY_SLACK = 0.3;
const MAX_PEOPLE = 40;

/** characters.c: SetDefaultStayIdle, SetDefaultSitIdle, SetHuberAnimation and LAi_type_poor_Init, one picked after another. */
const STAND = Array.from({ length: 10 }, (_, i) => `idle_${i + 1}`);
const SIT = ["Sit_Look_Around", "Sit_Lower_head", "Sit_WaveFly", "Sit_Blew_1", "Sit_Blew_1", "Sit_Blew_1"];
const GOVERN = ["Gov_ObserveHands", "Gov_LegOnLeg", "Gov_Look_Around", "Gov_think_1", "Gov_think_2"];
const BEG = ["Ground_sitting", "Ground_look_around", "Ground_Scratch"];
const STAND_ARMED = ["fight stand_1", "fight stand_2", "fight stand_3", "fight stand_4"];
/** By the clip that names the pose. */
const POSES = new Map([STAND, SIT, GOVERN, BEG].flatMap((clips) => clips.map((c) => [c, clips] as const)));
/** The pose of a trade. All the rest stand. */
const TRADE_POSE: Record<string, string> = { sit: SIT[0], huber: GOVERN[3], poor: BEG[0] };
/** LAi_type_player_CharacterUpdate: a weapon held this long with nothing done is put away. */
const WEAPON_IDLE_SECONDS = 300;

export interface Status {
  location: string;
  prompt: string | null;
  message: string | null;
  hp: number;
  maxHp: number;
  /** The conversation on screen, if any. */
  dialog: (DialogLine & { speaker: string; head: string }) | null;
  /** A greeting is playing, which sets the head talking. */
  speaking: boolean;
}

const RUN_SPEED = 3.3; // "Walk speed" of the run clip
const FIGHT_REACH = 1.9;
/** With the rule on: how much farther off a running enemy begins a blow, and from where they sprint. */
const LUNGE_REACH = 0.9;
const SPRINT_AFTER = 4;
/** From LAi_afraid.c: closer than this and a frightened person runs. */
const PERSONAL_SPACE = 0.9;
const AUDIBLE_DISTANCE = 30;
const GUN_RANGE = 30;
const REGEN_PER_SECOND = 0.1; // LAI_DEFAULT_DLTHP
const POISON_PER_SECOND = 2;
/** A swing coming at them makes a parry this much likelier: NPCharacter looks at what its enemy is doing. */
const PARRY_ALERT = 12;
/** LAi_CharacterDead: the game ends this long after the player falls. */
const DEATH_SECONDS = 5;
/** ShipDead's PostEvent(GAME_OVER_EVENT, 15000), once the player's ship is going down. */
const SHIP_DEATH_SECONDS = 15;
/** GameOver's movies. "sea" picks one of two. */
const GAME_OVER_MOVIES: Record<string, string[]> = {
  sea: ["skeleton_on_beach", "undersea"],
  boarding: ["skeleton_on_beach"],
  land: ["blaze_land_dead"],
  mutiny: ["blaze_mutiny_dead"],
};
/** IconNum in CreateLandActionsEnvironment. */
const ACTION_CLOSED = 0;
const ACTION_RELOAD = 1;
const ACTION_TALK = 4;
/** MSG_MODEL_BLEND's 1000 ms on "blenditemlit". */
const ITEM_FADE_SECONDS = 1;
/** IconNum in CreateSeaActionsEnvironment. */
const SEA_ACTION_MOOR = 1;
const SEA_ACTION_BOARD = 2;
const SEA_ACTION_MAP = 9;
/** Shadow.Density.Head and Foot of the weather in use, argb(255,96,96,96) and argb(255,96,96,64). */
const SHADOW_DENSITY_HEAD: [number, number, number] = [96 / 255, 96 / 255, 96 / 255];
const SHADOW_DENSITY_FOOT: [number, number, number] = [96 / 255, 96 / 255, 64 / 255];
/**
 * WorldMap.dll's camera (REA: the constructor at 0x10001000, the init at 0x100010e0, the update at 0x10001150 and its
 * placement at 0x10001610). The script gives the height, worldMap.wdmCameraY = 250 (the camera clamps it to 50..300);
 * the constructor's pitch is 1.0 rad; the camera looks at a point height / tan(pitch) ahead of its own position, so it
 * is height / sin(pitch) from what it looks at.
 */
const MAP_CAMERA_HEIGHT = 250;
const MAP_CAMERA_PITCH = 1.0;
const MAP_CAMERA_RADIUS = MAP_CAMERA_HEIGHT / Math.sin(MAP_CAMERA_PITCH);
const MAP_TO_SEA_ENCOUNTERS_SCALE = 10; // WDM_MAP_TO_SEA_ENCOUNTERS_SCALE
/** objActivePerkShower.Textures: each texture's pictures across and down, the lit halves counted in. */
const PERK_GRIDS: Record<string, [number, number]> = { sea_abilitys: [8, 2], landcommands: [4, 4], timespeed: [1, 1], sinking: [1, 1] };
/** SunGlow's rays, and how far a ship's masts and yards reach from her middle. */
const SUN_TRACE = 10000;
const SHIP_REACH = 80;
/** SeaDeckCamera.h_def and StepUp, and a walking pace. */
const DECK_EYE_HEIGHT = 1.6;
const DECK_STEP_UP = 0.5;
const DECK_WALK_SPEED = 4;
interface DeckView {
  x: number;
  z: number;
  floor: number;
  eyeHeight: number;
  yaw: number;
  pitch: number;
  jump: number;
  velocity: number;
}
/** Where SailTo hands the helm back: within a long broadside of her target. */
const SAIL_TO_ARRIVED = 150;
const MAP_CONTACT_DISTANCE = 12;
/** Accuracy and Cannons skill: nothing raises them yet, so everyone fights at the starting value. */
const SEA_SKILL = 1;
const SINK_SECONDS = 8;
/** What PROGRAM/Weather/WhrInit.c includes. */
const WEATHER_FILES = ["Day", "Evening", "Morning", "Night", "DayStorm", "Special"];
/** LoadLocation's clock: how long the last location took, and what that adds. */
const LONG_STAY_SECONDS = 300;
const STAY_SECONDS = 100;
const SEA_CAMERA_RADIUS = 45;
const SEA_CAMERA_HEIGHT = 9;
const SEA_VIEW_DISTANCE = 30000;
const TOUCH_SOUND_GAP = 0.5; // ships in contact touch every frame
const MAP_MIN_PITCH = 0.6;
const SEA_PITCH = 0.25;
const MERCHANT_ARRIVAL = 30;
const LAND_VIEW_DISTANCE = 9000;
/** The ship's points that feel the waves, half of its length and beam. */
const HULL_LENGTH = 11;
const HULL_BEAM = 3;
const STORM_LOCK_SECONDS = 60; // iStormLockSeconds
/** How long ship_bow.wav is: it starts again when it has ended. */
const SHIP_BOW_SECONDS = 1.43;
/** The harbour limit does not apply out at sea, and storms use the waves' full height. */
const OPEN_SEA_HEIGHT = 1000;
/** A quarter of the original rain vertices per block keeps the browser draw cost down. */
const MAX_RAIN_DROPS = 2500;
/** Seconds between bolts in a lobby: the middle of what the script waits, 0.2 to 1.4. */
const LIGHTNING_SLOT = 0.8;
/** The original's R key speeds time at sea. Here Shift does, as it is already the run key. */
const SEA_TIME_SCALE = 4;
const SAIL_NAMES: Record<number, string> = { 0: "Sails furled", 0.5: "Half sail", 1: "Full sail" };

/** A ship lying at sea with someone in command of it. */
export interface SeaEnemy {
  war: Warship;
  model: ShipModel;
  sunk: number;
  captain: Obj;
  /** Ship.BoxSize.x. */
  width: number;
  /** Her whole length, as width is. */
  length: number;
  /** Stormed, not grappled: she is a fort. */
  fort?: boolean;
  /** Fighting the player. Others lie where they are until something changes that. */
  hostile: boolean;
  /** Her group in AIGroups[], if she is a quest ship. */
  group: string | null;
  /** A companion of the player's: sails with the flagship and fights whoever is at war with her. */
  friend?: boolean;
  /** A companion's place in the line (0 is the first). */
  slot?: number;
  /** AITASK_BRANDER: whom she is to burn, and once she is near, the seconds left and the fires still to be lit. */
  brander?: { target: SeaEnemy; fuse: number | null; sparks: { at: number; place: number }[] };
  /** Killed by shot or fire, and so may blow up; or blown up as a fire-ship, and so does. */
  shotDown?: boolean;
  blownUp?: boolean;
  /** With other players about: what she is called there, the player whose game sails her if it is not this one, and whose own ship she is. */
  key?: string;
  by?: number;
  player?: number;
  /** What her own game last said of her. */
  to?: { x: number; z: number; yaw: number; v: number; s: SailOrder };
  base?: { hp: number; sp: number; crew: number; fires: number };
  /** Another player is fighting on her deck. */
  boarded?: Boarded;
  /** At her wheel, and the seconds to her next Ship_CheckSituation. */
  master?: Captain;
  situation?: number;
}

/** A fort on this island's shore. */
interface SeaFort {
  battery: Battery;
  /** What balls strike. */
  walls: THREE.Mesh | null;
  captain: Obj;
  x: number;
  z: number;
  radius: number;
}

/** What lies in a location to pick up. A random item goes by its locator's number, a quest item by Items[]. */
interface GroundThing {
  slot: number;
  quest?: number;
  x: number;
  y: number;
  z: number;
  object: THREE.Object3D | null;
}

/** A ship to place on the water. Only one coming back from a boarding has a captain and a heading already. */
export interface SeaFoe {
  type: ShipClass;
  x: number;
  z: number;
  yaw?: number;
  captain?: Obj;
  sinking?: boolean;
  /** The nation's sail texture. Pirates without one. */
  sails?: string;
  /** A quest ship's group. */
  group?: string;
  /** Where a quest group waits in the island's locators, and her place in its line. */
  locator?: { group: string; name: string };
  line?: number;
  /** She belongs to a group in pursuit of the player's: she starts beside it. */
  pursues?: boolean;
  /** One of the player's companions: put by the flagship. */
  friend?: boolean;
}

/** The spyglass in use. */
type Scope = NonNullable<ReturnType<Shops["spyglass"]>>;
/** How high the eye is, and how far off the middle a ship can be and still be named. */
const SCOPE_HEIGHT = 8;
const SCOPE_FIELD = 0.5;
/** Metres between the two sides of a battle met on the map: the map's tenfold is a hull's length or two. */
const BATTLE_SPACING = 160;
/** LAi_CreateFantomCharacterEx's slots. */
const FANTOM_SLOTS = 32;
/** MIN_ENEMY_DISTANCE_TO_DISABLE_MAP_ENTER, and the same for coming ashore. */
const MIN_ENEMY_DISTANCE = 400;
/** How far a companion looks for a ship to fight. */
/** AIGroup::fDistanceBetweenGroupShips: a group lies in line astern. */
const GROUP_SPACING = 250;
const RELATION_CHECK_SECONDS = 1;

const MAX_GOLD = 999_999_999; // well inside the scripts' 32-bit ints, with room to add to it

/** The fader's times: 1.0 each way for a reload in locations.c, 0.7 and 0.5 at sea in sea.c. */
const RELOAD_FADE = 1;
const SEA_FADE_OUT = 0.7;
const SEA_FADE_IN = 0.5;

/** LAi_group: nobody, the player's crew, or LAI_GROUP_BRDENEMY. */
const CREW = 1;
/** Seconds, at least, between an NPC's swings. */
const NPC_ATTACK_GAP = 0.8;
/** How near the player an officer must be to look for someone to fight. */
const OFFICER_SEEK_RANGE = 6;
/** LAi_type_officer_CheckDists: an officer takes on an enemy this near both the player and themselves. */
const OFFICER_FIGHT_RANGE = 10;
/** And breaks off one they are still running after when the player is this far away. */
const OFFICER_LEASH = 12;
const BOARDERS = 2;
/** The types that go for the enemies their group knows of. Actors, sitters and governors never do. */
const FIGHTERS = new Set(["guardian", "patrol", "warrior", "officer", "monkey"]);
/** The types that fear an enemy: how near one must come, and how far off they breathe again. */
const TIMID: Record<string, { come: number; leave: number }> = {
  citizen: { come: 5, leave: 5 },
  merchant: { come: 4.5, leave: 5.5 },
  barman: { come: 3, leave: 4.5 },
  waitress: { come: 5, leave: 5 },
  poor: { come: 5, leave: 5 },
  stay: { come: 5, leave: 5 },
};
/** Drawn at 128 on a canvas of 720 by 540, and so at about twice that. */
const PICTURE_SIZE = 256;
const round1 = (n: number) => Math.round(n * 10) / 10;
/** How long the way to the objective stays on the screen. */
const GUIDE_SECONDS = 30;
/** Ship_CheckMainCharacter runs on SHIP_CHECK_RELOAD_ENABLE's second, not every frame. */
const ABORDAGE_CHECK_SECONDS = 1;
const MAX_DECKS = 6; // BRDLT_MAXCREW / 4

/** On the floor by LAi_ActorSetLayMode: they do not turn to whoever comes near. */
const isLying = (p: Person): boolean => p.idle === "Lay_1";

/** LAi_Character_Dead_Process posts LAi_event_Character_Dead this long after a death (10000 ms). */
const BODY_SECONDS = 10;

export interface Person {
  def: PersonDef;
  /** Another player, by their number in the lobby: their own game moves them and says what a blow does to them. */
  remote?: number;
  /** Which side of a boarding this person is on. Zero everywhere else, where the groups of the scripts tell friend from foe. */
  side: number;
  /** Whom they fight or fear while hostile. Null is the player. */
  foe: Person | null;
  /** Afraid of an enemy near them, not fighting one. */
  afraid?: boolean;
  /** Seconds until a guard looks again for a nearer enemy than the one at hand (LAi_guardian's etime). */
  pickIn?: number;
  /** Seconds until an officer thinks of their potions again. */
  drinkIn?: number;
  /** How close a chasing fighter was last time she made headway, and for how long she has not. */
  chaseMark?: { distance: number; time: number };
  /** Seconds since they fell. */
  deadFor?: number;
  /** Seconds until the next fight trace line. */
  traceAt?: number;
  character: Character;
  walker: Walker | null;
  pos: Vec3;
  yaw: number;
  phase: number;
  owed: number;
  gotos: Vec3[];
  idle: string;
  /** What they do while nobody bothers them, by their LAi type. */
  habit?: Habit | null;
  /** Where a citizen without a blade is with being afraid. */
  fright?: (Fright & { fled?: boolean; to?: Vec3; of?: object }) | null;
  /** A clip the habit has them play over the idle ones. */
  clip?: { name: string; loop: boolean; started?: boolean } | null;
  fighter: Fighter;
  armed: boolean;
  hostile: boolean;
  dead: boolean;
  /** Busy with a clip that must finish before it moves or attacks again. */
  acting: boolean;
  /** Has a pistol at all, and how far it is loaded. */
  gunCarried?: boolean;
  gunReady?: number;
  cooldown: number;
  /** Seconds left of a held block, as NPCharacter::blockTime. */
  blockTime: number;
  bladeOut: boolean;
  sheet: Obj | null;
  /** chr_ai.hp as last seen, to tell what the scripts changed from what the fight did. */
  syncedHp: number;
  /** Their group and locator when last placed. */
  address: string;
}

export class Game {
  /** Test harness may supply a seeded gameplay stream independently of rendering. */
  aiRandom: () => number = () => Math.random();
  citizenRoll = (max: number) => Math.floor(Math.random() * (max + 1));
  aiSeeded = false;
  readonly player = new Player();
  readonly input: PlayerInput = emptyInput();
  mesh: WalkMesh | null = null;
  location: LocationDef | null = null;
  character: Character | null = null;
  status: Status = { location: "", prompt: null, message: null, hp: LAI_DEFAULT_HP, maxHp: LAI_DEFAULT_HP, dialog: null, speaking: false };
  readonly fighter = makeFighter(LAI_DEFAULT_HP, LAI_DEFAULT_HP, 1);
  readonly sound = new SoundSystem();
  session!: DialogSession;
  private alarmed = false;
  /** The other players, while there are any. */
  coop: Together | null = null;
  /** The action key is down. */
  actionHeld = false;
  /** The main character, among those the groups know. */
  private readonly me = { player: true };
  /** CharactersGroups: friends, enemies, the alarm between each two groups, and whom everyone here knows of. */
  readonly groups = new CharacterGroups<object>();
  /** chr_ai.hp of everyone hurt, kept while they are not loaded. Zero means dead. */
  private readonly wounds = new Map<PersonDef, number>();
  /** actLoadFlag: a saved game is being entered, not a place walked into. */
  private restoring = false;
  private peacefulMusic: string | null = null;
  private wasAir = false;
  readonly sheets = new Map<PersonDef, Obj>();
  /** Where everyone was meant to be at the last login or recast: a quest that moves someone here logs them in. */
  private readonly lastLocation = new Map<PersonDef, string>();
  private gunReady = 1;
  respawn = 0;
  loading = false;
  /** Set by the page, so a failed shader reaches the player instead of only the console. */
  onError: ((error: Error) => void) | null = null;
  private table = new Map<string, LocationDef>();
  peopleDefs: PersonDef[] = [];
  people: Person[] = [];
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 9000);
  /** Everything in game coordinates; the mirror turns left-handed data right-handed. */
  private readonly world = new THREE.Group();
  readonly level = new THREE.Group();
  readonly crowd = new THREE.Group();
  private readonly environment = new THREE.Group();
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly postMaterial: THREE.ShaderMaterial;
  private target!: THREE.WebGLRenderTarget;
  private sea: Sea | null = null;
  private weather!: Weather;
  private colliders: THREE.Mesh[] = [];
  private locators: GmLabel[] = [];
  private nearbyDoor: ReloadLink | null = null;
  /** At a door that will not open now: the action key only knocks. */
  private shutDoor = false;
  /** lockedReloadLocator: the door the player came out at is not taken until they have stepped off it. */
  private reloadLock = "";
  /** The reload locators the player stands in, for the moment one is stepped into (Location_CharacterEntryToLocator). */
  private inReload = new Set<string>();
  private reloadLogged = false;
  private nearbyPerson: Person | null = null;
  private messageTimer = 0;
  /** ILogAndActions' log: the strings stacked under the action icon, each fading in its own time. */
  readonly log = new GameLog();
  private oneShot = false;
  /** The block button is down. Block is a hold, as Player::IsDoBlock reads it. */
  private blockHeld = false;
  /** Who the player is talking to. Only they stop: the world carries on, which multiplayer will need. */
  private speaker: Person | null = null;
  helm: Helm | null = null;
  shipModel: ShipModel | null = null;
  private rowboat: ShipModel | null = null;
  private moorings: { link: IslandReload; x: number; z: number }[] = [];
  private mooring: IslandReload | null = null;
  private seaYaw = 0;
  private seaPitch = SEA_PITCH;
  private shipPitch = 0;
  private shipRoll = 0;
  private shipY = 0;
  private wasForward = false;
  private wasBackward = false;
  /** Model to FaceId, from the table in characters_init.c. */
  private faces = new Map<string, number>();
  private mapShip: MapShip | null = null;
  private mapIslands: MapIsland[] = [];
  private mapIsland: MapIsland | null = null;
  private mapModel: THREE.Object3D | null = null;
  mapView: MapInstance | null = null;
  /** WdmCounter: the calendar in the corner. Kept once loaded. */
  private mapCounter: MapCounter | null = null;
  /** The command menu, on Enter: the sea's or the land's. */
  readonly commands = new CommandMenu();
  private commandsAtSea = false;
  /** SeaAI_SailToCharacter: the ship the helm is steering for, until a key takes the helm back. */
  private sailTarget: Warship | null = null;
  /** The way round the land here, for the captains. */
  private seaChart: SeaChart | null = null;
  private readonly relations = new Map<string, boolean>();
  private readonly groupClocks = new Map<string, number>();
  /** Ship_Turn180's TmpPerks.Turn: what is left of the half turn. */
  private turnLeft = 0;
  /** BallSplash: where balls fall in. */
  private wildlife: Wildlife | null = null;
  private creatures: SeaCreatures | null = null;
  private bodySplashes: { splash: BodySplash; drawn: { look: Look; sprites: BodySplash["sprites"] } }[] = [];
  /** The player is over the sea in a jump or a fall. */
  private aboveSea = false;
  private readonly bladeTrails = new Map<Character, BladeTrail>();
  private splashes: Splashes | null = null;
  private splashesLoading = false;
  private shoreMap: ShoreMap | null = null;
  private shoreTarget: THREE.WebGLRenderTarget | null = null;
  private readonly shoreCamera = new THREE.OrthographicCamera(-256, 256, 256, -256, 0, 96);
  private readonly shoreDepthMaterial = new THREE.MeshDepthMaterial({
    colorWrite: false,
    // Keep the shoreline and seabed, excluding elevated surfaces such as pier decking.
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.5)],
  });
  private hasShoreMeshes = false;
  private readonly afterSea = new THREE.Scene();
  /** The level's mirrored frame inside afterSea, and the world's depth that what is drawn there hides behind. */
  private readonly afterSeaWorld = new THREE.Group();
  private readonly afterSeaDepth: { value: THREE.Texture | null } = { value: null };
  private readonly afterSeaViewport = { value: new THREE.Vector2(1, 1) };
  /** The depth of the world as last drawn, without the sea. */
  readonly worldDepth = { sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport };
  /** SEAFOAM: the foam up each side of each ship's bow. */
  private readonly foams = new Map<ShipModel, ShipFoam>();
  private readonly sprays = new Map<ShipModel, { spray: BowSpray; toLevel: THREE.Matrix4; sound: number }>();
  /** Blot.dll: the marks balls leave on each ship's hull, and the hull points they were last weighed against. */
  private readonly blots = new Map<ShipModel, { blots: ShipBlots; hp: number }>();
  private blotTexture: THREE.Texture | null = null;
  /** SINKEFFECT: where ships went down, and the planks each place last sent up. */
  private sinks: { schedule: SinkSchedule; slots: ({ piece: Flotsam; mesh: THREE.Object3D } | null)[] }[] = [];
  /** WaterRings.dll: rings where feet come down in water. */
  private waterRings: WaterRings | null = null;
  private foamTexture: THREE.Texture | null = null;
  /** rigging.dll's FLAG: each ship's flags, by nation. */
  private readonly flags = new Map<ShipModel, ShipFlags>();
  private flagTexture: THREE.Texture | null = null;
  /** PEOPLE_ON_SHIP: the hands on each deck; null for a ship with no walk map. */
  private readonly crews = new Map<ShipModel, ShipCrew | null>();
  private foamLoading = false;
  /** SINKEFFECT: the planks of ships gone down, and the four plank models they are drawn with. */
  private wreckage: { piece: Flotsam; mesh: THREE.Object3D }[] = [];
  private plankModels: THREE.Object3D[] | null = null;
  /** animals.dll's seagulls over this place, and the model each is drawn with. */
  private gulls: { flock: Seagulls; meshes: THREE.Object3D[] } | null = null;
  private gullModel: THREE.Object3D | null = null;
  /** animals.dll's butterflies, in the jungle. */
  private butterflies: { flight: ButterflyFlight; meshes: ButterflyMeshes } | null = null;
  private butterflyGround = 0;
  /** SeaDeckCamera: where on deck the eye stands, in the ship's own frame, and where it looks. Null for the ship camera. */
  private deckView: DeckView | null = null;
  /** DeckCamera_Forward and DeckCamera_Backward: the mouse buttons held. */
  private deckWalk = 0;
  /** SHIPPOINTER: the arrow over the ship being chosen in the command menu, and how far through its bob it is. */
  private shipPointer: THREE.Sprite | null = null;
  private pointerShift = 0;
  /** WdmWindRose. Kept once loaded. */
  private mapCompass: MapCompass | null = null;
  /** WdmIslands: the towns and shores the player has opened, and how their labels look. */
  private mapLocations: MapLocation[] = [];
  private mapLabelStyle = { pivot: [0.5, 1.5] as [number, number], heightView: 250, icon: { texture: "WorldMap\\Interfaces\\icons.tga", width: 32, height: 32, rows: 8, frames: 8, fps: 10 }, islandFont: "dialog2", townFont: "normal" };
  private townLabelAlpha = 0;
  private iconFrame = 0;
  private mapSea: MapSea | null = null;
  private touchSound = 0;
  /** The box locator in reach. */
  private nearbyBox: string | null = null;
  /** RandItems lying in this location. */
  private groundItems: GroundThing[] = [];
  private nearbyItem: GroundThing | null = null;
  /** The button locator in reach, and the item it wants. */
  private nearbyButton: { index: number } | null = null;
  /** Items fading away after being picked up. */
  private fadingItems: { object: THREE.Object3D; left: number }[] = [];
  private shirt: ShirtColour | null = null;
  /** Where a quest wants the player next. */
  travel: { location: string; group: string; locator: string } | null = null;
  /** Each nation's model, in Nations[] order, never drawn itself. */
  private mapShipModels: THREE.Object3D[] = [];
  private readonly mapDate = new MapDate();
  private readonly generator = new EncounterGenerator();
  private encounters: { e: MapEncounter; view: MapInstance; wake?: MapWake; smoke?: { sim: WarSmoke; sprites: THREE.Sprite[] } }[] = [];
  private smokeTexture: THREE.Texture | null = null;
  /** watermark.tga, and the player's wake on the map. */
  private wakeTexture: THREE.Texture | null = null;
  private mapWake: MapWake | null = null;
  private mapMerchant: MapEncounter | null = null;
  /** Where this stretch of sea sits on the world map. */
  seaOrigin = { x: 0, z: 0 };
  flagship: Warship | null = null;
  /** The location the player's ship lies at: SetCharacterShipLocation. New games begin in Oxbay's port. */
  private shipAt = "oxbay_port";

  /**
   * The ship lies at this location. The scripts read it from the main character (location.from_sea: SetPlayerShipLocation
   * on landing, what the Ship_location quest condition and GetCharacterShipLocation test), so it goes there too.
   */
  moorShip(location: string): void {
    this.shipAt = location.toLowerCase();
    this.session.player.set("location.from_sea", location);
  }

  /** The middle of the weather's Wind.Speed.Min and Max, at its Wind.Angle. */
  private wind: Wind = { angle: 2, speed: 6.5 };
  /** What the wind wavers round, and for how long it has: fWeatherAngle, fWeatherSpeed and fWeatherDelta. */
  windBase: Wind | null = null;
  private windClock = 0;
  private heavens: Heavens | null = null;
  /** The artefact's, and where it hangs from the ship's middle. */
  private plasma: { ball: Plasma; from: THREE.Vector3 } | null = null;
  private mirror: SeaMirror | null = null;
  private readonly wakes = new Wakes();
  /** Each file of Weather/Init, for finding a preset in. */
  private weatherSources: string[] = [];
  /** Each weather's sea, once it has been used. */
  private readonly seas = new Map<string, Sea>();
  /** Weathers[n].Lighting: which of a model's .col files to use. */
  private lightingName = "day1";
  /** bWeatherIsNight: which models, patch and lights a location loads. */
  private night = false;
  /** Weathers[n].InsideBack, the end of a window backdrop's name. */
  private insideBack = "d";
  private stormy = false;
  /** The weather as the lobby server keeps it for those who come after. */
  skies: Skies = { num: 0, storm: false, seed: 0, hour: 0, wind: null };
  private relationClock = 0;
  /** Who loginFantoms made for this location. */
  fantomDefs: PersonDef[] = [];
  /** loginFantoms is running the scripts, and loads whoever they make itself. */
  private loggingFantoms = false;
  private scope: Scope | null = null;
  forts: SeaFort[] = [];
  private fitClock = 0;
  /** LAi_grp_relations' table, as quests have set it. */
  /** Where a map load starts, taken before the sea is cleared away. */
  private mapStart: { x: number; z: number; yaw: number } | null = null;
  /** Seconds in this location: locTmpTime, which decides how much time the next load adds. */
  private stayed = 0;
  /** Environment.time as last written here, to tell a script's change from our own. */
  private pushedTime = "";
  private stormLock = 0;
  private stormClock = 0;
  private lightning: {
    bolt: THREE.Sprite;
    flash: THREE.Sprite;
    columns: number;
    rows: number;
    scaleX: number;
    scaleY: number;
    next: number;
    /** In a lobby, the last stretch of its clock a bolt was struck in. */
    slot: number;
    life: number;
    flickerMask: number;
    intensity: number;
    thunder: { delay: number; pos: Vec3 }[];
  } | null = null;
  private rain: Rain | null = null;
  private storms: { storm: MapStorm; opacity: number; fading: boolean; clouds: { cloud: WdmCloud; sprites: THREE.Sprite[] }[] }[] = [];
  /** clouds.tga cut into its four pictures. */
  private cloudFrames: THREE.Texture[] | null = null;
  private ambientClouds: { field: AmbientCloudField; sprites: THREE.Sprite[][][] } | null = null;
  private readonly stormGenerator = new StormGenerator();
  private alarmedAtSea = false;
  /** The hull between fights lives on the character sheet, where the shipyard and capture scripts read it. */
  private get hullHp(): number | null {
    return Number(this.session.player.get("Ship.HP")) || null;
  }

  private set hullHp(hp: number | null) {
    this.session.player.set("Ship.HP", hp ?? 0);
  }

  enemies: SeaEnemy[] = [];
  /** The player's Ship.BoxSize.x. */
  private flagWidth = 0;
  /** The island whose waters these are, for coming back to them. */
  seaIsland: string | null = null;
  /** bAbordageShipCanBe's ship. */
  private boardable: SeaEnemy | null = null;
  private fireEffects: FireEffects | null = null;
  /** CreateParticleSystem at sea: gunsmoke, hits and explosions. */
  private particles: SeaParticles | null = null;
  /** SHIP_DETONATE_SMALL: ships that keep blowing up as they go down, and the seconds until each one's next. */
  private exploding = new Map<Warship, number>();
  /** AISeaGoods. */
  private floating: { good: FloatingGood; mesh: THREE.Object3D | null }[] = [];
  private pickupClock = 0;
  /** The fader: a loading picture over the screen, and who waits for it. */
  private fade: { image: string; alpha: number } | null = null;
  private fadeRate = 0;
  private fadeDone: (() => void) | null = null;
  /** True once the first location is up: the game itself starts on the menu, with no fade. */
  private faderReady = false;
  private abordageClock = 0;
  /** LAi_boarding_process and its globals. */
  boarding: Boarding | null = null;
  /** The ship being taken, and where everything lay on the water. */
  private prize: { fort?: boolean; captain: Obj; x: number; z: number; yaw: number; island: string | null; from: { x: number; z: number; yaw: number; originX: number; originZ: number } } | null = null;
  /** The capture screens are up, one after another. */
  private ransacking = false;
  private shots: { ball: Ball; mesh: THREE.Mesh; trail?: ParticleSystem; shown?: boolean }[] = [];
  /** The smoke of bombs in the air. */
  private readonly trails = new Set<ParticleSystem>();
  private readonly ballGeometry = new THREE.SphereGeometry(0.3, 8, 6);
  private readonly ballMaterial = new THREE.MeshBasicMaterial({ color: 0x111111, fog: false });
  private shadows: ShadowSystem | null = null;
  private frameTime = 0;
  private lightTypes = new Map<string, LightType>();
  private lights: { light: Light; corona: THREE.Sprite | null }[] = [];
  /** The game's store and item trader scripts. Null if they failed to load: talking still works. */
  shops: Shops | null = null;
  private shopOpening = false;
  private cameraGap = CAMERA_RADIUS;
  /** How far back the player has the camera, by the wheel: 0 is first person. */
  private cameraZoom = CAMERA_RADIUS;
  private weapon = 1;
  bladeDrawn = false;
  private gunOut = false;
  private frameIndex = 0;
  private readonly time = { value: 0 };
  private readonly raycaster = new THREE.Raycaster();
  readonly lighting: Lighting;

  constructor(canvas: HTMLCanvasElement) {
    THREE.ColorManagement.enabled = false;
    this.groups.world = this.groupsWorld;
    // The world draws into a multisampled target, so the canvas itself needs no antialiasing.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    if (!this.renderer.extensions.has("WEBGL_compressed_texture_s3tc")) {
      throw new Error("This browser's WebGL has no S3TC texture support, which every game texture needs.");
    }
    this.renderer.debug.onShaderError = (gl, _program, vertex, fragment) => {
      const log = `${gl.getShaderInfoLog(vertex) ?? ""}\n${gl.getShaderInfoLog(fragment) ?? ""}`.trim();
      this.onError?.(new Error(`A shader failed to compile:\n${log}`));
    };

    // Filled from the weather script once it loads in start().
    this.lighting = {
      ambient: new THREE.Color(),
      sunColor: new THREE.Color(),
      sunDirection: new THREE.Vector3(0, 1, 0),
      lightPosition: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()),
      lightColor: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color()),
      lightFalloff: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(1, 0, 0, 0)),
      fogColor: new THREE.Color(),
      fogDensity: { value: 0 },
    };

    this.world.scale.z = -1;
    this.world.add(this.level, this.crowd, this.environment);
    this.scene.add(this.world);
    this.raycaster.firstHitOnly = true;


    this.postMaterial = new THREE.ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: compositeFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: { scene: { value: null } },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMaterial);
    quad.frustumCulled = false;
    this.postScene.add(quad);

    this.resize();
    addEventListener("resize", () => this.resize());
  }

  private resize(): void {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // D3D's value is horizontal: LOCATIONCAMERA_DEFAULT_PERSPECTIVE, (1.57 + 1.0) / 2.
    const horizontal = (1.57 + 1) / 2;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(horizontal / 2) / this.camera.aspect));
    this.camera.updateProjectionMatrix();

    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target?.dispose();
    this.shoreTarget?.dispose();
    this.shoreTarget = null;
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
      samples: 4,
      depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.UnsignedIntType),
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.postMaterial.uniforms.scene.value = this.target.texture;
  }

  async start(locationId: string, group: string, name: string): Promise<void> {
    this.weatherSources = (await Promise.all(WEATHER_FILES.map((f) => gameText(`PROGRAM/Weather/Init/${f}.c`)))).filter((s): s is string => !!s);
    const weatherSource = this.weatherSources[0];
    if (!weatherSource) throw new Error("PROGRAM/Weather/Init/Day.c not found.");
    this.weather = parseWeather(weatherSource, WEATHER_ID);
    const [sx, sy, sz] = sunDirection(this.weather);
    this.lighting.sunDirection.set(sx, sy, -sz); // display space mirrors z
    [this.table, this.peopleDefs, this.sea] = await Promise.all([
      loadLocationTable(),
      loadPeople(),
      Sea.load(weatherSource),
    ]);
    await this.sound.load();
    this.lightTypes = parseLights((await gameText("RESOURCE/INI/lights.ini")) ?? "");
    this.session = new DialogSession((path) => gameText(`PROGRAM/${path}`));
    await this.session.init();
    const common = await gameText("RESOURCE/INI/TEXTS/ENGLISH/common.ini");
    if (common) this.session.strings = parseStrings(common);
    this.session.onLog = (text, eternal) => this.showMessage(text, eternal);
    try {
      const shops = new Shops(this.session, gameText);
      await shops.init();
      shops.onMusic = (name) => this.sound.setMusic(name);
      shops.store = new BrowserStore();
      this.shops = shops;
      shops.ui.onCharacterEntry = (who, group, locator) => this.enterFantom(who, group, locator);
    } catch (e) {
      console.error("Shops did not load", e);
    }
    this.faces = parseFaces((await gameText("PROGRAM/Characters/characters_init.c")) ?? "");
    await this.bootScripts();
    this.startClock();
    this.character = await Character.load("Blaze", "man", this.lighting);
    if (!this.character) throw new Error("The player model Blaze was not found.");
    await this.wearEquipment();
    this.world.add(this.character.group);
    this.character.animator.onEvent = (event) => this.onPlayerClipEvent(event);
    this.character.animator.play("idle_2");
    await this.enter(locationId, group, name);
  }

  /** InitGame: the scripts' own characters, locations and quests, from the top. */
  private async bootScripts(armed = true): Promise<void> {
    const { session } = this;
    await bootStory(session, this.shops?.ui ?? null, (vm) => {
      installGroups(vm, this.groups, (sheet) => this.memberOf(sheet));
      also(vm, "AddQuestRecord", (_, [quest, record]) => this.noteRecord(toText(quest), toText(record)));
    });
    session.onReload = (location, group, locator) => (this.travel = { location, group, locator });
    session.stage = this.stage;
    session.onMain = () => {
      // Their own health, not that of whoever was the player before.
      this.playerHp = NaN;
      this.fighter.maxHp = Number(session.player.get("chr_ai.hp_max")) || this.fighter.maxHp;
      this.fighter.hp = Number(session.player.get("chr_ai.hp")) || this.fighter.maxHp;
    };
    session.onEnd = () => {
      const quest = this.afterTalk;
      this.afterTalk = "";
      if (quest) session.events?.run("CompleteQuestName", [quest]);
    };
    if (this.shops) this.shops.ui.onClose = this.chain(this.shops.ui.onClose, () => session.events?.post("evntQuestsCheck", 0));
    this.orders.clear();
    this.fightLocked = false;
    this.shops?.outfitPlayer(armed);
    session.player.set("FaceId", this.faces.get("blaze") ?? 0);
    this.sheets.clear();
    // Some ids are made twice, in different places (Oxbay_Street_merchant_1 in the port and in the town, Falaise de
    // Fleur Soldier 14 and 15): they are two characters, so the n-th made with an id is the n-th character with it.
    const byId = new Map<string, Obj[]>();
    for (const c of session.characters) {
      const id = c?.get("id")?.toLowerCase();
      if (id) byId.set(id, [...(byId.get(id) ?? []), c]);
    }
    const taken = new Map<string, number>();
    for (const def of this.peopleDefs) {
      // The scripts' character is the one quests change. A sheet is only for those they leave out.
      const id = def.id.toLowerCase();
      const nth = taken.get(id) ?? 0;
      taken.set(id, nth + 1);
      const known = byId.get(id)?.[nth];
      if (known) {
        this.sheets.set(def, known);
        continue;
      }
      const sheet = new Obj();
      for (const [key, value] of def.attrs) sheet.set(key, value);
      sheet.set("id", def.id);
      sheet.set("location.stime", def.loginFrom);
      sheet.set("location.etime", def.loginTo);
      sheet.set("FaceId", this.faces.get(def.model.toLowerCase()) ?? 0);
      session.addCharacter(sheet);
      this.sheets.set(def, sheet);
    }
  }

  /** Sound events inside animation clips, for anyone. Character::ProcessEvent in the engine. */
  clipSound(event: string, pos: Vec3, node: number, female: boolean, blade: boolean, yaw = 0): void {
    const { sound } = this;
    switch (event) {
      case "LStep":
      case "RStep": {
        const step = this.mesh?.stepSound(node) ?? "step_ground";
        sound.play(step, pos);
        if (step === "step_water") this.ringStep(pos, yaw, "walk");
        break;
      }
      case "Sound_slash":
        sound.play("sword_wind", pos);
        sound.play(female ? "woman_attack" : "man_attack", pos);
        break;
      case "Move blade":
        sound.play(blade ? "sword_sh" : "sword_out", pos);
        break;
      case "sound_pistol":
        sound.play("pistol_out", pos);
        break;
      case "Fire":
        sound.play("pistol_shot", pos);
        break;
      case "Death sound":
        sound.play(female ? "dead_wom" : "dead", pos);
        break;
      case "Drop sound":
        sound.play("body", pos);
        break;
      case "swim":
        sound.play("swiming", pos);
        this.ringStep(pos, yaw, "swim");
        break;
    }
  }

  /** Location.dll's step in water: a ring for WaterRings. */
  private ringStep(pos: Vec3, yaw: number, kind: RingKind): void {
    if (this.location?.hasSea) this.waterRings?.add(pos.x, pos.z, yaw, kind);
  }

  private async loadWaterRings(): Promise<void> {
    if (this.waterRings) return;
    const texture = await getTexture("ring.tga");
    if (!texture || this.waterRings) return;
    this.waterRings = new WaterRings(texture, this.lighting.ambient, this.afterSeaDepth, this.afterSeaViewport);
    if (!this.afterSeaWorld.parent) {
      this.afterSeaWorld.scale.z = -1;
      this.afterSea.add(this.afterSeaWorld);
    }
    this.afterSeaWorld.add(this.waterRings.mesh);
  }

  private onPlayerClipEvent(event: string): void {
    this.clipSound(event, this.player.pos, this.player.node, false, this.bladeDrawn, this.player.bodyYaw);
    switch (event) {
      case "Blade to hand":
        this.bladeDrawn = true;
        break;
      case "Blade to belt":
        this.bladeDrawn = false;
        break;
      case "To hand":
        this.gunOut = true;
        break;
      case "To belt":
        this.gunOut = false;
        break;
      case "Fire":
        this.fireShot();
        break;
      default:
        if (event.startsWith("Attack_")) this.playerStrike();
    }
  }

  /** Character::CheckAttackHit for the player's swing. */
  private playerStrike(): void {
    const { pos, bodyYaw } = this.player;
    for (const person of this.people) {
      if (person.dead || person.side === CREW || Math.abs(person.pos.y - pos.y) > 1.8) continue;
      if (!inAttackArc(pos.x, pos.z, bodyYaw, person.pos.x, person.pos.z)) continue;
      this.bladeImpact(person.fighter.blocking, person.pos, person.def.animation !== "man");
      const hit = bladeHit(this.fighter, person.fighter, person.fighter.blocking);
      this.pay(person, hit);
      this.hurt(person, hit.killed, null, hit.damage);
    }
    for (const mate of this.friendlyFire ? this.coop!.avatars.values() : []) {
      if (mate.down || Math.abs(mate.pos.y - pos.y) > 1.8 || !inAttackArc(pos.x, pos.z, bodyYaw, mate.pos.x, mate.pos.z)) continue;
      this.bladeImpact(mate.fighter.blocking, mate.pos, false);
      this.coop!.duel(mate, bladeHit(this.fighter, mate.fighter, mate.fighter.blocking).damage);
    }
  }

  private get friendlyFire(): boolean {
    return !!this.coop?.link.rules.friendlyFire;
  }

  /** What the game is played by: alone, nothing differs from the original. */
  get rules(): Rules {
    return this.coop?.link.rules ?? this.aloneRules;
  }
  aloneRules: Rules = ALONE;

  /** The end of LAi_ApplyCharacterBladeDamage: experience for the blow, and the log's word on a critical. */
  private pay(person: Person, hit: HitResult): void {
    if (hit.critical) this.showMessage(this.convertString("Critical Hit"));
    if (!person.sheet || person.side === CREW) return; // a boarding pays by the crew it took, in leaveDeck
    const exp = hitExperience(this.fighter, person.fighter, hit, this.hasBlade(person));
    if (exp <= 0) return;
    this.shops?.addExperience(exp);
    this.levelUp();
  }

  /**
   * The patch's rule: the pistol hits what is under the crosshair, which is the middle of the camera's view, not
   * the line from the character's head. Walls stop the shot.
   */
  private fireShot(): void {
    if (this.gunReady < 1) return;
    this.gunReady = 0;
    const eye = this.camera.position;
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const from = { x: eye.x, y: eye.y, z: -eye.z }; // back into game coordinates
    const along = { x: look.x, y: look.y, z: -look.z };
    const people = [...this.people.filter((p) => !p.dead && p.side !== CREW), ...(this.friendlyFire ? [...this.coop!.avatars.values()].filter((a) => !a.down) : [])];
    const reach = GUN_RANGE + this.cameraGap;
    const { index, distance } = bodyOnLine(from, along, people.map((p) => p.pos), reach);
    if (index < 0) return;
    this.raycaster.set(new THREE.Vector3(from.x, from.y, from.z), new THREE.Vector3(along.x, along.y, along.z));
    this.raycaster.far = distance;
    if (this.colliders.some((c) => this.raycaster.intersectObject(c, false).length > 0)) return;
    const person = people[index];
    const { pos } = this.player;
    const range = Math.hypot(person.pos.x - pos.x, person.pos.y - pos.y, person.pos.z - pos.z);
    const hit = gunHit(this.fighter, person.fighter, Math.max(0, 1 - range / GUN_RANGE));
    if (hit.damage <= 0) return void (person.remote === undefined && !this.coop?.guest && this.groups.attack(this.me, person)); // a miss is an attack all the same
    this.bladeImpact(false, person.pos, person.def.animation !== "man");
    if (person.remote !== undefined) return this.coop!.duel(person as Avatar, hit.damage);
    this.pay(person, hit);
    this.hurt(person, hit.killed, null, hit.damage);
  }

  private bladeImpact(blocked: boolean, pos: Vec3, female: boolean): void {
    if (blocked) {
      this.sound.play("blade", pos);
      return;
    }
    this.sound.play("sword_inbody", pos);
    this.sound.play(female ? "woman_hit" : "man_hit", pos);
  }

  hurt(person: Person, killed: boolean, by: Person | null = null, damage = 0): void {
    // LAi_ApplyCharacterBladeDamage and LAi_ApplyCharacterFireDamage do nothing to these, however hard the blow: syncHp gives back what it took.
    const immortal = !!toNumber(person.sheet?.get("chr_ai.immortal") ?? 0);
    if (immortal) killed = false;
    // Only the player's reputation is anyone's business, and nobody loses any over one who cannot be hurt.
    if (!by && !immortal) {
      const loss = reputationLoss(this.hasBlade(person), killed);
      if (loss) this.session.changeReputation(loss);
    }
    if (this.coop?.guest) return this.coop.strike(person, damage, killed);
    this.groups.attack(by ?? this.me, person);
    this.groups.watch(person); // LAi_group_UpdateTargets
    const animator = person.character.animator;
    person.acting = true;
    if (killed) {
      this.killPerson(person);
      return;
    }
    if (person.fighter.blocking) {
      animator.play("block_hit", { loop: false, restart: true });
      person.blockTime -= fightLevel(person.fighter) * BLOCK_WEAR; // NPCharacter::HitChild
    }
    // A swing already under way lands anyway, or quick hits would stun anyone for ever.
    else if (!/^attack/i.test(animator.actionName)) {
      animator.play(`hit_${1 + Math.floor(Math.random() * 3)}`, { loop: false, restart: true });
    }
  }

  private killPerson(person: Person): void {
    const animator = person.character.animator;
    person.dead = true;
    person.acting = true;
    person.habit?.interrupt();
    // characters.c: SetDefaultFightDead with a weapon out, else what the pose has: SetAfraidDead, SetDefaultSitDead and so on.
    const pose = POSES.get(person.idle);
    const falls = person.bladeOut ? ["death_0", "death_1", "death_2", "death_3"]
      : pose === BEG ? ["Ground_Death"]
      : pose === SIT ? ["Sit_Death"]
      : person.afraid && person.hostile ? ["death_afraid_1", "death_afraid_2"]
      : ["death_citizen_1", "death_citizen_2"];
    const clips = falls.filter((c) => animator.has(c));
    animator.play(clips[Math.floor(Math.random() * clips.length)] ?? "death_0", { loop: false, restart: true });
    this.personDied(person);
  }

  private npcStrike(person: Person): void {
    if (this.coop?.guest) return;
    const target = person.foe;
    if (target) {
      if (target.dead || Math.abs(person.pos.y - target.pos.y) > 1.8) return;
      if (!inAttackArc(person.pos.x, person.pos.z, person.yaw, target.pos.x, target.pos.z)) return;
      if (target.remote !== undefined) {
        this.groups.attack(person, target);
        return this.coop?.struck(target as Avatar, person, false);
      }
      this.bladeImpact(target.fighter.blocking, target.pos, false);
      if (!target.fighter.blocking && this.typeOf(person) === "monkey") this.monkeyStrike(target.sheet);
      this.hurt(target, bladeHit(person.fighter, target.fighter, target.fighter.blocking).killed, person);
      return;
    }
    const { pos } = this.player;
    if (this.respawn > 0 || Math.abs(person.pos.y - pos.y) > 1.8) return;
    if (!inAttackArc(person.pos.x, person.pos.z, person.yaw, pos.x, pos.z)) return;
    this.groups.attack(person, this.me);
    this.struckBy(person);
  }

  /** Someone's blade reaches the player. */
  struckBy(person: Person): void {
    const blocked = this.fighter.blocking;
    this.bladeImpact(blocked, this.player.pos, false);
    if (!blocked && this.typeOf(person) === "monkey") this.monkeyStrike(this.session.player);
    this.playerHit(blocked, bladeHit(person.fighter, this.fighter, blocked).killed);
  }

  /** The player has been struck. */
  playerHit(blocked: boolean, killed: boolean): void {
    if (this.shops?.ui.open) this.shops.ui.close(); // being struck ends a trade
    if (killed) {
      if (this.coop?.fall()) this.down = true;
      this.status.dialog = null; // only a death ends a conversation (LAi_Character_Dead_Process); a blow does not
      this.respawn = DEATH_SECONDS;
      if (!this.down) this.showMessage("You have been killed.");
      this.character?.animator.play("death_1", { loop: false, restart: true });
      this.oneShot = true;
      return;
    }
    if (!this.oneShot) this.playOnce(blocked ? "block_hit" : `hit_${1 + Math.floor(Math.random() * 3)}`);
  }

  /**
   * Environment.date and time, which the scripts own: quests set the clock, waiting moves it, and dialogs, stores,
   * chests and doors read it. The map moves it too, by way of mapDate.
   */
  private pushDate(): void {
    const { day, month, year, hour, minute } = this.mapDate;
    this.session.setDate(day, month, year, hour + minute / 60);
    this.pushedTime = this.scriptEnvironment?.get("time") ?? "";
  }

  private get scriptEnvironment(): Obj | null {
    const e = this.session.vm.globals.get("environment");
    return e instanceof Obj ? e : null;
  }

  /** What the scripts have done to the clock since the last look. */
  private pullDate(): void {
    const e = this.scriptEnvironment;
    const text = e?.get("time");
    if (!e || !text || text === this.pushedTime) return;
    const time = Number(text);
    this.pushedTime = text;
    this.mapDate.year = toNumber(e.get("date.year"));
    this.mapDate.month = toNumber(e.get("date.month"));
    this.mapDate.day = toNumber(e.get("date.day"));
    this.mapDate.hour = Math.floor(time);
    this.mapDate.minute = (time - Math.floor(time)) * 60;
  }

  /** seadogs.c after InitGame: the date starts as the world map has it. */
  private startClock(): void {
    const date = (this.session.vm.globals.get("worldmap") as Obj | undefined)?.path("date", false);
    if (!date) return;
    this.mapDate.year = toNumber(date.get("year"));
    this.mapDate.month = toNumber(date.get("month"));
    this.mapDate.day = toNumber(date.get("day"));
    this.mapDate.hour = toNumber(date.get("hour"));
    this.mapDate.minute = toNumber(date.get("min"));
    this.pushDate();
  }

  /** LoadLocation's time update: a short visit costs five minutes, and a long one more. */
  private passLocationTime(): void {
    const minutes = this.stayed > LONG_STAY_SECONDS ? 240 : this.stayed > STAY_SECONDS ? 30 : 5;
    this.stayed = 0;
    this.session.vm.entry("AddTimeToCurrent", [Math.floor(minutes / 60), minutes % 60]);
    this.pullDate();
  }

  /**
   * CreateWeatherEnvironment, which picks by the hour, SetNextWeather and whether there is a storm, then what it picked:
   * the sky, sun, sea and wind, and which of the models' lighting to load. Rain and lightning only come where there is sky: LoadLocation creates the
   * weather for environment.weather alone, so not indoors. sky is the place being entered; null is under a roof or on the map.
   * place: what the lobby knows it by, where everyone gets the weather of whoever came first.
   */
  private async chooseWeather(storm: boolean, sky: { sea: boolean } | null, place = ""): Promise<void> {
    const { session } = this;
    const { vm } = session;
    if (session.events) {
      (vm.globals.get("weatherparams") as Obj | undefined)?.set("Storm", storm ? 1 : 0);
      session.events.run("CreateWeatherEnvironment");
      const drawn = vm.globals.get("weather") as Obj | undefined;
      const wind = drawn?.has("Wind.Speed") ? { angle: toNumber(drawn.get("Wind.Angle")), speed: toNumber(drawn.get("Wind.Speed")) } : null;
      this.skies = { num: toNumber(vm.globals.get("icurweathernum") ?? 0), storm, seed: Math.floor(Math.random() * 2 ** 31), hour: Math.floor(this.minutes / 60) % 24, wind };
      if (this.coop && place) {
        const skies = (this.skies = await this.coop.link.skiesFor(place, this.skies));
        // Once more, with that weather as SetNextWeather leaves it, and what the script draws drawn alike in every game.
        storm = skies.storm;
        (vm.globals.get("weatherparams") as Obj | undefined)?.set("Storm", storm ? 1 : 0);
        vm.globals.set("inextweathernum", skies.num);
        seeded(skies.seed, () => session.events!.run("CreateWeatherEnvironment"));
        if (skies.wind) (vm.globals.get("weather") as Obj | undefined)?.set("Wind.Angle", skies.wind.angle).set("Wind.Speed", skies.wind.speed);
      }
    }
    const presets = vm.globals.get("weathers") as Obj[] | undefined;
    const preset = presets?.[toNumber(vm.globals.get("icurweathernum") ?? 0)];
    const id = preset?.get("id") || WEATHER_ID;
    const source = this.weatherSources.find((s) => s.includes(`"${id}"`));
    if (!source) return;
    let sea = this.seas.get(id);
    if (!sea) {
      sea = await Sea.load(source, id, storm ? OPEN_SEA_HEIGHT : undefined);
      this.seas.set(id, sea);
    }
    this.weather = parseWeather(source, id);
    this.sea = sea;
    this.stormy = storm;
    this.lightingName = toText(vm.globals.get("slightingpath") ?? "") || "day1";
    setLightmapPath(toText(vm.globals.get("slmlightingpath") ?? "") || "day");
    this.night = toNumber(vm.globals.get("bweatherisnight") ?? 0) !== 0;
    this.insideBack = preset?.get("InsideBack") ?? "d";
    const [x, y, z] = sunDirection(this.weather);
    this.lighting.sunDirection.set(x, y, -z);
    // CreateWeatherEnvironment has drawn a speed between Wind.Speed's Min and Max.
    const drawn = vm.globals.get("weather") as Obj | undefined;
    this.windBase = drawn?.has("Wind.Speed")
      ? { angle: toNumber(drawn.get("Wind.Angle")), speed: toNumber(drawn.get("Wind.Speed")) }
      : { angle: this.weather.windAngle, speed: (this.weather.windMin + this.weather.windMax) / 2 };
    this.windClock = 0;
    this.wind = { ...this.windBase };
    this.setRain(sky);
    await this.setLightning(sky ? preset : undefined);
  }

  /**
   * LAi_Character_CanDialog: may the player start a conversation with them? Not with chr_ai.disableDlg set, and an actor
   * (LAi_type_actor_CanDialog) only while coming to talk (LAi_ActorDialog: dialoggo) or waiting to be spoken to
   * (LAi_ActorWaitDialog: dialogwait). Massoni walking to citizen018 outside Oxbay cannot be stopped for a word.
   */
  canTalkTo(person: Person): boolean {
    const sheet = person.sheet;
    if (!sheet) return true;
    if (Number(sheet.get("chr_ai.disableDlg") || 0) !== 0) return false;
    const type = String(sheet.get("chr_ai.type") ?? "").toLowerCase();
    if (type === "warrior") return toNumber(sheet.get("chr_ai.type.dialog")) !== 0; // LAi_type_warrior_CanDialog
    if (type !== "actor") return true;
    const order = this.orders.get(sheet);
    if (order?.kind === "dialog") return !order.to || order.to === this.session.player;
    // dialogwait: only with the one named (LAi_type_actor_CanDialog compares dlgchr with whoever asks)
    return order?.kind === "stand" && order.by === "LAi_ActorWaitDialog" && (!order.with || order.with === this.session.player);
  }

  /** LAi_CanNearEnemy, in the CanDialog of citizens, guards and patrols: no word from one with an enemy within 5 m. */
  private shunsTalk(person: Person): boolean {
    return ["citizen", "guardian", "patrol"].includes(this.typeOf(person)) && !!this.groups.nearEnemy(person, 5);
  }

  /** The original stops the world with SetTimeScale(0). Here only the person spoken to stops. */
  private async talk(person: Person, asked = false): Promise<void> {
    if (!person.sheet) return;
    // The dialog file may take a moment to fetch: until the first line is up, the conversation is still to begin, and the
    // quest that waits for it to end (afterTalk) must not take the empty screen for an end.
    this.talkStarting++;
    person.habit?.startTalk();
    let line: Awaited<ReturnType<typeof this.session.start>>;
    try {
      line = await this.session.start(person.sheet);
    } finally {
      this.talkStarting--;
    }
    if (this.respawn > 0 || person.dead || person.hostile) return;
    if (!line) {
      person.habit?.endTalk();
      this.showMessage(`${person.def.name} has nothing to say.`);
      return;
    }
    const greeting = person.sheet.get("greeting");
    if (greeting) this.greet(greeting);
    this.speaker = person;
    this.talkNow = { asked, greeting };
    this.status.dialog = { ...line, speaker: this.nameOf(person), head: `h_${person.def.model}` }; // rCharacter.headModel
  }

  /** Whether the player asked for the talk that is on, or it came to them, and what it was opened with. */
  talkNow = { asked: false, greeting: "" };

  greet(greeting: string): void {
    this.status.speaking = true;
    this.sound.say(greeting, () => (this.status.speaking = false));
  }

  /** With others in the place, whoever has something to say goes to the nearest of them: all of them are in on the talk. */
  private nearestPlayer(from: Vec3): Vec3 {
    let best = this.player.pos;
    const far = (p: Vec3) => Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z);
    for (const mate of this.coop?.avatars.values() ?? []) if (!mate.down && far(mate.pos) < far(best)) best = mate.pos;
    return best;
  }

  /** Whether what someone comes to say belongs to the main quest. */
  storyTalk(person: Person | null, quest = ""): boolean {
    if (this.inScene || /^story/i.test(quest)) return true;
    const sheet = person ? person.sheet : this.session.player;
    if (!sheet) return false;
    return this.awaited(sheet) || !!this.session.tellsStory(sheet.get("Dialog.Filename"));
  }

  /** Whether the main quest has something with them now. */
  awaited(who: Obj): boolean {
    const now = performance.now();
    if (now > this.next.until) this.next = { who: peopleAwaited(this.storyState()), until: now + 1000 };
    const line = this.session.player.get("quest.main_line");
    return this.next.who.has(who.get("id").toLowerCase()) || (line.length > 3 && this.session.tellsStory(who.get("Dialog.Filename"), line));
  }

  /** Whom the story waits for, looked up once a second at most. */
  private next = { who: new Set<string>(), until: 0 };

  /** The talk a friend's game was running, from the node it had got to: they are gone, and the quest at its end still waits. */
  async resumeTalk(person: Person | null, node: string, quest: string): Promise<void> {
    const sheet = person ? person.sheet : this.session.player;
    this.afterTalk = quest;
    if (!sheet) return;
    const usual = sheet.get("Dialog.CurrentNode");
    if (node) sheet.set("Dialog.CurrentNode", node);
    await (person ? this.talk(person) : this.talkToSelf());
    if (node && sheet.get("Dialog.CurrentNode") === node) sheet.set("Dialog.CurrentNode", usual);
  }

  /** What the talk that is on needs to go on in another game. */
  get talkState(): { person: Person | null; node: string; quest: string } {
    return { person: this.speaker, node: this.session.dialog.get("CurrentNode"), quest: this.afterTalk };
  }

  /** SelfDialog in dialog.c: the player thinks aloud (Rheims's journal, Artois missing), with their own face and dialog file. */
  private async talkToSelf(): Promise<void> {
    const me = this.session.player;
    this.talkStarting++; // as in talk: the quest that waits for the end must not take the empty screen for it
    try {
      const line = await this.session.start(me);
      if (!line || this.respawn > 0) return;
      const speaker = `${me.get("name")} ${me.get("lastname")}`.trim();
      this.talkNow = { asked: false, greeting: "" };
      this.status.dialog = { ...line, speaker, head: me.get("headModel") || `h_${me.get("model")}` };
    } finally {
      this.talkStarting--;
    }
  }

  /** The sheet's name, as the dead come back under a new one. */
  private nameOf(person: Person): string {
    const sheet = person.sheet;
    const name = sheet ? `${sheet.get("name")} ${sheet.get("lastname")}`.trim() : "";
    return name || person.def.name;
  }

  /** Up from the chair for someone who was seated: no sitting order, and a walker on the floor beside the table. */
  private getUp(who: Obj, by: string): void {
    // The chair is no longer where they are: a walker on the nearest floor to it, and no sitting order.
    this.orders.set(who, { kind: "stand", by });
    const person = this.people.find((p) => p.sheet === who);
    sbsTrace(`${by}: ${who.get("id")} gets up (${person ? (person.walker ? "on their feet already" : "from a chair") : "not here"})`);
    if (!person || person.walker || !this.mesh) return;
    // The original puts them a short way from the table, on the floor: the nearest of the place's goto points that
    // stands on the walk mesh (its own nearest triangle can be a table top).
    const mesh = this.mesh;
    // On the same floor: a tavern has two, and the nearest goto point on the plan can be one storey down.
    const floor = this.gotoPoints()
      .filter((g) => mesh.findNode(g).node >= 0 && Math.abs(g.y - person.pos.y) < 2.5)
      .sort((a, b) => Math.hypot(a.x - person.pos.x, a.z - person.pos.z) - Math.hypot(b.x - person.pos.x, b.z - person.pos.z))[0];
    // But first of all where the script just sent them: PlaceCharacter puts the officer at the goto locator nearest the
    // player (ChangeCharacterAddressGroup), which is the short way from the table they are seen to be moved.
    const address = this.addressOf(person.def);
    const spot = address.location.toLowerCase() === this.location?.id.toLowerCase() ? this.findLocator(address.group, address.locator) : undefined;
    const placed = spot ? { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] } : undefined;
    const start = placed && mesh.findNode(placed).node >= 0 ? placed : floor ?? mesh.nearestPoint(person.pos);
    sbsTrace(`${by}: stands at ${start.x.toFixed(1)},${start.z.toFixed(1)} (${placed ? "the locator the script gave" : "the nearest floor"}); the player is at ${this.player.pos.x.toFixed(1)},${this.player.pos.z.toFixed(1)}`);
    person.yaw = Math.atan2(person.pos.x - start.x, person.pos.z - start.z) + Math.PI;
    person.walker = new Walker(this.mesh, start, person.yaw, this.gotoPoints(), () => this.aiRandom(), CITIZEN_PACE);
    person.pos = person.walker.pos;
    person.idle = person.def.type === "Sit" ? "idle_1" : person.idle;
    this.rest(person);

  }

  /** The officers beside the player's portrait (SetOfficersIndex: Fellows.Passengers.Officers.id1 to id3): face and health. */
  private officersHud(): { portrait: string; health: number; poison: boolean }[] {
    const { player, characters } = this.session;
    const out: { portrait: string; health: number; poison: boolean }[] = [];
    for (let i = 1; i <= 3; i++) {
      const index = toNumber(player.get(`Fellows.Passengers.Officers.id${i}`) ?? -1);
      const officer = index > 0 ? characters[index] : undefined;
      if (!officer || officer === player) continue;
      // LandInterface.c: only those who are in the place (IsEntity). Indoors they mostly wait outside.
      if (!this.people.some((p) => p.sheet === officer)) continue;
      const max = Number(officer.get("chr_ai.hp_max")) || 1;
      out.push({ portrait: `interfaces\\portraits\\64\\face_${toNumber(officer.get("FaceId"))}.tga`, health: Math.max(0, Math.min(1, Number(officer.get("chr_ai.hp")) / max)), poison: officer.has("chr_ai.poison") });
    }
    return out;
  }

  /** What the interface draws over the 3D view this frame. */
  overlayView(selected: number): OverlayView {
    const { status } = this;
    const line = status.dialog;
    return {
      dialog: line && {
        speaker: line.speaker,
        text: line.text,
        links: line.links.length ? line.links.map((l) => l.text) : ["Leave"],
        selected,
      },
      hud: {
        portrait: `interfaces\\portraits\\64\\face_${this.faces.get("blaze") ?? 0}.tga`,
        officers: this.officersHud(),
        icons: [...(this.session.player.path("MessageIcons", false)?.children.values() ?? [])].map((m) => toNumber(m.get("pic"))),
        health: Math.max(0, status.hp / status.maxHp),
        gun: this.session.player.get("equip.gun") ? this.gunReady : -1,
        alarm: this.groups.alarmActive,
        poison: this.session.player.has("chr_ai.poison"),
        action: this.helm || this.mapShip ? -1 : this.nearbyDoor || this.boarding?.canLeave ? ACTION_RELOAD : this.nearbyPerson ? ACTION_TALK : this.shutDoor ? ACTION_CLOSED : -1,
        seaAction: this.seaAction(),
        ...this.seaHud(),
        prompt: this.coop?.notice || (status.prompt ?? ""),
        guide: this.guideLine,
        message: status.message ?? "",
        log: this.log.view(),
        labels: this.mapLabels(),
        commands: this.commands.open ? { icons: this.commands.icons, index: this.commands.index } : undefined,
        perks: this.activePerks(),
      },
      fade: this.fade,
      scope: this.scope?.texture ?? null,
    };
  }

  /** The battle interface: the navigator at the top right, and the ship's own icon at the lower left. */
  private seaHud(): Pick<HudView, "navigator" | "shipIcon" | "fleet"> {
    const { flagship, helm, shops } = this;
    if (!flagship || !helm || !shops || this.loading) return {};
    const charge = { balls: 2, grapes: 3, knippels: 0, bombs: 1 }[flagship.charge.name.toLowerCase()] ?? 2; // GetCurrentCharge
    const icon = shops.shipIcon(this.session.player);
    return {
      navigator: {
        yaw: helm.yaw,
        windAngle: this.wind.angle,
        windSpeed: this.wind.speed,
        speed: helm.speed,
        speedRate: helm.stats.speedRate,
        cannonRange: maxRange(flagship.gun, flagship.charge),
        port: flagship.chargeRatio(-1),
        starboard: flagship.chargeRatio(1),
        bow: flagship.chargeRatio("bow"),
        stern: flagship.chargeRatio("stern"),
        charge,
        ships: this.enemies.map(({ war }) => ({ x: war.helm.x - helm.x, z: war.helm.z - helm.z, yaw: war.helm.yaw, dead: war.sinking })),
      },
      shipIcon: icon ? { ...icon, crew: flagship.crew / (flagship.fit.maxCrew || flagship.fit.crew || 1), hull: flagship.hp / flagship.type.hp, sail: flagship.fit.maxSp ? flagship.sp / flagship.fit.maxSp : 1 } : undefined,
      // BattleInterface's ship list: each companion's ship beside the flagship's, with her own hull and sails
      fleet: this.enemies.flatMap((e) => {
        const own = e.friend && !e.war.sinking ? shops.shipIcon(e.captain) : null;
        return own ? [{ ...own, crew: e.war.crew / (e.war.fit.maxCrew || e.war.fit.crew || 1), hull: Math.max(0, e.war.hp / e.war.type.hp), sail: e.war.fit.maxSp ? e.war.sp / e.war.fit.maxSp : 1 }] : [];
      }),
    };
  }

  /** FADER_OUT: the picture comes up over the screen, and the reload starts when it is full. */
  private fadeOut(image: string, seconds: number): Promise<void> {
    if (!this.faderReady) return Promise.resolve();
    this.fade = { image, alpha: this.fade?.alpha ?? 0 };
    this.fadeRate = 1 / seconds;
    return new Promise((resolve) => (this.fadeDone = resolve));
  }

  /** FADER_IN: the picture goes as the new place shows through. */
  private fadeIn(seconds: number): void {
    this.fadeDone = null;
    if (this.fade) this.fadeRate = -1 / seconds;
  }

  private updateFade(dt: number): void {
    const { fade } = this;
    if (!fade) return;
    fade.alpha += this.fadeRate * dt;
    if (fade.alpha >= 1) {
      fade.alpha = 1;
      this.fadeDone?.();
      this.fadeDone = null;
    } else if (fade.alpha <= 0) this.fade = null;
  }

  /** BI_Frame: the one icon at sea, Board first, then Moor, then Map. */
  private seaAction(): number {
    if (!this.helm || this.loading) return -1;
    if (this.boardable || this.fortToStorm()) return SEA_ACTION_BOARD;
    if (this.enemyClose || this.stormLock > 0) return -1;
    return this.mooring ? SEA_ACTION_MOOR : SEA_ACTION_MAP;
  }

  /** LocationLoader: each light group's locators become lights, and some carry a corona. */
  private async placeLights(): Promise<void> {
    this.lights = [];
    const table = this.night ? NIGHT_LIGHTS : DAY_LIGHTS;
    for (const label of this.locators) {
      const type = this.lightTypes.get(table[label.groupName.toLowerCase()] ?? "");
      if (!type) continue;
      const light = makeLight(type, label.matrix[12], label.matrix[13], label.matrix[14]);
      const map = type.corona ? await getTexture(type.corona) : null;
      let corona: THREE.Sprite | null = null;
      if (map) {
        corona = new THREE.Sprite(
          new THREE.SpriteMaterial({ map, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }),
        );
        overSea(corona, corona.material, this.worldDepth);
        corona.position.set(light.x, light.y, light.z);
        corona.visible = false;
        this.level.add(corona);
      }
      this.lights.push({ light, corona });
    }
  }

  /** Whr_OnWindChange, every frame. The rain keeps the wind it began with. */
  private updateWind(dt: number): void {
    if (!this.windBase) return;
    this.windClock = this.coop?.link.clock != null ? this.time.value : this.windClock + dt;
    this.wind = waveringWind(this.windBase, this.windClock);
    const weather = this.session.vm.globals.get("weather") as Obj | undefined;
    weather?.set("Wind.Angle", this.wind.angle).set("Wind.Speed", this.wind.speed);
  }

  /** What stands between the eye and the sun, as SunGlow's two rays find it: "sun_trace", and "sails_trace" on its own. */
  private sunHidden(): { solid: boolean; sails: boolean } {
    const eye = this.camera.position;
    const [x, y, z] = sunDirection(this.weather);
    const ray = this.raycaster;
    ray.near = 0;
    ray.far = SUN_TRACE;
    ray.set(new THREE.Vector3(eye.x, eye.y, -eye.z), new THREE.Vector3(x, y, z));
    const hidden = { solid: this.colliders.some((c) => ray.intersectObject(c, false).length > 0), sails: false };
    if (!this.helm) return hidden;
    ray.set(eye.clone(), new THREE.Vector3(x, y, -z));
    const at = new THREE.Vector3();
    for (const model of [this.shipModel, ...this.enemies.map((e) => (e.fort ? null : e.model))]) {
      if (!model || (hidden.solid && hidden.sails)) continue;
      if (ray.ray.distanceSqToPoint(at.setFromMatrixPosition(model.group.matrixWorld)) > SHIP_REACH ** 2) continue;
      hidden.solid ||= model.solids.some((m) => ray.intersectObject(m, false).length > 0);
      hidden.sails ||= model.canvas.some((m) => ray.intersectObject(m, false).length > 0);
    }
    return hidden;
  }

  private updateHeavens(dt: number, look: THREE.Vector3): void {
    const { heavens, camera } = this;
    if (!heavens) return;
    const eye = new THREE.Vector3(camera.position.x, camera.position.y, -camera.position.z);
    let inView = false;
    if (heavens.hasSun) {
      const [x, y, z] = sunDirection(this.weather);
      camera.updateMatrixWorld();
      const at = new THREE.Vector3(x, y, -z).transformDirection(camera.matrixWorldInverse);
      const up = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
      inView = at.z < 0 && Math.abs(at.y) <= -at.z * up && Math.abs(at.x) <= -at.z * up * camera.aspect;
    }
    // Out of view, whether anything hides it can wait.
    const hidden = inView ? this.sunHidden() : { solid: false, sails: false };
    heavens.update(dt, eye, new THREE.Vector3(look.x, look.y, -look.z), inView, hidden);
  }

  /** What stays with the viewer wherever they go: the listener and the sky. */
  private followWorld(dt: number): void {
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const eye = this.camera.position;
    this.sound.update(dt, { x: eye.x, y: eye.y, z: -eye.z }, { x: look.x, y: look.y, z: -look.z });
    this.updateHeavens(dt, look);
  }

  private setViewDistance(far: number): void {
    this.camera.far = far;
    this.camera.updateProjectionMatrix();
  }

  /** LocLoadShips places the offshore ship and the dockside boat independently. */
  private async mooredShip(): Promise<void> {
    if (this.location?.id.toLowerCase() !== this.shipAt) return;
    const berth = this.locators.find((l) => l.groupName.toLowerCase() === "ships");
    const boat = this.findLocator("reload", "boat");
    if (!berth && !boat) return;
    const info = this.shops?.ship();
    if (!info) return;
    const place = async (spot: typeof berth, model: string) => {
      if (!spot) return null;
      const vessel = await ShipModel.load(model, "parus_england.tga", this.lighting);
      if (!vessel) return null;
      const m = spot.matrix;
      vessel.group.position.set(m[12], m[13], m[14]);
      vessel.group.rotation.y = Math.atan2(m[8], m[10]);
      vessel.update(0, this.wind, 0);
      this.level.add(vessel.group);
      return vessel;
    };
    [this.shipModel, this.rowboat] = await Promise.all([place(berth, info.model), place(boat, "Boat")]);
    this.bobMooredShip();
  }

  private bobMooredShip(): void {
    if (!this.location?.hasSea || !this.sea) return;
    for (const vessel of [this.shipModel, this.rowboat]) {
      if (!vessel) continue;
      const p = vessel.group.position;
      p.y = this.sea.waves.sample(p.x, p.z).y;
    }
  }

  /** Sea_LandLoad's way back out: the island in the water, with the ship off the port it left. */
  async enterSea(
    islandId: string | null,
    reload: string,
    from?: { x: number; z: number; yaw: number; originX: number; originZ: number },
    foes: SeaFoe[] = [],
    storm = false,
    groups: string[] = [],
  ): Promise<void> {
    this.session.player.set("location.from_sea", ""); // reload.c: to the sea, the ship is no longer moored
    this.session.vm.globals.set("lai_restorestates", 1); // LAi_SetRestoreStates
    const shops = this.shops;
    const island = islandId ? shops?.island(islandId) : null;
    const info = shops?.ship();
    const flagClass = shops?.playerClass();
    const template = this.location;
    if ((islandId && !island) || !shops || !info || !flagClass || !template) return;
    this.coop?.leaving();
    this.loading = true;
    await this.fadeOut("loading\\sea.tga", SEA_FADE_OUT); // sea.c
    // SeaLogin: quests get their say first, and can add groups. One here keeps the map's chance meetings away.
    const { vm } = this.session;
    vm.globals.set("bskipsealogin", 0);
    if (islandId) this.session.player.set("location", island?.id ?? islandId); // the island's name, as Sea_LoginGroup leaves it
    this.session.events?.fire("EventSeaLogin");
    if (toNumber(vm.globals.get("bskipsealogin") ?? 0)) {
      // The quest has taken over, as leaving Oxbay does for the invasion. It goes on from the same waters.
      const map = (await shops.mapIslands()).find((i) => i.id.toLowerCase() === islandId?.toLowerCase());
      this.seaOrigin = { x: map?.x ?? 0, z: map?.z ?? 0 };
      this.loading = false;
      return;
    }
    vm.globals.set("bseaactive", 1);
    const quest = this.questFoes(shops, island?.id ?? null, groups).filter((q) => !foes.some((f) => f.captain === q.captain));
    const met = foes.some((f) => !f.sinking);
    if (quest.length) foes = [...foes.filter((f) => f.captain), ...quest];
    foes = [...foes, ...this.companionFoes(shops)];
    if (this.coop) foes = await this.coop.fleet.arriving(island?.id ?? null, { x: from?.originX ?? 0, z: from?.originZ ?? 0 }, foes, met);
    await this.chooseWeather(storm, { sea: true }, this.coop?.place);
    storm = this.stormy; // a friend's storm is there for whoever joins them
    const lighting = this.lightingName;
    const base = island ? `RESOURCE/MODELS/${island.folder}` : "";
    const [land, mirrored, seabed, locatorFile, ship, foeModels, mapIslands, shoreMap] = await Promise.all([
      island ? loadStaticModel(`${base}/${island.model}`, lighting, "", this.lighting) : null,
      island?.reflected ? loadStaticModel(`${base}/${island.reflected}`, lighting, "", this.lighting) : null,
      island ? loadStaticModel(`${base}/${island.model}_seabed`, lighting, "", this.lighting) : null,
      // MSG_ISLAND_LOAD_GEO gets folder and model only: the locators go by the model's name, also when a quest swaps it
      // (KhaelRoa1, with the water down; Islands[].locators still says KhaelRoa_locators).
      island ? gameFile(`${base}/${island.model}_locators.gm`) : null,
      ShipModel.load(info.model, "parus_england.tga", this.lighting),
      Promise.all(foes.map((f) => ShipModel.load(f.type.model, f.sails ?? NATION_SAILS[PIRATE], this.lighting))),
      shops.mapIslands(),
      island ? loadShoreMap(`RESOURCE/foam/islands/${island.model}.ini`) : null,
    ]);
    if (!ship || (island && (!land || !locatorFile))) {
      shoreMap?.texture.dispose();
      this.loading = false;
      this.fadeIn(SEA_FADE_IN);
      this.showMessage(`The way to ${island?.id ?? "the open sea"} could not be loaded.`);
      return;
    }
    const onMap = mapIslands.find((i) => i.id.toLowerCase() === islandId?.toLowerCase());
    this.seaOrigin = from ? { x: from.originX, z: from.originZ } : { x: onMap?.x ?? 0, z: onMap?.z ?? 0 };
    this.mapShip = null;
    this.mapModel = null;
    this.mapView = null;
    this.mapWake = null;
    this.mapSea = null;
    this.clearLevel();
    this.shoreMap = shoreMap;
    this.mesh = null; // no walk mesh at sea: this is what sends frame() to updateSea
    this.lights = [];
    for (const terrain of [land, seabed]) {
      if (!terrain) continue;
      this.level.add(terrain.group);
      this.addShoreMeshes(terrain.group);
    }
    if (mirrored) {
      mirrored.group.traverse((o) => o.layers.set(REFLECTED_LAYER)); // IslandReflModel is in no other layer
      this.level.add(mirrored.group);
    }
    this.level.add(ship.group);
    const geometry = land ? collisionGeometry(land.gm) : null;
    if (geometry) {
      geometry.computeBoundsTree();
      this.colliders.push(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
    }
    this.seaChart = null;
    if (geometry && island) await this.chartIsland(`RESOURCE/foam/islands/${island.model}.ini`, shoreMap, geometry);
    this.locators = locatorFile ? parseGm(locatorFile).labels : [];
    for (const foe of foes) {
      const spot = foe.locator && this.findLocator(foe.locator.group, foe.locator.name);
      if (!spot) continue;
      const yaw = Math.atan2(spot.matrix[8], spot.matrix[10]);
      foe.x = spot.matrix[12] - Math.sin(yaw) * GROUP_SPACING * (foe.line ?? 0);
      foe.z = spot.matrix[14] - Math.cos(yaw) * GROUP_SPACING * (foe.line ?? 0);
      foe.yaw = yaw;
    }
    const def: LocationDef = { ...template, id: island?.id ?? "Open sea", outdoors: true, hasSea: true, models: [], locators: null, patch: null, grass: null, reloads: [] };
    this.location = def;
    this.applyAtmosphere(def, true);
    await this.buildEnvironment(def, true);
    this.setViewDistance(SEA_VIEW_DISTANCE);

    this.moorings = [];
    for (const link of island?.reloads ?? []) {
      const spot = this.locators.find((l) => l.groupName.toLowerCase() === "reload" && l.name.toLowerCase() === link.name.toLowerCase());
      if (spot && this.table.has(link.go.toLowerCase())) this.moorings.push({ link, x: spot.matrix[12], z: spot.matrix[14] });
    }
    // Ships leave from the ship locators round the reload; the port's own locator is the fallback.
    const group = reload.toLowerCase();
    const start =
      this.locators.find((l) => l.groupName.toLowerCase() === group) ??
      this.locators.find((l) => l.groupName.toLowerCase() === "reload" && l.name.toLowerCase() === group);
    const helm = new Helm(info.stats, info.load, info.sailing, ship.squareShare);
    if (from) {
      helm.x = from.x;
      helm.z = from.z;
      helm.yaw = from.yaw;
      // Arrived over land by the map's coarser scale: stand off until there is water under the keel.
      for (let i = 0; i < 40 && this.isShoal(helm.x, helm.z); i++) {
        helm.x *= 1.1;
        helm.z *= 1.1;
      }
    } else if (start) {
      helm.x = start.matrix[12];
      helm.z = start.matrix[14];
      helm.yaw = Math.atan2(start.matrix[8], start.matrix[10]);
    }
    this.helm = helm;
    this.shipModel = ship;
    this.deckView = null;
    this.deckWalk = 0;
    this.flagWidth = ship.width;
    const flagLength = ship.length;
    this.seaIsland = island?.id ?? null;
    this.boardable = null;
    this.hullHp ??= flagClass.hp;
    const { player } = this.session;
    const skill = (o: Obj, name: string) => Number(o.get(`skill.${name}`)) || SEA_SKILL;
    this.flagship = new Warship(helm, flagClass, this.hullHp, shops.gunOf(player) ?? CANNON_12, skill(player, "Accuracy"), skill(player, "Cannons"), shops.fit(player));
    this.flagship.charge = shops.chargeOf(player);
    this.session.vm.call("ClearActiveChrPerks", [player]); // BI_CreateShip: a new meeting, and every ability is ready again
    this.applySeaPerks(this.flagship, player);
    this.flagship.rigHeight = ship.height;
    this.flagship.rigWidth = ship.width;
    this.flagship.firePlaces = ship.firePlaces;
    this.flagship.guns = ship.guns;
    this.flagship.trace(traceHull(ship.hull));
    // Drawn after the sea, in the level's mirrored frame there, as the splashes are.
    if (!this.afterSeaWorld.parent) {
      this.afterSeaWorld.scale.z = -1;
      this.afterSea.add(this.afterSeaWorld);
    }
    this.fireEffects?.dispose();
    this.fireEffects = new FireEffects(this.afterSeaWorld, { sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport });
    this.particles?.dispose();
    this.particles = this.seaParticles();
    await this.loginForts(island, base, lighting);
    this.shots = [];
    this.enemies = [];
    this.relations.clear();
    this.groupClocks.clear();
    foes.forEach((foe, i) => {
      const model = foeModels[i];
      if (model) this.placeShip(foe, model);
    });
    this.startPursuit(foes, helm, flagLength);
    this.loginGroups(shops);
    const hostile = this.enemies.some((e) => e.hostile);
    this.seaYaw = helm.yaw;
    this.seaPitch = SEA_PITCH; // the map leaves the camera looking almost straight down
    this.shipY = 0;
    this.status.location = def.id;
    this.showMessage(hostile ? "Sails on the horizon!" : def.id);
    if (this.character) this.character.group.visible = false;
    this.alarmed = false;
    this.peacefulMusic = "music_spokplavanie";
    this.sound.setSchemes(storm ? ["sea", "sea_weather_storm"] : ["sea", "sea_weather"]);
    this.sound.setMusic(storm ? "music_storm" : hostile ? "music_sea_battle" : this.peacefulMusic);
    this.stormLock = storm ? STORM_LOCK_SECONDS : 0;
    if (storm) this.showMessage("A storm!");
    // CreateSeaAnimals: a flock about the sea's origin, unless rain, night or storm.
    await this.releaseGulls([{ x: 0, z: 0 }]);
    await this.releaseSeaCreatures();
    this.loading = false;
    this.coop?.arrived();
    this.fadeIn(SEA_FADE_IN);
  }

  /** Ship_Add2Sea: one more ship on the water. */
  placeShip(foe: SeaFoe, model: ShipModel): SeaEnemy {
    const shops = this.shops!;
    const helm = this.helm!;
    const skill = (o: Obj, name: string) => Number(o.get(`skill.${name}`)) || SEA_SKILL;
    const width = model.width;
    const length = model.length;
    const rigHeight = model.height;
    const captain = foe.captain ?? shops.fantom(foe.type);
    const h = new Helm(foe.type.stats, 0, SEA_SKILL, model.squareShare);
    h.x = foe.x;
    h.z = foe.z;
    h.yaw = foe.yaw ?? Math.atan2(helm.x - foe.x, helm.z - foe.z);
    if (foe.friend) {
      // CompanionsLogin: astern of the flagship on its heading, each further ship a place farther back
      const line = foe.line ?? 0;
      h.x = helm.x - Math.sin(helm.yaw) * (70 + 45 * line) + Math.cos(helm.yaw) * (line % 2 === 0 ? 40 : -40);
      h.z = helm.z - Math.cos(helm.yaw) * (70 + 45 * line) - Math.sin(helm.yaw) * (line % 2 === 0 ? 40 : -40);
      h.yaw = helm.yaw;
    }
    h.sail = foe.sinking ? 0 : 1;
    model.group.position.set(h.x, 0, h.z);
    model.group.rotation.y = h.yaw;
    this.level.add(model.group);
    const war = new Warship(h, foe.type, toNumber(captain.get("Ship.HP")) || 1, shops.gunOf(captain) ?? CANNON_12, skill(captain, "Accuracy"), skill(captain, "Cannons"), shops.fit(captain));
    war.charge = shops.chargeOf(captain);
    this.session.vm.call("ClearActiveChrPerks", [captain]);
    this.applySeaPerks(war, captain);
    war.rigHeight = rigHeight;
    war.rigWidth = width;
    war.firePlaces = model.firePlaces;
    war.guns = model.guns;
    war.trace(traceHull(model.hull));
    war.sinking = !!foe.sinking; // ShipDead with KILL_BY_ABORDAGE: she goes down once the prize is left
    const fights = !foe.friend && (!foe.group || shops.isEnemy(captain, foe.group));
    h.sail = foe.friend ? 1 : foe.sinking || !fights ? 0 : 1;
    const enemy: SeaEnemy = { war, model, sunk: 0, captain, width, length, hostile: fights && !foe.sinking, group: foe.group ?? null, friend: foe.friend, slot: foe.line };
    this.enemies.push(enemy);
    return enemy;
  }

  /** A quest's ships, wanted by a player who has just come into waters this game runs. */
  async loginLate(groups: string[]): Promise<void> {
    const { shops, helm } = this;
    if (!shops || !helm) return;
    const foes = this.questFoes(shops, this.seaIsland, groups).filter((f) => !this.enemies.some((e) => e.captain === f.captain));
    for (const foe of foes) {
      const spot = foe.locator && this.findLocator(foe.locator.group, foe.locator.name);
      if (spot) Object.assign(foe, { x: spot.matrix[12], z: spot.matrix[14], yaw: Math.atan2(spot.matrix[8], spot.matrix[10]) });
      const model = await ShipModel.load(foe.type.model, foe.sails ?? NATION_SAILS[PIRATE], this.lighting);
      if (!model || this.helm !== helm) return;
      this.placeShip(foe, model);
    }
    if (foes.length) this.loginGroups(shops);
  }

  /** A friend has fired on her: she and hers fight back. */
  struckByFriend(enemy: SeaEnemy): void {
    for (const e of this.enemies) if (!e.friend && (e === enemy || (e.group && e.group === enemy.group))) this.turnHostile(e);
    this.fireAction(enemy);
  }

  /** What the ship being boarded is called in the waters she lies in. */
  prizeKey = "";

  /** Into the waters a friend is in, a little way off them. */
  async joinSea(place: string, chart: { x: number; z: number }): Promise<void> {
    const [, where] = /^sea:([^#]*)/.exec(place) ?? [];
    if (!where || !this.coop || !this.shops) return;
    const open = /^@(-?[\d.]+),(-?[\d.]+)$/.exec(where);
    const island = open ? null : (await this.shops.mapIslands()).find((i) => i.id.toLowerCase() === where);
    if (!open && !island) return;
    const originX = open ? Number(open[1]) : island!.x;
    const originZ = open ? Number(open[2]) : island!.z;
    const yaw = this.mapShip?.yaw ?? 0;
    this.coop.fleet.wanted = place;
    await this.enterSea(island?.id ?? null, "", { x: (chart.x - originX) * MAP_TO_SEA_SCALE - Math.sin(yaw) * 150, z: (chart.z - originZ) * MAP_TO_SEA_SCALE - Math.cos(yaw) * 150, yaw, originX, originZ });
  }

  /** The player's ship is lost, but not the game: ashore at the nearest port, with a small ship to begin again in. */
  async washedAshore(): Promise<void> {
    const { shops } = this;
    if (!shops) return;
    const { player, vm } = this.session;
    const here = this.chartPoint() ?? { x: 0, z: 0 };
    const ports = (await shops.mapIslands()).flatMap((i) => {
      const link = shops.island(i.id)?.reloads.find((l) => this.table.get(l.go.toLowerCase())?.hasSea);
      return link ? [{ link, away: Math.hypot(i.x - here.x, i.z - here.z) }] : [];
    });
    ports.sort((a, b) => a.away - b.away);
    const [port] = ports;
    player.set("Ship.Type", toNumber(vm.defines.get("ship_tartane") ?? 0)).set("Ship.Cargo.Load", 0);
    vm.entry("SetBaseShipData", [player]);
    this.flagship = null;
    this.helm = null;
    this.hullHp = null;
    this.shipLost = 0;
    const to = port?.link.go ?? "Oxbay_port";
    this.moorShip(to);
    await this.enter(to, "reload", port?.link.emerge ?? "reload1");
    this.showMessage("Your ship is lost. A small one waits in the port.");
  }

  /** sea.c's Sharks and CreateSeaAnimals' fish schools, in every sea. */
  private async releaseSeaCreatures(): Promise<void> {
    const { helm } = this;
    if (!helm) return;
    const now = this.session.vm.globals.get("environment");
    const at = (name: string) => (now instanceof Obj ? toNumber(now.get(name)) : 0);
    const periscope = !this.seaIsland && periscopeDay(at("date.year"), at("date.month"), at("date.day"), at("time"));
    this.creatures = await SeaCreatures.load(
      { parent: this.level, above: this.afterSeaWorld, depth: { sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport }, lighting: this.lighting },
      { x: helm.x, y: SEA_CAMERA_HEIGHT, z: helm.z },
      periscope,
    );
  }

  private updateSeaCreatures(dt: number): void {
    const { creatures, helm, shipModel } = this;
    if (!creatures || !helm || !shipModel) return;
    const eye = this.camera.position;
    const ships = [{ x: helm.x, z: helm.z, width: shipModel.width, length: shipModel.length }];
    for (const e of this.enemies) if (!e.fort) ships.push({ x: e.war.helm.x, z: e.war.helm.z, width: e.width, length: e.length });
    const waves = this.sea?.waves;
    const surface = (x: number, z: number) => waves?.sample(x, z).y ?? 0;
    // Sharks feel for land from 100 m up to 50 m down.
    const land = this.colliders.length ? (x: number, z: number) => this.isShoal(x, z, -50) : null;
    creatures.update(dt, { x: eye.x, y: eye.y, z: -eye.z }, ships, surface, land);
  }

  private seaParticles(): SeaParticles {
    if (!this.afterSeaWorld.parent) {
      this.afterSeaWorld.scale.z = -1;
      this.afterSea.add(this.afterSeaWorld);
    }
    return new SeaParticles(this.afterSeaWorld, { sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport });
  }

  /** AI_MESSAGE_GROUP_SET_LOCATION_OTHER_GROUP: groups in pursuit start beside the player's, clear of land and each other. */
  private startPursuit(foes: SeaFoe[], helm: Helm, length: number): void {
    const starts = new Map<string, SeaPoint>();
    for (const enemy of this.enemies) {
      const foe = foes.find((f) => f.pursues && f.captain === enemy.captain);
      if (!foe?.group) continue;
      const start = starts.get(foe.group) ?? pursuitStart(helm);
      starts.set(foe.group, start);
      const others = this.enemies.filter((e) => e !== enemy).map((e) => ({ x: e.war.helm.x, z: e.war.helm.z, length: e.length }));
      const berth = startBerth(start, { length: enemy.length, width: enemy.width }, [{ x: helm.x, z: helm.z, length }, ...others], (x, z) => this.seaChart?.depth(x, z) ?? -Infinity);
      enemy.war.helm.x = berth.x;
      enemy.war.helm.z = berth.z;
      enemy.model.group.position.set(berth.x, 0, berth.z);
    }
  }

  /** The groups on the water, told to the scripts with their tasks. */
  private loginGroups(shops: Shops): void {
    shops.attackHp = (group, distance) => this.attackHp(group, distance);
    const groups = new Map<string, { id: string; ships: Obj[]; yaw: number }>();
    for (const { group, captain, friend, war } of this.enemies) {
      if (!group || friend || war.sinking) continue;
      const entry = groups.get(group) ?? { id: group, ships: [], yaw: war.helm.yaw };
      entry.ships.push(captain);
      groups.set(group, entry);
    }
    shops.loginSeaGroups([...groups.values()], this.enemies.filter((e) => e.friend).map((e) => e.captain));
    for (const e of this.enemies) if (e.group && !e.friend && !e.war.sinking && shops.isEnemy(e.captain, e.group)) this.turnHostile(e);
  }

  /** ISLAND's graph and depths, with the land's own model for island_trace. */
  private async chartIsland(ini: string, shore: ShoreMap | null, land: THREE.BufferGeometry): Promise<void> {
    land.computeBoundingBox();
    const { min, max } = land.boundingBox!;
    const reach = 25; // vBoxSize and 50 more, halved
    const image = shore?.texture.image as { data: Uint8Array; width: number } | undefined;
    const { x = 0, y = 0, z = 0, w = 0 } = shore?.bounds ?? {};
    const points = parseGraph((await gameText(ini)) ?? "");
    const [mesh] = this.colliders;
    const caster = new THREE.Raycaster();
    caster.firstHitOnly = true;
    this.seaChart = new SeaChart(
      points,
      { minX: min.x - reach, maxX: max.x + reach, minZ: min.z - reach, maxZ: max.z + reach },
      image ? { data: image.data, width: image.width, x, z: y, sizeX: z, sizeZ: w } : null,
      (from, to) => {
        const way = new THREE.Vector3(to.x - from.x, 0, to.z - from.z);
        const length = way.length();
        if (length < 0.01) return 1;
        caster.set(new THREE.Vector3(from.x, 0.1, from.z), way.divideScalar(length));
        caster.far = length;
        const [hit] = caster.intersectObject(mesh, false);
        return hit ? hit.distance / length : 1;
      },
    );
  }

  /** Fort_Login: each fort's walls, and a battery on the locators of its cannons. */
  private async loginForts(island: IslandInfo | null | undefined, base: string, lighting: string): Promise<void> {
    this.forts = [];
    const { shops, flagship } = this;
    if (!island || !shops || !flagship) return;
    shops.loginForts(island.id);
    for (const link of island.reloads) {
      const captain = link.fort && shops.fortCharacter(island.id, link.name);
      if (!link.fort || !captain) continue;
      const [model, file] = await Promise.all([loadStaticModel(`${base}/${link.fort.model}`, lighting, "", this.lighting), gameFile(`${base}/${link.fort.locators}.gm`)]);
      if (model) this.level.add(model.group);
      const stone = model && collisionGeometry(model.gm);
      stone?.computeBoundsTree();
      const walls = stone && new THREE.Mesh(stone, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const spots = (file ? parseGm(file).labels : []).map((l) => ({ x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] }));
      const type = shops.playerClass();
      if (!spots.length || !type) continue;
      shops.fortCreated(captain, spots.length);
      const owner = new Warship(new Helm(type.stats, 0, SEA_SKILL, 0), { ...type, hp: spots.length * 100 }, spots.length * 100, shops.gunOf(captain) ?? CANNON_12, 5, 5, shops.fit(captain));
      const reload = this.findLocator("reload", link.name);
      this.forts.push({ walls, battery: new Battery(spots, owner, shops.chargeOf(captain)), captain, x: reload?.matrix[12] ?? spots[0].x, z: reload?.matrix[14] ?? spots[0].z, radius: link.radius });
    }
  }

  private fortMode(fort: SeaFort): number {
    return toNumber(fort.captain.get("Fort.Mode"));
  }

  /** The guns of every fort, on whoever is at war with it. */
  private updateForts(dt: number, { ships, isEnemy }: Waters): void {
    for (const { battery } of this.standingForts()) {
      const balls = battery.fire(dt, ships.filter((s) => isEnemy(s, battery.owner)).map((s) => s.helm));
      if (balls.length) this.launch(balls);
    }
  }

  private standingForts(): SeaFort[] {
    return this.forts.filter((f) => this.fortMode(f) === FORT_NORMAL);
  }

  /** The balls' trace: where on its way from one step to the next a ball meets a wall, or null. */
  private traceBall(mesh: THREE.Object3D, from: Point, to: Point): THREE.Vector3 | null {
    const way = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
    const length = way.length();
    if (length < 1e-6) return null;
    this.raycaster.set(new THREE.Vector3(from.x, from.y, from.z), way.divideScalar(length));
    this.raycaster.far = length;
    return this.raycaster.intersectObject(mesh, false)[0]?.point ?? null;
  }

  /** Ball_FortHit, and Fort_CannonDamage for every cannon near enough. */
  private ballOnFort(ball: Ball, from: Point): boolean {
    const { shops } = this;
    for (const fort of this.forts) {
      if (!shops || !fort.walls || ball.owner === fort.battery.owner) continue;
      const at = this.traceBall(fort.walls, from, ball);
      if (!at) continue;
      this.sound.play(ball.charge.sound, at);
      this.particles?.create("blast", at.x, at.y, at.z);
      for (const { cannon, distance } of fort.battery.near(at)) {
        if (this.fortMode(fort) !== FORT_NORMAL) break;
        this.damageFort(fort, cannon, distance, ball, at);
      }
      return true;
    }
    return false;
  }

  /** Ball_IslandHit: no more than a blast. */
  private ballOnLand(ball: Ball, from: Point): boolean {
    for (const land of this.colliders) {
      const at = this.traceBall(land, from, ball);
      if (!at || at.y < (this.sea?.waves.sample(at.x, at.z).y ?? 0)) continue; // under water it splashes instead
      this.particles?.create("blast", at.x, at.y, at.z);
      return true;
    }
    return false;
  }

  private damageFort(fort: SeaFort, cannon: FortCannon, distance: number, ball: Ball, at: Point): void {
    const { shops, flagship } = this;
    const { battery, captain } = fort;
    if (!shops) return;
    const { destroyed, piece, crew } = cannonDamage(cannon, distance, ball.owner.gun, ball.charge);
    shops.fortHit(captain, battery.destroyed, battery.cannons.length, crew);
    const by = ball.owner === flagship ? this.session.player : this.enemies.find((e) => e.war === ball.owner)?.captain;
    if (ball.owner === flagship && !shops.isEnemy(captain, null) && shops.fortProvoked(captain, piece)) this.relations.clear();
    if (destroyed) {
      this.sound.play("fort_cann_explode", at);
      // Fort_CannonDamage: the gun goes up, and burns for as long as the ship stays in these waters.
      this.particles?.create("blast_inv", at.x, at.y, at.z);
      this.particles?.create("blast", at.x, at.y, at.z);
      this.particles?.create("fort_fire", at.x, at.y, at.z);
      this.particles?.create(Math.random() < 0.5 ? "fort_smoke" : "fort_gray_smoke", at.x, at.y, at.z);
      if (by) shops.fortGunLost(by);
      this.levelUp();
      if (shops.isImmortal(captain)) cannon.damage = 0;
    }
    if (battery.broken) {
      this.session.events?.run("Fort_SetAbordageMode", [by ?? this.session.player, captain]);
      this.levelUp();
    }
  }

  /** bAbordageFortCanBe: a broken fort, near enough to its landing. */
  private fortToStorm(): SeaFort | null {
    const { helm, shops } = this;
    if (!helm || !shops) return null;
    return (
      this.forts.find((f) => this.fortMode(f) === FORT_ABORDAGE && Math.hypot(f.x - helm.x, f.z - helm.z) < f.radius && shops.canBeBoarded(f.captain)) ?? null
    );
  }

  /** The player's companions (Fellows.Companions.id1..3, as SetCompanionIndex fills them) that have a ship afloat. */
  private companionFoes(shops: Shops): SeaFoe[] {
    const { player, characters } = this.session;
    const out: SeaFoe[] = [];
    for (let i = 1; i <= 3; i++) {
      const index = toNumber(player.get(`Fellows.Companions.id${i}`) ?? -1);
      const captain = index > 0 ? characters[index] : undefined;
      if (!captain || captain === player) continue;
      const type = shops.classOf(captain);
      if (!type || toNumber(captain.get("Ship.HP")) <= 0) continue;
      out.push({ type, captain, friend: true, line: out.length, x: 0, z: 0, sails: NATION_SAILS[toNumber(player.get("nation"))] });
    }
    return out;
  }

  /** Every ship of the quest groups due here. Groups named by Sea_LoginGroupNow go once. */
  private questFoes(shops: Shops, island: string | null, groups: string[] = []): SeaFoe[] {
    const { vm } = this.session;
    const queue = (vm.globals.get("logingroupsnow") as Obj | undefined)?.path("QuestGroups", false);
    const named = [...groups, ...[...(queue?.children.values() ?? [])].map((n) => n.value)];
    queue?.clear();
    const foes: SeaFoe[] = [];
    for (const group of shops.questGroups(island, named)) {
      group.ships.forEach((captain, line) => {
        const type = shops.classOf(captain);
        if (!type) return;
        foes.push({
          type,
          captain,
          group: group.id,
          x: group.x,
          z: group.z,
          yaw: group.yaw,
          line,
          locator: group.locator ?? undefined,
          pursues: group.near !== "" && group.near === vm.defines.get("player_group"),
          sails: NATION_SAILS[toNumber(captain.get("nation"))],
        });
      });
    }
    return foes;
  }

  /** Ship_CheckMainCharacter's fMinEnemyDistance: within this the ship is at war, and may not leave. */
  private get enemyClose(): boolean {
    const { helm } = this;
    if (!helm) return false;
    if (this.enemies.some((e) => e.hostile && !e.war.sinking && Math.hypot(e.war.helm.x - helm.x, e.war.helm.z - helm.z) < MIN_ENEMY_DISTANCE)) return true;
    return this.forts.some((f) => this.fortMode(f) <= FORT_ABORDAGE && !!this.shops?.isEnemy(f.captain, null) && Math.hypot(f.x - helm.x, f.z - helm.z) < MIN_ENEMY_DISTANCE);
  }

  /** The "Telescope" control: from the rail, looking where the camera looked. */
  toggleSpyglass(): void {
    if (!this.helm) return;
    const scope = this.scope ? null : this.shops?.spyglass();
    if (scope === undefined || (scope === null && !this.scope)) return this.showMessage("You have no spyglass.");
    this.scope = scope;
    this.camera.zoom = scope?.zoom ?? 1;
    this.camera.updateProjectionMatrix();
    this.seaPitch = scope ? 0 : SEA_PITCH;
  }

  private lookThroughScope(helm: Helm): void {
    const eye = new THREE.Vector3(helm.x, this.shipY + SCOPE_HEIGHT, -helm.z);
    this.camera.position.copy(eye);
    const cos = Math.cos(this.seaPitch);
    this.camera.lookAt(eye.x + Math.sin(this.seaYaw) * cos, eye.y - Math.sin(this.seaPitch), eye.z - Math.cos(this.seaYaw) * cos);
  }

  /** Telescope_Request and SetSpyGlassData: the ship nearest the middle of the glass, if it is in the field at all. */
  private scopeReport(scope: Scope): string {
    const { helm, shops } = this;
    if (!helm || !shops) return "";
    let best: SeaEnemy | null = null;
    let closest = SCOPE_FIELD / scope.zoom;
    for (const enemy of this.enemies) {
      const off = Math.abs(Math.atan2(Math.sin(Math.atan2(enemy.war.helm.x - helm.x, enemy.war.helm.z - helm.z) - this.seaYaw), Math.cos(Math.atan2(enemy.war.helm.x - helm.x, enemy.war.helm.z - helm.z) - this.seaYaw)));
      if (off < closest) {
        closest = off;
        best = enemy;
      }
    }
    if (!best) return "";
    const { war, captain } = best;
    return shops.shipReport(captain, war.hp / war.type.hp, war.fit.maxSp ? war.sp / war.fit.maxSp : 1, war.crew, scope.show, (k) => this.convertString(k));
  }

  /** Ship_SailUp, Ship_TurnLeft and the rest: W and S set sail a step at a time, A and D steer. */
  private updateSea(dt: number): void {
    const { helm, input, sea } = this;
    const ship = this.shipModel;
    if (!helm || !ship) return;
    if (this.status.dialog || this.shops?.ui.open) Object.assign(input, emptyInput());
    const onDeck = !!this.deckView && !this.scope;
    if (!onDeck && input.forward && !this.wasForward) helm.sailUp();
    if (!onDeck && input.backward && !this.wasBackward) helm.sailDown();
    this.wasForward = input.forward;
    this.wasBackward = input.backward;
    let rudder = onDeck ? 0 : Number(input.right) - Number(input.left);
    if (!onDeck && (rudder || input.forward || input.backward)) this.sailTarget = null;
    rudder = this.autopilot(rudder, dt);
    const before = { x: helm.x, z: helm.z };
    const steps = input.sprint ? SEA_TIME_SCALE : 1;
    for (let i = 0; i < steps; i++) helm.step(dt, rudder, this.wind);
    this.updateStorm(dt * steps);
    this.updateBattle(dt * steps, !onDeck && input.jumpPressed);
    if (!this.helm) return; // the ship went down
    this.updateAbordage(dt);
    if (this.loading) return; // a stronger crew has come over the side
    if (this.flagship) this.minds(this.flagship, this.shipY, dt * steps);

    const waves = sea?.waves;
    if (waves) {
      const ride = rideWaves(waves, helm.x, helm.z, helm.yaw, HULL_LENGTH * 2, HULL_BEAM * 2);
      this.shipY = ride.y;
      this.shipPitch = ride.pitch;
      this.shipRoll = ride.roll;
    }
    const g = ship.group;
    g.position.set(helm.x, this.shipY, helm.z);
    g.rotation.set(this.shipPitch, helm.yaw, this.shipRoll, "YXZ");
    ship.update(helm.sail, this.wind, this.time.value, this.flagship?.rollSpeed);
    if (this.flagship) ship.updateSailHoles(this.flagship.sp, this.flagship.fit.maxSp);
    this.updatePlasma(dt);

    const scope = this.scope;
    const sensitivity = (0.01 * config.mouseSensitivity) / (scope?.zoom ?? 1);
    // On deck the mouse turns the eye there instead.
    if (!this.deckView || scope) {
      this.seaYaw += input.lookX * sensitivity;
      this.seaPitch = Math.max(-0.2, Math.min(1.2, this.seaPitch + input.lookY * sensitivity));
      input.lookX = 0;
      input.lookY = 0;
    }
    const target = new THREE.Vector3(helm.x, this.shipY + SEA_CAMERA_HEIGHT, helm.z);
    const cos = Math.cos(this.seaPitch);
    const eye = new THREE.Vector3(
      helm.x - Math.sin(this.seaYaw) * cos * SEA_CAMERA_RADIUS,
      target.y + Math.sin(this.seaPitch) * SEA_CAMERA_RADIUS,
      helm.z - Math.cos(this.seaYaw) * cos * SEA_CAMERA_RADIUS,
    );
    eye.y = Math.max(eye.y, (waves?.sample(eye.x, eye.z).y ?? 0) + 2);
    if (scope) this.lookThroughScope(helm);
    else if (this.deckView && !this.flagship?.sinking) this.placeDeckCamera(this.deckView, ship, dt);
    else {
      this.deckView = null; // SeaCameras_SetDieCamera: a sinking ship is watched from outside
      this.camera.position.set(eye.x, eye.y, -eye.z);
      this.camera.lookAt(target.x, target.y, -target.z);
    }
    this.updateSeaCreatures(dt * steps);
    input.jumpPressed = false;
    this.player.pos.x = helm.x;
    this.player.pos.z = helm.z;

    this.mooring = null;
    let best = Infinity;
    for (const m of this.moorings) {
      const d = Math.hypot(m.x - helm.x, m.z - helm.z);
      if (d < m.link.radius && d < best) {
        best = d;
        this.mooring = m.link;
      }
    }

    const flag = this.flagship;
    const hull = flag ? Math.ceil((flag.hp / flag.type.hp) * 100) : 100;
    const shot = flag ? `, ${this.convertString(flag.charge.name)}` : "";
    const state = `${SAIL_NAMES[helm.sail]}, ${helm.speed.toFixed(1)} knots, hull ${hull}%${shot}`;
    this.status.prompt = this.stormLock > 0 ? `${state}.  No way out for ${Math.ceil(this.stormLock)} s` : state;
    if (scope) this.status.prompt = this.scopeReport(scope) || "Nothing in the glass";
  }

  /** SailTo's course and Turn180's swing, which take the helm while they last. */
  private autopilot(rudder: number, dt: number): number {
    const { helm } = this;
    if (!helm) return rudder;
    if (this.turnLeft > 0) {
      // TURN180_SPEED is the DLL's; a half turn in three seconds is close to how it looks.
      const step = Math.min(this.turnLeft, (Math.PI / 3) * dt);
      helm.yaw += step;
      this.turnLeft -= step;
      return 0;
    }
    const target = this.sailTarget;
    if (!target) return rudder;
    if (target.sinking || Math.hypot(target.helm.x - helm.x, target.helm.z - helm.z) < SAIL_TO_ARRIVED) {
      this.sailTarget = null;
      return rudder;
    }
    helm.sail = 1;
    let turn = Math.atan2(target.helm.x - helm.x, target.helm.z - helm.z) - helm.yaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    // The helmsman eases the wheel as she comes round, so the swing does not carry her past.
    return Math.max(-1, Math.min(1, turn * 2 - helm.rotate * 1.5));
  }

  /**
   * Ship_UpdatePerks for a captain: the fighting perks onto her ship, and ShipSpeedUp, ShipTurnRateUp and
   * SailingProfessional onto her helm, as Ship_UpdateParameters multiplies them in.
   */
  private applySeaPerks(war: Warship, captain: Obj): void {
    const { vm } = this.session;
    // An officer's perk serves as well as the captain's own, except for sails.
    const on = (perk: string) => toNumber(vm.call("CheckOfficersPerk", [captain, perk])) !== 0;
    const perks: SeaPerks = { rig: rigDamageFactor((perk) => toNumber(vm.call("IsCharacterPerkOn", [captain, perk])) !== 0) };
    for (const p of ["HullDamageUp", "CannonProfessional", "CriticalShoot", "CrewDamageUp", "BasicBattleState", "AdvancedBattleState", "ShipDefenseProfessional", "FastReload", "ImmediateReload", "LongRangeShoot", "StormProfessional", "SandbankManeuver"] as const) {
      if (on(p)) perks[p] = true;
    }
    war.perks = perks;
    const professional = on("SailingProfessional") ? 1.2 : 1;
    war.helm.speedBonus = (on("ShipSpeedUp") ? 1.15 : 1) * professional;
    war.helm.turnBonus = (on("ShipTurnRateUp") ? 1.15 : 1) * professional;
  }

  /** Ship_CheckMainCharacter's fGrapplingPerk. */
  private grapplingReach(): number {
    return (this.perkOn("LongRangeGrappling") ? 1.15 : 1) * (this.perkOn("GrapplingProfessional") ? 1.25 : 1);
  }

  /** touch.dll and SHIP's strand check for one ship: the shore throws her off, and shoals grind at her keel. */
  private minds(war: Warship, y: number, dt: number): void {
    const { helm } = war;
    if (war.sinking || !this.colliders.length) return;
    const chart = this.seaChart?.mapped ? this.seaChart : null;
    // Islands without a depth map of their own are judged by their model.
    const touch = strikeLand(war, chart ? (x, z) => chart.depth(x, z) >= COLLISION_DEPTH : (x, z) => this.isShoal(x, z));
    if (touch && touch.power > 1) this.sound.play("coll_ship2rock", { x: touch.x, y: 0, z: touch.z });
    const was = helm.aground;
    helm.aground = !!chart && onStrand(war, y, (x, z) => chart.depth(x, z));
    if (!helm.aground) {
      if (was) this.sound.stopLoop(war, 3);
      return;
    }
    if (!was) {
      war.nextGrind = 0.1;
      void this.sound.startLoop(war, "ship_aground", { x: helm.x, y: 0, z: helm.z });
    }
    war.nextGrind -= dt;
    if (war.nextGrind > 0) return;
    war.nextGrind = 0.1 + Math.random() * 0.1;
    grind(war);
  }

  /** Every ship afloat, and who is at war with whom, for the captains. Asked of the scripts once a second. */
  private seaWaters(): Waters {
    const { flagship, shops, relations } = this;
    const ours = (e: SeaEnemy | undefined) => !e || !!e.friend;
    const isEnemy = (a: Warship, b: Warship): boolean => {
      const works = this.forts.find((f) => f.battery.owner === a || f.battery.owner === b);
      if (works) return this.fortAtWar(works, this.enemies.find((e) => e.war === a || e.war === b));
      const one = this.enemies.find((e) => e.war === a);
      const two = this.enemies.find((e) => e.war === b);
      if (ours(one) && ours(two)) return false;
      if (ours(one)) return two!.hostile;
      if (ours(two)) return one!.hostile;
      if (!one!.group || !two!.group || one!.group === two!.group || !shops) return false;
      const key = `${one!.group}|${two!.group}`;
      let war = relations.get(key);
      if (war === undefined) {
        try {
          war = shops.atWar(one!.captain, one!.group, two!.captain, two!.group);
        } catch (e) {
          console.warn("GetRelation:", e);
          war = false;
        }
        relations.set(key, war);
      }
      return war;
    };
    return { ships: [...(flagship ? [flagship] : []), ...this.enemies.map((e) => e.war)].filter((s) => !s.sinking), isEnemy, chart: this.seaChart, random: Math.random, forts: this.standingForts().map(({ battery: { owner, cannons } }) => ({ owner, cannons })) };
  }

  /** Whether a fort is at war with this ship: as it is with the player, for hers and her companions'. */
  private fortAtWar(fort: SeaFort, ship: SeaEnemy | undefined): boolean {
    const { shops, relations } = this;
    if (!shops) return false;
    const ours = !ship || !!ship.friend;
    const key = `fort ${fort.captain.get("id")}|${ours ? "" : ship.captain.get("index")}`;
    let war = relations.get(key);
    if (war === undefined) {
      war = ours ? shops.isEnemy(fort.captain, null) : shops.atWar(fort.captain, null, ship.captain, ship.group);
      relations.set(key, war);
    }
    return war;
  }

  /** The task the scripts gave this captain, with its ship or place on the water. */
  private taskFor(enemy: SeaEnemy, flagship: Warship): Task {
    // Ship_SetTaskNone tells the DLL nothing, so with her fuse lit a fire-ship still steers for whom she is to burn.
    if (enemy.brander) return { kind: "chase", target: enemy.brander.target.war };
    if (!enemy.friend && this.coop) flagship = this.coop.fleet.prey(enemy.war, flagship);
    // AIGroup's login puts the ships of the player's group on their commander.
    const station: Task = enemy.friend ? { kind: "follow", target: flagship } : { kind: "none" };
    if (!enemy.group && !enemy.friend) return enemy.hostile ? { kind: "attack", target: flagship } : station;
    const order = this.shops?.shipTask(enemy.captain);
    if (!order || order.task === "none") return station;
    if (order.task === "drift") return { kind: "none" };
    if (order.task === "runaway") return { kind: "runaway" };
    const { session } = this;
    const target = order.target < 0 ? null : order.target === session.mainIndex ? flagship : this.enemies.find((e) => toNumber(e.captain.get("index")) === order.target)?.war;
    if (order.task === "move" && order.target < 0) return { kind: "move", x: order.x, z: order.z };
    if (!target || target.sinking) return station;
    if (order.task === "attack") return { kind: "attack", target };
    if (order.task === "follow" || order.task === "defend") return { kind: "follow", target };
    return { kind: order.task === "abordage" ? "close" : "chase", target };
  }

  /** GrpChkTsk, every two to four seconds for each group with a ship left. */
  private checkGroups(dt: number): void {
    const { shops } = this;
    if (!shops) return;
    const afloat = new Set(this.enemies.flatMap((e) => (e.group && !e.friend && !e.war.sinking ? [e.group] : [])));
    for (const group of afloat) {
      const left = (this.groupClocks.get(group) ?? 2 + Math.random() * 2) - dt;
      this.groupClocks.set(group, left > 0 ? left : 2 + Math.random() * 2);
      if (left > 0) continue;
      this.countHulls();
      shops.checkGroupTask(group);
    }
  }

  /** Ship.HP for Group_GetPowerHP, which the scripts read off the captains' sheets. */
  private countHulls(): void {
    for (const e of this.enemies) if (!e.war.sinking) e.captain.set("Ship.HP", e.war.hp);
    if (this.flagship) this.session.player.set("Ship.HP", this.flagship.hp);
  }

  /** AIGroup's GetAttackHP: the hulls of every enemy near the group's commander. */
  private attackHp(group: string, distance: number): number {
    const ships = this.enemies.filter((e) => e.group?.toLowerCase() === group.toLowerCase() && !e.war.sinking);
    const lead = ships.reduce<SeaEnemy | null>((a, b) => (a && (a.slot ?? 0) <= (b.slot ?? 0) ? a : b), null);
    if (!lead) return 0;
    const { ships: all, isEnemy } = this.seaWaters();
    const near = (s: Warship) => Math.hypot(s.helm.x - lead.war.helm.x, s.helm.z - lead.war.helm.z) <= distance;
    return all.filter((s) => s !== lead.war && isEnemy(lead.war, s) && near(s)).reduce((sum, s) => sum + s.hp, 0);
  }

  /**
   * ShipDead's MSG_SHIP_DELETE to SINKEFFECT: for two minutes foam breaks out round where she went down, from 25
   * places, and planks keep coming up and drifting, as TSink's schedule has it.
   */
  private async sinkEffect(war: Warship): Promise<void> {
    const { x, z } = war.helm;
    const radius = war.type.length / 2;
    const sink = { schedule: new SinkSchedule(x, z, radius), slots: [] as ({ piece: Flotsam; mesh: THREE.Object3D } | null)[] };
    this.sinks.push(sink);
    if (!this.plankModels) {
      const loaded = await Promise.all(
        Array.from({ length: FLOTSAM_MODELS }, (_, i) => loadStaticModel(`RESOURCE/MODELS/Particles/palka0${i + 1}`, "", "", this.lighting, "lit")),
      );
      this.plankModels = loaded.flatMap((m) => (m ? [m.group] : []));
    }
  }

  /** TSink::Process for every ship gone down: domes of foam, and a new plank in each place whose last has sunk. */
  private updateSinks(dt: number): void {
    for (const sink of this.sinks) {
      const { schedule, slots } = sink;
      schedule.update(
        dt,
        (x, z) => this.splashes?.add(x, z, Math.random, true),
        (slot) => {
          const models = this.plankModels;
          if (!models?.length) return;
          const was = slots[slot];
          if (was && was.piece.state !== "gone") return;
          const piece = oneFlotsam(schedule.x, schedule.z, schedule.radius, 0);
          const mesh = models[piece.model % models.length].clone();
          mesh.visible = false;
          this.level.add(mesh);
          const entry = { piece, mesh };
          this.wreckage.push(entry);
          slots[slot] = entry;
        },
      );
    }
    this.sinks = this.sinks.filter((s) => !s.schedule.done);
  }

  /** SEAFOAM::Execute and Realize for every ship afloat; a ship going down loses hers, as MSG_SHIP_DELETE does. */
  private updateFoam(dt: number, sea: (x: number, z: number) => number): void {
    if (!this.foamTexture) {
      if (!this.foamLoading) {
        this.foamLoading = true;
        void getTexture("seafoam_2.tga").then((t) => (this.foamTexture = t));
      }
      return;
    }
    const afloat = new Map<ShipModel, Helm>();
    if (this.shipModel && this.helm && !this.flagship?.sinking) afloat.set(this.shipModel, this.helm);
    for (const e of this.enemies) if (!e.war.sinking && !e.fort) afloat.set(e.model, e.war.helm);
    for (const [model, foam] of this.foams) {
      if (afloat.has(model)) continue;
      foam.dispose();
      this.foams.delete(model);
      this.sprays.get(model)?.spray.stop();
      this.sprays.delete(model);
    }
    this.updateFlags(dt);
    this.updateCrews(dt);
    for (const [model, helm] of afloat) {
      let foam = this.foams.get(model);
      if (!foam) {
        foam = new ShipFoam(model.hull, this.foamTexture, this.afterSeaDepth, this.afterSeaViewport, this.afterSeaWorld);
        this.foams.set(model, foam);
      }
      model.group.updateMatrix();
      model.hull.updateMatrix();
      const toLevel = model.group.matrix.clone().multiply(model.hull.matrix);
      foam.update(dt, toLevel, sea, helm.speed * KNOTS_TO_METRES);
      this.updateSpray(dt, model, foam, toLevel, helm.speed * KNOTS_TO_METRES);
      this.wakes.move(model, helm.x, helm.z, helm.yaw, helm.speed * KNOTS_TO_METRES);
    }
    this.wakes.age(dt);
  }

  /** The puffs at the stem, and "ship_bow" over and over while a storm drives it under. */
  private updateSpray(dt: number, model: ShipModel, foam: ShipFoam, toLevel: THREE.Matrix4, speed: number): void {
    const { particles } = this;
    if (!particles) return;
    let entry = this.sprays.get(model);
    if (!entry) {
      const place = new THREE.Matrix4();
      const spray = new BowSpray((name, at) => particles.create(name, at.x, at.y, at.z), () => place, this.stormy);
      this.sprays.set(model, (entry = { spray, toLevel: place, sound: 0 }));
    }
    entry.toLevel.copy(toLevel);
    entry.spray.update(dt, foam.bow, speed);
    entry.sound -= dt;
    if (!entry.spray.plunging || entry.sound > 0) return;
    entry.sound = SHIP_BOW_SECONDS;
    this.sound.play("ship_bow", new THREE.Vector3().copy(foam.bow).applyMatrix4(toLevel));
  }

  /** FLAG for every ship at sea, a sinking one's going down with her; the player's flies their nation's colours. */
  private updateFlags(dt: number): void {
    if (!this.flagTexture) return void getTexture("flagall.tga").then((t) => (this.flagTexture = t));
    const ships = new Map<ShipModel, Obj | null>();
    if (this.shipModel) ships.set(this.shipModel, this.session.player);
    for (const e of this.enemies) if (!e.fort) ships.set(e.model, e.captain ?? null);
    for (const [model, flags] of this.flags) {
      if (ships.has(model)) continue;
      flags.dispose();
      this.flags.delete(model);
    }
    for (const [model, captain] of ships) {
      let flags = this.flags.get(model);
      if (!flags) {
        if (!model.flags.length) continue;
        flags = new ShipFlags(model.flags, this.flagTexture, captain ? toNumber(captain.get("nation")) : PIRATE);
        flags.mesh.layers.enable(REFLECTED_LAYER);
        this.level.add(flags.mesh);
        this.flags.set(model, flags);
      }
      model.group.updateMatrix();
      flags.update(dt, model.group.matrix, this.wind.angle);
    }
  }

  /** PEOPLE_ON_SHIP for every ship afloat; one going down loses hers, as MSG_SHIP_DELETE has it. */
  private updateCrews(dt: number): void {
    const { shops, camera } = this;
    if (!shops) return;
    const ships = new Map<ShipModel, { captain: Obj; war: Warship }>();
    if (this.shipModel && this.flagship && !this.flagship.sinking) ships.set(this.shipModel, { captain: this.session.player, war: this.flagship });
    for (const e of this.enemies) if (!e.fort && !e.war.sinking) ships.set(e.model, { captain: e.captain, war: e.war });
    for (const [model, crew] of this.crews) {
      if (ships.has(model)) continue;
      crew?.dispose();
      this.crews.delete(model);
    }
    const eye = new THREE.Vector3(camera.position.x, camera.position.y, -camera.position.z);
    const horizontal = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect);
    for (const [model, { captain, war }] of ships) {
      let crew = this.crews.get(model);
      if (crew === undefined) {
        const map = shops.shipWalk(captain);
        const cursed = toNumber(captain.get("Ship.Type")) === this.session.vm.defines.get("ship_black_pearl") && toNumber(this.session.vm.call("Whr_IsNight", [])) !== 0;
        crew = map && new ShipCrew(new Crew(map, war.crew), this.lighting, cursed);
        if (crew) this.level.add(crew.group);
        this.crews.set(model, crew);
      }
      // Ship_CheckMainCharacter sets the mode for the player's ship only; the others stay as Ship_Create left them.
      const own = model === this.shipModel;
      const mode = !own ? SHIP_SAIL : this.stormLock > 0 ? SHIP_STORM : this.enemyClose ? SHIP_WAR : SHIP_SAIL;
      model.group.updateMatrix();
      // From the deck camera the player's own hands are left out (IsOnDeck, with HidePeopleOnDeck on by default).
      crew?.update(dt, mode, model.group.matrix, eye, horizontal, !(own && this.deckView));
    }
  }

  /** Blots::Hit: the ball's line traced back onto the hull, and a blot laid where it meets it. */
  private markHull(struck: Warship, ball: Ball): void {
    const model = struck === this.flagship ? this.shipModel : this.enemies.find((e) => e.war === struck)?.model;
    if (!model) return;
    if (!this.blotTexture) {
      void getTexture("blot.tga").then((t) => (this.blotTexture = t));
      return;
    }
    let entry = this.blots.get(model);
    if (!entry) {
      const blots = new ShipBlots(hullTriangles(model.hull), this.blotTexture, this.lighting.ambient);
      model.hull.add(blots.mesh);
      entry = { blots, hp: struck.hp };
      this.blots.set(model, entry);
    }
    model.group.updateMatrix();
    model.hull.updateMatrix();
    const toHull = model.group.matrix.clone().multiply(model.hull.matrix).invert();
    const at = new THREE.Vector3(ball.x, ball.y, ball.z).applyMatrix4(toHull);
    const dir = new THREE.Vector3(Math.sin(ball.yaw), 0, Math.cos(ball.yaw)).transformDirection(toHull);
    const from = at.clone().addScaledVector(dir, -8);
    const hit = rayToHull(entry.blots.triangles, [from.x, from.y, from.z], [dir.x, dir.y, dir.z], 16);
    if (hit) entry.blots.add(hit, [dir.x, dir.y, dir.z]);
  }

  /** DeleteBlots, as ProcessDayRepair calls it: mending takes blots off in the share the hull is mended by. */
  private mendBlots(): void {
    for (const [model, entry] of this.blots) {
      const war = model === this.shipModel ? this.flagship : this.enemies.find((e) => e.model === model)?.war;
      if (!war) continue;
      if (war.hp > entry.hp && entry.blots.count) {
        const lost = war.type.hp - entry.hp;
        entry.blots.remove(lost > 0 ? Math.round((entry.blots.count * (war.hp - entry.hp)) / lost) : entry.blots.count);
      }
      entry.hp = war.hp;
    }
  }

  /** TFlotsam::Process and Realize for every plank afloat. */
  private updateWreckage(dt: number, sea: (x: number, z: number) => number): void {
    if (!this.wreckage.length) return;
    for (const w of this.wreckage) {
      stepFlotsam(w.piece, dt, sea);
      const { piece, mesh } = w;
      mesh.visible = piece.state !== "waiting" && piece.state !== "gone";
      mesh.position.set(piece.x, piece.y, piece.z);
      mesh.rotation.set(0, piece.yaw, 0);
    }
    this.wreckage = this.wreckage.filter((w) => {
      if (w.piece.state !== "gone") return true;
      this.level.remove(w.mesh);
      return false;
    });
  }

  /** CreateAnimals' weather: no rain, not night, no storm. */
  private fairWeather(): boolean {
    const { vm } = this.session;
    const is = (name: string) => {
      try {
        return toNumber(vm.call(name, [])) !== 0;
      } catch {
        return false;
      }
    };
    return !(is("Whr_IsRain") || is("Whr_IsNight") || is("Whr_IsStorm") || this.stormy);
  }

  /** MSG_ANIMALS_BUTTERFLIES_SHOW: the flight round the eye, on the ground the colliders give. */
  private async releaseButterflies(): Promise<void> {
    const texture = await getTexture("butter.tga");
    if (!texture) return;
    const eye = this.player.pos;
    const flight = new ButterflyFlight(eye.x, eye.y, eye.z, undefined, 10);
    const meshes = new ButterflyMeshes(flight, texture);
    this.level.add(meshes.mesh);
    this.butterflies = { flight, meshes };
  }

  /** TButterflies::Execute: the ground under each found with a ray down, a wall ahead with a ray along. */
  private updateButterflies(dt: number): void {
    const b = this.butterflies;
    if (!b || !this.mesh || this.helm) return;
    const ray = this.raycaster;
    const down = new THREE.Vector3(0, -1, 0);
    // Y_REDEFINE_TIME: the ground is looked for four times a second.
    this.butterflyGround -= dt;
    const look = this.butterflyGround <= 0;
    if (look) this.butterflyGround = 0.25;
    const ground = (x: number, z: number): number | null => {
      if (!look) return null;
      ray.set(new THREE.Vector3(x, 1000, z), down);
      ray.far = 2000;
      let best: number | null = null;
      for (const c of this.colliders) {
        const hit = ray.intersectObject(c, false)[0];
        if (hit && (best === null || hit.point.y > best)) best = hit.point.y;
      }
      return best;
    };
    const blocked = (x: number, y: number, z: number, tx: number, tz: number): boolean => {
      const dir = new THREE.Vector3(tx - x, 0, tz - z);
      const length = dir.length();
      if (!length) return false;
      ray.set(new THREE.Vector3(x, y, z), dir.normalize());
      ray.far = length;
      return this.colliders.some((c) => ray.intersectObject(c, false).length > 0);
    };
    const p = this.player.pos;
    b.flight.update(dt, { x: p.x, y: p.y + 1, z: p.z }, ground, blocked);
    b.meshes.update();
  }

  /** MSG_ANIMALS_SEAGULLS_SHOW and _ADD, after the weather checks CreateAnimals and CreateSeaAnimals make. */
  private async releaseGulls(points: { x: number; z: number }[]): Promise<void> {
    this.gulls = null;
    if (!this.fairWeather()) return;
    this.gullModel ??= (await loadStaticModel("RESOURCE/MODELS/seagull", "", "", this.lighting, "lit"))?.group ?? null;
    if (!this.gullModel) return;
    const flock = new Seagulls();
    for (const p of points) flock.add(p.x, 0, p.z);
    const meshes = flock.gulls.map(() => {
      const mesh = this.gullModel!.clone();
      this.level.add(mesh);
      return mesh;
    });
    this.gulls = { flock, meshes };
  }

  /** LoadLocation: the eagle, lizards and rats of this kind of place in this weather, and flies round its street lamps. */
  private async releaseWildlife(type: string): Promise<void> {
    const { vm } = this.session;
    const ask = (name: string) => {
      try {
        return toNumber(vm.call(name, []));
      } catch {
        return 0;
      }
    };
    const plan = planWildlife(type, {
      day: ask("IsDay") !== 0,
      rain: ask("Whr_IsRain") !== 0,
      storm: ask("Whr_IsStorm") !== 0 || this.stormy,
      fog: ask("Whr_GetFogDensity"),
      wind: ask("Whr_GetWindSpeed"),
    });
    const down = new THREE.Vector3(0, -1, 0);
    const wildlife = new Wildlife(this.level, (at) => {
      this.raycaster.set(new THREE.Vector3(at.x, at.y + 0.2, at.z), down);
      this.raycaster.far = 0.4;
      const hits = this.colliders.flatMap((c) => this.raycaster.intersectObject(c, false).map((h) => h.distance));
      return (hits.length ? 0.2 - Math.min(...hits) : 0) + 0.05;
    });
    this.wildlife = wildlife;
    if (this.mesh) await wildlife.release(plan, this.mesh, this.lighting);
    const lamps = this.night ? NIGHT_LIGHTS : DAY_LIGHTS;
    for (const l of this.locators) {
      if (lamps[l.groupName.toLowerCase()] !== "lamp") continue;
      const flies = new Flies(l.matrix[12], l.matrix[13], l.matrix[14]);
      wildlife.flies.push(flies);
      this.particles ??= this.seaParticles();
      this.particles.others.add({ look: FIREFLY, sprites: flies.sprites });
    }
  }

  /** "Splashes" from a character who drops into the sea (0x1000923b), once a fall. */
  private updateBodySplash(dt: number): void {
    const { player } = this;
    const surface = player.water?.sample(player.pos.x, player.pos.z).y;
    if (surface === undefined || (player.locomotion !== "air" && player.locomotion !== "swim")) this.aboveSea = false;
    else if (player.pos.y > surface) this.aboveSea = player.locomotion === "air";
    else if (this.aboveSea) {
      this.aboveSea = false;
      this.sound.play("jump_water", player.pos);
      if (this.bodySplashes.length < 4) {
        const splash = new BodySplash(player.pos.x, surface - 0.01, player.pos.z);
        const drawn = { look: SPLASH_DROP, sprites: splash.sprites };
        this.particles ??= this.seaParticles();
        this.particles.others.add(drawn);
        this.bodySplashes.push({ splash, drawn });
      }
    }
    this.bodySplashes = this.bodySplashes.filter(({ splash, drawn }) => {
      splash.update(dt);
      if (splash.done) this.particles?.others.delete(drawn);
      return !splash.done;
    });
  }

  /** The streak behind every swung blade: Location.dll starts it with the attack and ends it 0.3 s before the clip does. */
  private updateBladeTrails(dt: number): void {
    const armed = new Set<Character>();
    if (this.character && this.bladeDrawn) armed.add(this.character);
    for (const p of this.people) if (p.bladeOut && !p.dead) armed.add(p.character);
    for (const [who, trail] of this.bladeTrails) {
      if (armed.has(who)) continue;
      trail.dispose();
      this.bladeTrails.delete(who);
    }
    for (const who of armed) {
      const edge = who.bladeEdge();
      if (!edge) continue;
      let trail = this.bladeTrails.get(who);
      if (!trail) {
        trail = new BladeTrail(this.worldDepth);
        this.bladeTrails.set(who, trail);
        this.world.add(trail.mesh);
      }
      trail.update(dt, edge[0], edge[1], /^attack/i.test(who.animator.actionName) && who.animator.remaining > 0.3);
    }
  }

  /** TSeagulls::Execute and Realize. */
  private updateGulls(dt: number): void {
    const gulls = this.gulls;
    if (!gulls) return;
    const eye = this.camera.position;
    gulls.flock.update(dt, eye.x, -eye.z);
    gulls.flock.gulls.forEach((g, i) => {
      const p = gulls.flock.pose(g);
      gulls.meshes[i].position.set(p.x, p.y, p.z);
      gulls.meshes[i].rotation.set(0, p.yaw, 0);
    });
  }

  /** Ship_UpdatePerks' TmpPerks for the player: theirs or an officer's, from the scripts' own perk timers. */
  private perkOn(perk: string): boolean {
    return toNumber(this.session.vm.call("CheckOfficersPerk", [this.session.player, perk])) !== 0;
  }

  /** What the command menu's rows are built from: BI_SetPossibleCommands, BI_GetChargeQuantity and procSetUsingAbility. */
  private seaMenuState(): SeaMenuState {
    const { shops, flagship, session } = this;
    const { vm, player } = session;
    const quietSea = !this.enemyClose && this.stormLock <= 0 && vm.globals.get("bquestdisablemapenter") !== 1;
    const usable = (perk: string) => toNumber(vm.call("GetCharacterPerkUsing", [player, perk])) !== 0;
    if (flagship) this.saveShip(flagship, player);
    const hull = flagship ? (flagship.hp / flagship.type.hp) * 100 : 100;
    const sails = flagship?.fit.maxSp ? (flagship.sp / flagship.fit.maxSp) * 100 : 100;
    // bAttack: there is an enemy afloat to go for.
    const attack = this.enemies.some((e) => e.hostile && !e.friend && !e.war.sinking);
    const abilities = ABILITIES.map((a) => a.id).filter((id: AbilityId) => {
      if (id === "LightRepair") return usable(id) && (hull < 10 || sails < 10);
      if (id === "InstantRepair") return toNumber(vm.call("CheckInstantRepairCondition", [player])) !== 0;
      if (id === "InstantBoarding") return usable(id) && attack;
      return usable(id);
    });
    const items = (vm.globals.get("items") as Obj[]).flatMap((item) => {
      if (!(item instanceof Obj) || item.get("quest.tex").toLowerCase() !== "questcommands") return [];
      const id = item.get("id");
      return toNumber(vm.call("GetCharacterItem", [player, id])) > 0 ? [{ id, pic: toNumber(item.get("quest.pic")), quest: item.get("quest") }] : [];
    });
    const file = toNumber(vm.call("LanguageOpenFile", ["commands_name.txt"]));
    const notes: Record<string, string> = {};
    for (const key of ["sea_Cancel", "sea_Moor", "sea_SailTo", "sea_Board", "sea_LandTroops", "sea_Map", "sea_Charge", "sea_Speed", "sea_Ability", "sea_Attack", "sea_Defend", "sea_SailAway", "sea_HeaveToDrift"]) {
      notes[key] = toText(vm.call("LanguageConvertString", [file, key]));
    }
    const shipsWhere = (wanted: (e: SeaEnemy) => boolean) => this.enemies.flatMap((e, key) => {
      const icon = !e.war.sinking && !e.fort && wanted(e) ? shops?.shipIcon(e.captain) : null;
      return icon ? [{ key, ...icon, note: e.captain.get("Ship.Name") }] : [];
    });
    const targets = shipsWhere(() => true);
    const ours = shops?.shipIcon(player) ?? null;
    const enemy = (e: SeaEnemy) => e.hostile && !e.friend;
    const canBurn = attack && usable("Brander");
    const charges = shops?.charges ?? [];
    const shot = [0, 1, 2, 3].map((i) => (charges[i] && shops ? shops.shotAboard(player, charges[i]) : 0)) as [number, number, number, number];
    return {
      ship: shops?.shipIcon(player) ?? null,
      moor: quietSea && !!this.mooring,
      board: !!this.boardable,
      landTroops: !!this.fortToStorm(),
      map: quietSea,
      charge: !!flagship,
      shot,
      // bDisableSailTo: not while a storm has hold of her.
      targets: this.stormLock > 0 ? [] : targets,
      abilities,
      boardTargets: shipsWhere((e) => enemy(e) && !!shops?.canBeBoarded(e.captain)),
      branders: canBurn ? shipsWhere((e) => !!e.friend && !e.brander && toNumber(vm.call("GetRemovable", [e.captain])) !== 0) : [],
      companions: shipsWhere((e) => !!e.friend && !e.brander),
      attackTargets: shipsWhere(enemy),
      defendTargets: [...(ours ? [{ key: -1, ...ours, note: player.get("Ship.Name") }] : []), ...shipsWhere((e) => !!e.friend)],
      items,
      notes,
    };
  }

  /**
   * BICommandsActivate and LICommandsActivate, then Left, Right, Confirm and Cancel: the sea's menu at the helm, the
   * land's on foot. Returns whether the key was the menu's.
   */
  get atSea(): boolean {
    return !!this.helm;
  }

  commandKey(key: "activate" | "left" | "right" | "confirm" | "cancel"): boolean {
    const { commands } = this;
    const atSea = this.atSea;
    const onFoot = !!this.mesh && !this.mapShip && !this.status.dialog && !this.shops?.ui.open && this.respawn <= 0 && !this.over;
    if (this.loading || this.scope || (!atSea && !onFoot) || (commands.open && atSea !== this.commandsAtSea)) {
      commands.close();
      return false;
    }
    const rows: MenuRows = atSea ? (stage) => rowIcons(stage, this.seaMenuState()) : (stage) => landRow(stage as LandStage, this.landMenuState());
    if (!commands.open) {
      if (key !== "activate") return false;
      commands.activate(atSea ? "ship" : "commands", rows);
      // BI_IN_SET_COMMAND_MODE 0: with nothing to do on foot, no menu comes up.
      if (!atSea && commands.icons.length <= 1) {
        commands.close();
        return false;
      }
      this.commandsAtSea = atSea;
      this.sound.play("interface_click");
      return true;
    }
    if (key === "left") commands.left();
    else if (key === "right") commands.right();
    else if (key === "cancel") commands.close();
    else {
      const order = commands.confirm(rows);
      const fail = (error: Error) => this.onError?.(error);
      if (order && atSea) void this.carryOut(order as SeaOrder).catch(fail);
      else if (order) void this.carryOutOnLand(order as LandOrder).catch(fail);
    }
    this.sound.play("interface_click");
    return true;
  }

  /** BLI_SetPossibleCommands, SetReloadIcons and SetUsedPotionIcons, through the scripts where they can say. */
  private landMenuState(): LandMenuState {
    const { vm, player } = this.session;
    const yes = (name: string, args: Value[] = []) => {
      try {
        return toNumber(vm.call(name, args)) !== 0;
      } catch {
        return false;
      }
    };
    const enabled: LandCommandId[] = [];
    const fighting = this.player.fighting;
    const location = this.location ? storyLocation(this.session, this.location.id) : null;
    if (!fighting) {
      const travel = !this.groups.alarmActive && vm.globals.get("bdisablefastreload") !== 1 && yes("IsEnableFastTravel") && !!location?.has("fastreload");
      if (travel) enabled.push("FastReload");
      if (this.nearbyPerson) enabled.push("DialogStart");
    }
    if (this.nearbyItem) enabled.push("TakeItem");
    if (this.nearbyButton) enabled.push("PlaceItem");
    if (this.nearbyDoor) enabled.push("OutDoor");
    if (this.nearbyBox) enabled.push("UseBox");
    if (yes("GetCharacterPerkUsing", [player, "Rush"])) enabled.push("ActivateRush");
    this.player2Sheet(); // EnablePotionUsing reads the hit points from the sheet
    if (yes("CanBeUseItem", [player])) enabled.push("ItemsUse");
    const file = toNumber(vm.call("LanguageOpenFile", ["commands_name.txt"]));
    const say = (key: string) => toText(vm.call("LanguageConvertString", [file, key]));
    const notes: Record<string, string> = { sea_Cancel: say("sea_Cancel") };
    for (const id of ["FastReload", "ItemsUse", "DialogStart", "ItemsChange", "TakeItem", "PlaceItem", "OutDoor", "UseBox", "ActivateRush"]) notes[`land_${id}`] = say(`land_${id}`);
    // objIconsNote, which BLI_SetObjectData fills and SetReloadIcons reads.
    const iconNotes = vm.globals.get("objiconsnote") as Obj | undefined;
    if (iconNotes) {
      for (const [at, key] of [["1x0", "go_store"], ["1x1", "go_shipyard"], ["1x2", "go_tavern"], ["1x3", "go_residence"], ["2x0", "go_port"]]) iconNotes.set(at, say(key));
    }
    const choices = (fill: string, attr: string): LandChoice[] => {
      if (!yes(fill)) return [];
      const icons = (vm.globals.get("objlandinterface") as Obj | undefined)?.path("UserIcons", false);
      return [...(icons?.children.values() ?? [])]
        .filter((i) => i.get("enable") !== "0" && i.has(attr))
        .map((i) => ({ tex: toNumber(i.get("tex")), pic: toNumber(i.get("pic")), note: i.get("note"), value: i.get(attr) }));
    };
    return {
      enabled,
      places: enabled.includes("FastReload") ? choices("SetReloadIcons", "location") : [],
      potions: enabled.includes("ItemsUse") ? choices("SetUsedPotionIcons", "potion") : [],
      notes,
    };
  }

  /** BLI_ExecuteCommand. */
  private async carryOutOnLand(order: LandOrder): Promise<void> {
    const { vm, player } = this.session;
    switch (order.kind) {
      case "travel":
        vm.call("PlayerFastTravel", [toNumber(vm.call("FindLoadedLocation", [])), order.location]);
        return;
      case "potion":
        this.player2Sheet();
        vm.call("DoCharacterUsedItem", [player, order.item]);
        return;
      case "command":
        if (order.id === "ActivateRush") {
          vm.call("ActivateCharacterPerk", [player, "Rush"]);
          this.showMessage(this.convertString("Rush"));
          return;
        }
        if (order.id === "DialogStart" && this.nearbyPerson) return this.talk(this.nearbyPerson, true);
        // Taking, placing, opening and going through a door are what the action key does where the player stands.
        await this.interact();
        return;
    }
  }

  /**
   * objActivePerkShower.PerkList, which AddPerkToActiveList fills as perks are switched on and DelPerkFromActiveList
   * empties, with each perk's picture from GetPerkTextureName and GetPerkPictureIndex.
   */
  private activePerks(): { texture: string; uv: [number, number, number, number] }[] {
    const { vm } = this.session;
    const list = (vm.globals.get("objactiveperkshower") as Obj | undefined)?.path("PerkList.list", false);
    if (!list?.children.size) return [];
    return [...list.children.keys()].flatMap((key) => {
      const id = list.names.get(key) ?? key;
      const texture = toText(vm.call("GetPerkTextureName", [id]));
      const grid = PERK_GRIDS[texture.toLowerCase().replace(/^.*\\/, "").replace(/\.tga$/, "")];
      if (!grid) return [];
      const pic = toNumber(vm.call("GetPerkPictureIndex", [id]));
      const [across, down] = grid;
      const u = (pic % across) / across;
      const v = Math.floor(pic / across) / down;
      return [{ texture, uv: [u, v, u + 1 / across, v + 1 / down] as [number, number, number, number] }];
    });
  }

  /** The player's hit points onto the sheet, where the scripts read them. */
  private player2Sheet(): void {
    this.session.player.set("chr_ai.hp", this.fighter.hp).set("chr_ai.hp_max", this.fighter.maxHp);
  }

  /**
   * LAi_AllCharactersUpdate, over the hit points everyone gets back: a potion heals at hp_dlt_bottle a second, 5 unless
   * the sheet says, until it is drunk, and poison takes 2 a second until it wears off. Talk stops the original's clock.
   */
  private physic(sheet: Obj, dt: number): number {
    if (this.status.dialog) return 0;
    let change = 0;
    const bottle = Number(sheet.get("chr_ai.hp_bottle"));
    if (bottle > 0) {
      const rate = sheet.has("chr_ai.hp_dlt_bottle") ? Number(sheet.get("chr_ai.hp_dlt_bottle")) : 5; // LAI_DEFAULT_DLTBLTHP
      const sip = Math.min(bottle, rate * dt);
      if (bottle - sip > 0) sheet.set("chr_ai.hp_bottle", bottle - sip);
      else sheet.path("chr_ai", false)?.children.delete("hp_bottle");
      change += sip;
    }
    if (sheet.has("chr_ai.poison")) {
      const left = Number(sheet.get("chr_ai.poison")) - dt;
      if (left > 0) {
        sheet.set("chr_ai.poison", left);
        change -= POISON_PER_SECOND * dt;
      } else sheet.path("chr_ai", false)?.children.delete("poison");
    }
    return change;
  }

  /** LAi_type_monkey_Attack: one blow in ten poisons, and one on another lasts longer. */
  private monkeyStrike(sheet: Obj | null): void {
    if (!sheet || this.habitRoll(1000) >= 100) return;
    const poison = sheet.has("chr_ai.poison") ? Math.max(1, Number(sheet.get("chr_ai.poison"))) : 0;
    sheet.set("chr_ai.poison", poison + 30 + this.habitRoll(20));
    this.showMessage("You've been poisoned");
  }

  /** LAi_type_officer_CharacterUpdate: an officer's own potions and antidotes, when they have any and are hurt enough. */
  private officerDrinks(person: Person): void {
    const { sheet, fighter } = person;
    const { vm } = this.session;
    if (!sheet || fighter.hp <= 0) return;
    const has = (item: string) => toNumber(vm.call("GetCharacterItem", [sheet, item])) > 0;
    const use = (item: string) => void (item && vm.call("DoCharacterUsedItem", [sheet, item]));
    const share = fighter.hp / fighter.maxHp;
    if (sheet.has("chr_ai.poison") && share < 0.8) {
      if (share < 0.6 && has("potion4")) use("potion4");
      else if (has("potion3")) use("potion3");
    }
    const missing = fighter.maxHp - fighter.hp;
    const heal = () => use(toText(vm.call("FindHealthForCharacter", [sheet, missing])));
    const drinking = () => Number(sheet.get("chr_ai.hp_bottle")) > 0;
    if (!drinking() && share < 0.4) heal();
    if (!person.hostile || drinking() || this.habitRoll(100) >= 50 + 49 * fightLevel(fighter)) return;
    if (share < 0.5 || toNumber(vm.call("MinHealthPotionForCharacter", [sheet])) <= missing) heal();
  }

  /** BI_LaunchCommand. */
  private async carryOut(order: SeaOrder): Promise<void> {
    const { helm, flagship, session } = this;
    if (!helm || !flagship) return;
    const { vm, player } = session;
    switch (order.kind) {
      case "charge":
        return this.changeCharge(order.index);
      case "sail":
        helm.sail = order.state as typeof helm.sail;
        return;
      case "sailTo":
        this.sailTarget = this.enemies[order.target]?.war ?? null;
        return;
      case "command":
        if (order.id === "Board") {
          if (this.boardable) await this.startBoarding(this.boardable, true);
          return;
        }
        if (order.id === "LandTroops") {
          const fort = this.fortToStorm();
          if (fort) await this.startBoarding({ war: fort.battery.owner, model: this.shipModel!, sunk: 0, captain: fort.captain, width: 0, length: 0, hostile: true, group: null, fort: true }, true);
          return;
        }
        if (!this.mayLeaveSea()) return;
        if (order.id === "Moor" && this.mooring) {
          this.moorShip(this.mooring.go);
          await this.enter(this.mooring.go, "reload", this.mooring.emerge);
          return;
        }
        if (order.id === "Map") await this.enterMap();
        return;
      case "item": // BI_UseItemAbilitie
        session.events?.run("CompleteQuestName", [order.quest]);
        return;
      case "instantBoarding": {
        const target = this.enemies[order.target];
        if (!target || target.war.sinking) return;
        vm.call("ActivateCharacterPerk", [player, "InstantBoarding"]);
        vm.call("CharacterPerkOff", [player, "InstantBoarding"]);
        if (toNumber(vm.call("CheckSuccesfullBoard", [player, target.captain]))) await this.startBoarding(target, true);
        else {
          this.showMessage(this.convertString("failed to board"));
          this.sailTarget = target.war; // and she sails for her instead
        }
        return;
      }
      case "companion": {
        const ship = this.enemies[order.ship];
        const target = order.target === undefined ? undefined : order.target < 0 ? player : this.enemies[order.target]?.captain;
        if (!ship?.friend || ship.war.sinking || !this.shops) return;
        const task = { Attack: "Attack", Defend: "Defend", SailAway: "Runaway", HeaveToDrift: "Drift" } as const;
        this.shops.orderShip(ship.captain, task[order.id], target);
        return;
      }
      case "brander": {
        const ship = this.enemies[order.ship];
        const target = this.enemies[order.target];
        if (!ship?.friend || ship.war.sinking || !target) return;
        vm.call("ActivateCharacterPerk", [player, "Brander"]);
        ship.brander = { target, fuse: null, sparks: [] };
        this.showMessage(this.convertString("Brander"));
        return;
      }
      case "ability":
        vm.call("ActivateCharacterPerk", [player, order.id]);
        if (order.id === "ImmediateReload") {
          flagship.loadAll();
        } else if (order.id === "Turn180") {
          vm.call("Ship_Turn180", [player]);
          this.turnLeft = Math.PI;
        } else if (order.id === "LightRepair" || order.id === "InstantRepair") {
          // ActivateSpecRepair's own events mend Ship.HP and Ship.SP a second at a time; the frame reads them back.
          vm.call("ActivateSpecRepair", [player, order.id === "LightRepair" ? 0 : 1]);
        }
        this.showMessage(this.convertString(order.id));
        return;
    }
  }

  /** bMapEnter and the moor checks: no leaving with an enemy afloat, or while a storm has hold of the ship. */
  private mayLeaveSea(): boolean {
    if (this.enemyClose) {
      this.showMessage("Not with the enemy this close!");
      return false;
    }
    if (this.session.vm.globals.get("bquestdisablemapenter") === 1) {
      this.showMessage("Not now.");
      return false;
    }
    if (this.stormLock > 0) {
      this.showMessage("The storm has hold of her.");
      return false;
    }
    return true;
  }

  /** M at sea: the map from anywhere, without first sailing clear of the port. */
  async openWorldMap(): Promise<void> {
    if (this.helm && !this.loading && this.mayLeaveSea()) await this.enterMap();
  }

  /** WhrCreateRainEnvironment fills the rain parameters from the active weather. */
  private setRain(sky: { sea: boolean } | null): void {
    this.rain?.dispose();
    this.rain = null;
    if (!sky) return;
    const rain = this.session.vm.globals.get("rain") as Obj | undefined;
    const drops = Math.min(MAX_RAIN_DROPS, toNumber(rain?.get("NumDrops") ?? 0));
    if (!rain || drops <= 0) return;
    const n = (key: string, fallback = 0) => rain.has(key) ? toNumber(rain.get(key)) : fallback;
    const atSea = sky.sea;
    this.rain = new Rain({
      drops, radius: n("Radius", 30), height: Math.max(1, n("Height", 30)), speed: n("Speed", 18),
      length: n("DropLength", 2.12), color: n("Color", 0x494949) & 0xffffff,
      windAngle: this.wind.angle, windSpeed: this.wind.speed, windJitter: n("WindSpeedJitter"),
      blendTime: n("TimeBlend"), maxBlend: n("MaxBlend", 255),
    }, atSea ? { sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport } : undefined);
    (atSea ? this.afterSea : this.scene).add(this.rain.group);
  }

  private async setLightning(preset?: Obj): Promise<void> {
    if (this.lightning) {
      for (const sprite of [this.lightning.bolt, this.lightning.flash]) {
        sprite.removeFromParent();
        sprite.material.dispose();
      }
      this.lightning.bolt.material.map?.dispose();
      this.lightning = null;
    }
    if (!preset || !toNumber(preset.get("Lightning.Enable"))) return;
    const [atlas, glow] = await Promise.all([
      getTexture(preset.get("Lightning.Texture")),
      getTexture(preset.get("Lightning.Flash.Texture")),
    ]);
    if (!atlas || !glow) return;
    const columns = Math.max(1, toNumber(preset.get("Lightning.SubTexX")));
    const rows = Math.max(1, toNumber(preset.get("Lightning.SubTexY")));
    const map = atlas.clone();
    map.repeat.set(1 / columns, 1 / rows);
    const sprite = (texture: THREE.Texture, depthTest: boolean) => new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, transparent: true, depthTest, depthWrite: false, fog: false, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    const bolt = sprite(map, true);
    const flash = sprite(glow, false);
    bolt.center.set(0.5, 1);
    bolt.visible = flash.visible = false;
    flash.layers.enable(REFLECTED_LAYER);
    bolt.layers.enable(REFLECTED_LAYER);
    this.scene.add(flash, bolt);
    this.lightning = { bolt, flash, columns, rows, next: 1 + Math.random(), life: 0, intensity: 0, thunder: [], slot: -1,
      flickerMask: toNumber(preset.get("Lightning.FlickerTime")),
      scaleX: toNumber(preset.get("Lightning.ScaleX")), scaleY: toNumber(preset.get("Lightning.ScaleY")) };
  }

  /** WhrLightning.c schedules the bolt, glow and delayed thunder independently. */
  private updateLightning(dt: number): void {
    const strike = this.lightning;
    if (!strike || this.mapShip) return;
    const { bolt, flash } = strike;
    strike.thunder = strike.thunder.filter((sound) => {
      sound.delay -= dt;
      if (sound.delay > 0) return true;
      this.sound.play("thunder", sound.pos);
      return false;
    });
    // WEATHER.dll 0x100059a0 flickers on the remaining millisecond count, then fades from full.
    if (strike.life > 0) {
      strike.intensity = (Math.trunc(strike.life * 1000) & strike.flickerMask) !== 0 ? 1 : 0;
      strike.life -= dt;
      if (strike.life <= 0) strike.intensity = 1;
    }
    if (strike.life <= 0) strike.intensity = Math.max(0, strike.intensity - dt * 10);
    bolt.visible = flash.visible = strike.intensity > 0;
    bolt.material.color.setScalar(strike.intensity);
    flash.material.color.setScalar(strike.intensity);
    // In a lobby the clock says when, and seeds the rest, so that everyone sees the same bolts.
    let random = Math.random;
    if (this.coop?.link.clock != null) {
      const slot = Math.floor(this.time.value / LIGHTNING_SLOT);
      random = rolls(slot * 7919);
      if (slot === strike.slot || this.time.value < (slot + random() * 0.75) * LIGHTNING_SLOT) return;
      strike.slot = slot;
    } else {
      if ((strike.next -= dt) > 0) return;
      strike.next = 0.2 + Math.random() * 1.2;
    }
    const interfaceStates = this.session.vm.globals.get("interfacestates") as Obj | undefined;
    if (toNumber(interfaceStates?.get("Launched") ?? 0)) return;
    const near = Math.floor(random() * 31) === 15;
    const distance = near ? 20 + random() * 200 : 1000 + random() * 2000;
    const angle = random() * 2 * Math.PI;
    const eye = this.camera.position;
    const height = near ? Math.max(25, 0.6 * distance) : 600;
    const x = eye.x + distance * Math.sin(angle);
    const y = near ? height - distance / 100 : 590;
    const z = eye.z - distance * Math.cos(angle);
    bolt.position.set(x, y, z);
    bolt.scale.set(height * strike.scaleX, height * strike.scaleY, 1);
    const cell = Math.floor(random() * strike.columns * strike.rows);
    bolt.material.map!.offset.set((cell % strike.columns) / strike.columns, 1 - (1 + Math.floor(cell / strike.columns)) / strike.rows);
    flash.position.copy(bolt.position);
    flash.scale.set(1500, 1500, 1);
    strike.life = 0.1 + random() * 0.1;
    strike.intensity = 1;
    bolt.material.color.setScalar(1);
    flash.material.color.setScalar(1);
    bolt.visible = flash.visible = true;
    if (distance < 120 || Math.floor(random() * 4) === 1) {
      // The script passes this integer directly to PostEvent, whose delay is in milliseconds.
      strike.thunder.push({ delay: Math.trunc(distance / 333) / 1000, pos: { x, y, z: -z } });
    }
  }

  private updateStorm(dt: number): void {
    const { helm, flagship } = this;
    if (!this.stormy) return;
    this.stormLock = Math.max(0, this.stormLock - dt);
    if (!helm || !flagship) return;
    this.stormClock += dt;
    if (this.stormClock < 1) return;
    this.stormClock -= 1;
    const spared = flagship.perks.StormProfessional ? 0.6 : 1;
    flagship.strain(spared * stormHullDamage(flagship.type.hp, helm.yaw, this.wind));
    flagship.tearSails(spared * stormSailDamage(flagship.fit.maxSp, helm.yaw, this.wind, helm.sail));
    helm.rotate = stormShove(helm.rotate);
  }

  /** Sea_MapLoad and wdmCreateMap: out of the island's waters at the same spot on the map. */
  async enterMap(at: { x: number; z: number; yaw: number } | null = null): Promise<void> {
    const helm = at ?? this.helm;
    const template = this.location;
    if (!helm || !template || !this.shops) return;
    this.coop?.leaving();
    this.loading = true;
    if (this.scope) this.toggleSpyglass();
    this.mapStart = helm;
    this.session.vm.globals.set("lai_restorestates", 1); // LAi_SetRestoreStates
    await this.fadeOut("loading\\sea.tga", SEA_FADE_OUT);
    await this.setLightning();
    this.mapIslands = await this.shops.mapIslands();
    const load = (name: string) => loadStaticModel(`RESOURCE/MODELS/WorldMap/${name}`, "", "WorldMap/geometry", this.lighting, "map");
    const places = (await this.shops.mapLocations()).filter((l) => l.visible);
    const markerNames = [...new Set(places.map((l) => l.model || "def_location"))];
    const [islands, ship, nations, mapSea, markers] = await Promise.all([
      load("islands"),
      load("ship"),
      Promise.all(NATION_MODELS.map(load)),
      MapSea.load(),
      Promise.all(markerNames.map((name) => load(name).then((m) => m ?? load("def_location")))),
      this.mapCounter ? Promise.resolve(this.mapCounter) : MapCounter.load(this.lighting).then((c) => (this.mapCounter = c)),
      this.mapCompass ? Promise.resolve(this.mapCompass) : MapCompass.load(this.lighting).then((c) => (this.mapCompass = c)),
    ]);
    if (!islands || !ship || !mapSea || nations.some((n) => !n)) {
      this.loading = false;
      this.fadeIn(SEA_FADE_IN);
      this.showMessage("The world map could not be loaded.");
      return;
    }
    if (this.flagship) this.saveShip(this.flagship, this.session.player);
    await this.chooseWeather(false, null);
    this.storms = [];
    this.helm = null;
    this.flagship = null;
    this.enemies = [];
    this.shots = [];
    this.encounters = [];
    this.mapMerchant = null;
    this.shipModel = null;
    this.moorings = [];
    this.mooring = null;
    this.clearLevel();
    this.mesh = null;
    this.lights = [];
    new MapInstance(islands.group).addTo(this.level);
    // WdmIslands: a marker for every location opened, its model or def_location's.
    this.mapLocations = places;
    for (const place of places) {
      const model = markers[markerNames.indexOf(place.model || "def_location")];
      if (!model) continue;
      const marker = new MapInstance(model.group);
      marker.placeAt(place.x, place.y, place.z, place.ay);
      marker.addTo(this.level);
    }
    this.readLabelStyle();
    this.townLabelAlpha = 0;
    const geometry = collisionGeometry(islands.gm);
    if (geometry) {
      geometry.computeBoundsTree();
      this.colliders.push(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
    }
    this.mapSea = mapSea;
    this.level.add(mapSea.group);
    if (await this.loadMapCloudFrames()) {
      const field = new AmbientCloudField();
      const sprites = field.groups.map((group) => group.clouds.map((cloud) => this.makeMapCloud(cloud)));
      this.ambientClouds = { field, sprites };
    }
    this.mapShipModels = nations.map((n) => n!.group);
    this.mapOwnModel = ship.group;
    this.mapView = new MapInstance(ship.group);
    this.mapView.addTo(this.level);
    this.mapModel = this.mapView.model;

    const def: LocationDef = { ...template, id: "Caribbean", outdoors: true, hasSea: false, models: [], locators: null, patch: null, grass: null, reloads: [] };
    this.location = def;
    this.applyAtmosphere(def);
    this.lighting.fogDensity.value = 0;
    // The map has no sky: WorldMap never creates one, and the camera stays looking down at the sea.
    this.clearHeavens();
    this.renderer.setClearColor(0x000000);
    this.locators = [];
    this.setViewDistance(SEA_VIEW_DISTANCE);
    const start = this.mapStart ?? helm;
    const x = this.seaOrigin.x + start.x / MAP_TO_SEA_SCALE;
    const z = this.seaOrigin.z + start.z / MAP_TO_SEA_SCALE;
    this.mapShip = new MapShip(x, z, start.yaw);
    this.wakeTexture ??= await getTexture("watermark.tga", "WorldMap");
    this.smokeTexture ??= await getTexture("csmoke.tga", "WorldMap");
    if (this.wakeTexture) this.wakeTexture.wrapS = this.wakeTexture.wrapT = THREE.RepeatWrapping;
    this.mapWake = this.newWake(this.mapShip) ?? null;
    this.session.events?.fire("wdmCreateMap");
    this.seaYaw = start.yaw;
    this.seaPitch = MAP_CAMERA_PITCH;
    this.status.location = "Caribbean";
    this.peacefulMusic = "music_map";
    this.sound.setSchemes(["sea_map"]);
    this.sound.setMusic(this.peacefulMusic);
    await this.coop?.arriving("map");
    this.loading = false;
    this.fadeIn(SEA_FADE_IN);
  }

  /** wdmReloadToSea: into an island's own waters, at the place the map says. */
  private async leaveMap(island: MapIsland | null, foes: SeaFoe[] = [], storm = false, groups: string[] = []): Promise<void> {
    const ship = this.mapShip;
    if (!ship) return;
    // In open water the sea starts round the ship, with nothing near. In an island's waters it is that island's.
    const originX = island?.x ?? ship.x;
    const originZ = island?.z ?? ship.z;
    const x = (ship.x - originX) * MAP_TO_SEA_SCALE;
    const z = (ship.z - originZ) * MAP_TO_SEA_SCALE;
    await this.enterSea(island?.id ?? null, "", { x, z, yaw: ship.yaw, originX, originZ }, foes.map((f) => ({ ...f, x: x + f.x, z: z + f.z })), storm, groups);
  }

  /** wdmReloadToSea with an encounter: the other ship keeps its bearing, ten times nearer than to scale. */
  private async engage(e: MapEncounter): Promise<void> {
    const ship = this.mapShip;
    const { shops } = this;
    if (!ship || !shops) return;
    const dx = (e.ship.x - ship.x) * MAP_TO_SEA_ENCOUNTERS_SCALE;
    const dz = (e.ship.z - ship.z) * MAP_TO_SEA_ENCOUNTERS_SCALE;
    const distance = Math.hypot(dx, dz) || 1;
    // Far enough to get a broadside ready, and never on top of the player.
    const stand = Math.max(distance, 250) / distance;
    const x = dx * stand;
    const z = dz * stand;
    const yaw = e.ship.yaw;
    if (e.slot === undefined) {
      const type = shops.randomShip();
      if (type) await this.leaveMap(this.mapIsland, [{ type, x, z, sails: NATION_SAILS[e.nation] }]);
      return;
    }
    // A battle comes as both sides, each where it was, kept far enough apart to be two lines of ships.
    const sides = e.partner?.slot !== undefined ? [e, e.partner] : [e];
    const foes: SeaFoe[] = [];
    const groups: string[] = [];
    sides.forEach((side, i) => {
      const login = shops.loginEncounter(side.slot!, i === 0);
      if ("questGroup" in login) return void groups.push(login.questGroup);
      const across = i === 0 ? 0 : Math.max(BATTLE_SPACING, Math.hypot(side.ship.x - e.ship.x, side.ship.z - e.ship.z) * MAP_TO_SEA_ENCOUNTERS_SCALE);
      const bearing = Math.atan2(side.ship.x - e.ship.x, side.ship.z - e.ship.z);
      const sx = x + Math.sin(bearing) * across;
      const sz = z + Math.cos(bearing) * across;
      const heading = side.ship.yaw;
      login.ships.forEach((captain, line) => {
        const type = shops.classOf(captain);
        if (!type) return;
        foes.push({ type, captain, group: login.group, yaw: heading, x: sx - Math.sin(heading) * GROUP_SPACING * line, z: sz - Math.cos(heading) * GROUP_SPACING * line, sails: NATION_SAILS[side.nation] });
      });
    });
    await this.leaveMap(this.mapIsland, foes, false, groups);
  }

  /** Every pair of ships afloat. Ramming a ship under counts as sinking her, as ShipDead's killer index does. */
  private collideShips(ships: Warship[], dt: number): void {
    this.touchSound = Math.max(0, this.touchSound - dt);
    for (let i = 0; i < ships.length; i++) {
      for (let j = i + 1; j < ships.length; j++) {
        const a = ships[i];
        const b = ships[j];
        if (a.sinking || b.sinking) continue;
        const touch = ramShips(a, b);
        if (!touch) continue;
        if (touch.power > 1 && this.touchSound <= 0) {
          this.touchSound = TOUCH_SOUND_GAP;
          this.sound.play("coll_ship2ship", { x: touch.x, y: 0, z: touch.z });
        }
        for (const [ship, other] of [[a, b], [b, a]]) {
          if (!ship.sinking) continue;
          this.sound.play("ship_sink", { x: touch.x, y: 0, z: touch.z });
          const sunk = this.enemies.find((e) => e.war === ship);
          if (sunk && other === this.flagship) {
            this.shops?.sank(sunk.captain);
            this.levelUp();
          }
        }
      }
    }
  }

  /** Cannon fire, ships moving and sinking, once a frame at sea. */
  /**
   * procBISelectShip and SHIPPOINTER::UpdateShipPointer: while the menu is choosing a ship, Frendly.tga or Enemy.tga
   * stands 10 over her top, bobbing by 1 at 0.005 a millisecond, sized by the square root of its distance.
   */
  private updateShipPointer(dt: number): void {
    const next = this.commands.icons[this.commands.index]?.next;
    const key = next && typeof next === "object" && typeof next.target === "number" ? next.target : -1;
    const enemy = key >= 0 ? this.enemies[key] : null;
    if (!enemy || enemy.war.sinking) {
      if (this.shipPointer) this.shipPointer.visible = false;
      return;
    }
    if (!this.shipPointer) {
      this.shipPointer = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }));
      this.shipPointer.center.set(0.5, 0);
      this.shipPointer.renderOrder = 10;
    }
    const pointer = this.shipPointer;
    if (pointer.parent !== this.level) this.level.add(pointer);
    const name = enemy.hostile ? "Enemy.tga" : "Frendly.tga";
    if (pointer.userData.name !== name) {
      pointer.userData.name = name;
      void getTexture(name, "battle_interface").then((map) => {
        pointer.material.map = map;
        pointer.material.needsUpdate = true;
      });
    }
    this.pointerShift += 0.005 * dt * 1000;
    const top = (enemy.model.group.userData.top as number | undefined) ?? new THREE.Box3().setFromObject(enemy.model.group).max.y - enemy.model.group.position.y;
    enemy.model.group.userData.top = top;
    const { helm } = enemy.war;
    const y = top + 10 + Math.sin(this.pointerShift);
    const eye = this.camera.position;
    const distance = Math.hypot(eye.x - helm.x, eye.y - y, eye.z + helm.z);
    const k = Math.max(1, THREE.MathUtils.degToRad(this.camera.fov) * 0.05 * Math.sqrt(distance));
    pointer.position.set(helm.x, y + k, helm.z);
    pointer.scale.set(k, k, 1);
    pointer.visible = true;
  }

  private updateBattle(dt: number, firePressed: boolean): void {
    this.updateShipPointer(dt);
    if (!this.splashes && !this.splashesLoading) {
      this.splashesLoading = true;
      // Their own scene, drawn after the sea, in the world's mirrored frame.
      if (!this.afterSeaWorld.parent) {
        this.afterSeaWorld.scale.z = -1;
        this.afterSea.add(this.afterSeaWorld);
      }
      void Splashes.load(this.afterSeaWorld).then((s) => (this.splashes = s));
    }
    const waves = this.sea?.waves;
    const seaAt = (x: number, z: number) => waves?.sample(x, z).y ?? 0;
    this.splashes?.update(dt, seaAt, this.lighting.ambient);
    this.updateSinks(dt);
    this.updateWreckage(dt, seaAt);
    this.updateFoam(dt, seaAt);
    this.mendBlots();
    const { flagship, helm, sea } = this;
    if (!flagship || !helm) return;
    flagship.reloading(dt);
    if (firePressed) this.playerFire(flagship);
    this.relationClock -= dt;
    const recheck = this.relationClock <= 0;
    if (recheck) {
      this.relationClock = RELATION_CHECK_SECONDS;
      this.relations.clear();
    }
    const guest = !!this.coop?.guest; // then another game sails the ships that are nobody's here
    if (!guest) this.checkGroups(dt);
    const waters = this.seaWaters();
    if (!guest) this.updateForts(dt, waters);
    if (recheck) this.applySeaPerks(flagship, this.session.player); // perks learned or run out at sea

    for (const enemy of this.enemies) {
      const { war, model } = enemy;
      const h = war.helm;
      if (enemy.brander) this.updateBrander(enemy, dt);
      if (war.sinking) {
        if (enemy.sunk === 0) {
          this.sound.stopLoop(war, 3);
          if (enemy.by === undefined) this.shipSunk(enemy.captain, enemy.group);
          void this.sinkEffect(war);
          if (enemy.by === undefined) this.spillCargo(enemy);
          // ShipDead: a ship shot to pieces, of any class but the smallest, blows up nearly half the time.
          if (enemy.blownUp || (enemy.shotDown && (war.type.rating ?? 7) <= 6 && Math.floor(Math.random() * 11) >= 6)) this.detonateShip(war);
        }
        enemy.sunk += dt;
        model.group.position.y -= dt * 1.2;
        model.group.rotation.z = Math.min(0.5, enemy.sunk * 0.08);
        continue;
      }
      const drawn = () => {
        const ride = sea ? rideWaves(sea.waves, h.x, h.z, h.yaw, war.type.length * 2, war.type.beam * 2) : { y: 0, pitch: 0, roll: 0 };
        model.group.position.set(h.x, ride.y, h.z);
        model.group.rotation.set(ride.pitch, h.yaw, ride.roll, "YXZ");
        model.update(h.sail, this.wind, this.time.value, war.rollSpeed);
        model.updateSailHoles(war.sp, war.fit.maxSp);
      };
      if (enemy.by !== undefined || enemy.boarded) {
        if (enemy.by !== undefined) this.coop?.fleet.sail(enemy, dt);
        else {
          h.sail = 0; // grappled: her guns are silent, and she drifts
          h.step(dt, 0, this.wind);
        }
        drawn();
        continue;
      }
      war.reloading(dt); // every crew loads its guns, not only the player's
      // A quest can turn a group on the player at any time, as Story_French_Squadron does.
      if (recheck && !enemy.hostile && enemy.group && this.shops?.isEnemy(enemy.captain, enemy.group)) this.turnHostile(enemy);
      const course = (enemy.master ??= new Captain(war)).steer(this.taskFor(enemy, flagship), waters, dt);
      h.sail = course.sail;
      h.step(dt, course.rudder, this.wind);
      this.minds(war, model.group.position.y, dt);
      this.checkSituation(enemy, dt);
      this.enemyFire(enemy, enemy.master.aim(waters, dt));
      drawn();
    }

    const ships = [flagship, ...this.enemies.map((e) => e.war)];
    const settle = this.coop?.fleet.hold();
    this.collideShips(ships, dt);
    settle?.();
    const abroad = new Set(this.enemies.filter((e) => e.by !== undefined).map((e) => e.war));
    const spared = new Set(this.friendlyFire ? [] : this.enemies.filter((e) => e.by !== undefined && e.friend).map((e) => e.war));
    this.shots = this.shots.filter((shot) => {
      const { ball, mesh, trail } = shot;
      const from = { x: ball.x, y: ball.y, z: ball.z };
      ball.step(dt * BALL_TIME_SCALE);
      mesh.position.set(ball.x, ball.y, ball.z);
      if (trail) Object.assign(trail, { x: ball.x, y: ball.y, z: ball.z });
      const struck = ships.find((s) => s !== ball.owner && !s.sinking && s.contains(ball.x, ball.y, ball.z));
      if (!struck && (this.ballOnFort(ball, from) || this.ballOnLand(ball, from))) {
        this.level.remove(mesh);
        return false;
      }
      if (struck && (shot.shown || (spared.has(struck) && (ball.owner === flagship || this.enemies.some((e) => e.war === ball.owner && e.friend))))) {
        // Another game's ball, which is that game's to judge, or one that has gone into a friend.
        this.markHull(struck, ball);
        this.sound.play(ball.charge.sound, { x: ball.x, y: ball.y, z: ball.z });
        this.particles?.create("blast", ball.x, ball.y, ball.z);
      } else if (struck) {
        this.markHull(struck, ball);
        const { serious } = struck.hit(ball.owner.gun, ball.charge, Math.random, ball.owner.perks);
        const ours = this.enemies.some((e) => e.war === struck && e.friend); // GetCompanionNumber, before she can turn
        this.provoked(struck, ball.owner);
        this.sound.play(ball.charge.sound, { x: ball.x, y: ball.y, z: ball.z });
        this.particles?.create("blast", ball.x, ball.y, ball.z);
        if (serious) this.seriousBoom(ball.x, ball.y, ball.z);
        if (serious && struck === flagship) this.showMessage("A serious hit!");
        if (struck.inflame(ball.x, ball.y, ball.z, ball.charge)) {
          this.sound.play("ship_onfire", { x: ball.x, y: ball.y, z: ball.z });
          if (struck === flagship) this.showMessage("Fire aboard!");
        }
        // Ship_HullHitEvent: 20 for a hit and 150 for a serious one.
        if (ball.owner === flagship && !ours) {
          this.shops?.addExperience(serious ? 150 : 20);
          this.levelUp();
        }
        const lost = struck.sinking ? this.enemies.find((e) => e.war === struck) : null;
        if (lost) lost.shotDown = true; // KILL_BY_BALL
        if (struck.sinking && struck !== flagship) {
          this.sound.play("ship_sink", { x: ball.x, y: ball.y, z: ball.z });
          const sunk = this.enemies.find((e) => e.war === struck);
          if (sunk && ball.owner === flagship) {
            this.shops?.sank(sunk.captain); // ShipDead pays in experience. There is no gold in a sunk ship.
            this.levelUp();
          }
        }
      } else {
        const rig = ships.find((s) => s !== ball.owner && !s.sinking && s !== ball.holed && s.inRigging(ball.x, ball.y, ball.z));
        if (rig) {
          ball.holed = rig;
          if (!shot.shown && !spared.has(rig)) rig.sailHit(ball.charge, ball.owner.perks);
          const holed = rig === flagship ? this.shipModel : this.enemies.find((e) => e.war === rig)?.model;
          holed?.sailStruck(ball.x, ball.y, ball.z);
          this.sound.play("sail_damage", { x: ball.x, y: ball.y, z: ball.z });
        }
        if (ball.y > (sea?.waves.sample(ball.x, ball.z).y ?? 0)) return true;
        this.sound.play("ball_splash", { x: ball.x, y: 0, z: ball.z });
        this.splashes?.add(ball.x, ball.z);
      }
      this.level.remove(mesh);
      return false;
    });

    const flying = new Set(this.shots.map((s) => s.trail));
    for (const trail of this.trails) {
      if (flying.has(trail)) continue;
      trail.stop();
      this.trails.delete(trail);
    }
    this.updateExplosions(dt);
    this.updateFloating(dt, seaAt);
    this.particles?.update(dt);

    for (const ship of ships) {
      if (ship.sinking || abroad.has(ship)) continue;
      ship.burn(dt);
      if (!ship.sinking || ship === flagship) continue;
      this.sound.play("ship_sink", { x: ship.helm.x, y: 0, z: ship.helm.z });
      const sunk = this.enemies.find((e) => e.war === ship);
      if (sunk) sunk.shotDown = true; // Ship_FireDamage is KILL_BY_BALL too
      if (sunk?.hostile) {
        this.shops?.sank(sunk.captain); // KILL_BY_BALL: the fire counts as the player's shot, if she was the player's to fight
        this.levelUp();
      }
    }
    this.fireEffects?.update(dt, ships.flatMap((s) => s.burning()).map((b) => ({ ...b, y: b.y + this.shipY })));

    const gone = this.enemies.filter((e) => e.sunk > SINK_SECONDS);
    if (gone.length) {
      for (const e of gone) this.level.remove(e.model.group);
      this.enemies = this.enemies.filter((e) => e.sunk <= SINK_SECONDS);
    }
    if (flagship.sinking) return this.playerShipLost(dt);
    // SHIP_WAR and SHIP_SAIL. Slipping away from a fleet is no victory, but it does end the fight.
    const fighting = this.enemyClose;
    if (!fighting && this.alarmedAtSea) {
      this.alarmedAtSea = false;
      if (!this.enemies.some((e) => e.hostile && !e.war.sinking)) this.showMessage("Victory!");
      this.sound.setMusic(this.peacefulMusic);
    } else if (fighting && !this.alarmedAtSea) {
      this.alarmedAtSea = true;
      this.sound.setMusic("music_sea_battle");
    }
  }

  /** ShipDead for the main character: she settles, and fifteen seconds on the game is over. */
  private playerShipLost(dt: number): void {
    if (!this.shipLost) {
      this.shipLost = SHIP_DEATH_SECONDS;
      this.showMessage("Your ship is going down!");
      this.sound.setMusic("music_ship_dead");
    }
    this.shipLost = Math.max(1e-6, this.shipLost - dt);
    this.shipY -= dt * 0.35; // aSink.Speed.y
    this.shipRoll += dt * 0.017;
    this.shipPitch += dt * 0.012;
    if (this.shipLost > 1e-6 || this.over || this.loading) return;
    if (this.coop?.company) void this.washedAshore().catch((e) => this.onError?.(e));
    else this.endGame("sea");
  }

  /**
   * GameOver: the story stops, the movie plays, and the main menu comes up with Resume and Save off.
   * `over` stays up until a new game or a load, and holds everything still behind the menu.
   */
  endGame(kind: string): void {
    this.over = true;
    this.down = false;
    this.respawn = Infinity;
    this.status.dialog = null;
    this.status.prompt = null;
    if (this.shops?.ui.open) this.shops.ui.close();
    // The story's own end: the quest shows its films (the ending, the credits) and then calls for the main menu.
    if (kind.toLowerCase() === "finish") return void this.coop?.finale();
    const movies = GAME_OVER_MOVIES[kind.toLowerCase()];
    const finish = () => this.onGameOver?.();
    if (!movies || !this.onVideo) return finish();
    this.sound.setMusic(null);
    this.onVideo(movies[Math.floor(Math.random() * movies.length)], finish);
  }

  /** Set by the page, which puts the menu up. */
  onGameOver: (() => void) | null = null;
  /** GameOver has run. */
  over = false;
  /** One of the page's own menus is up, which stops the sea and the map as the game's do. */
  held = false;
  private lastAttack = 0;
  /** Seconds until the game ends with the player's ship. */
  private shipLost = 0;

  /** Ship_FireAction, when the player's ball strikes someone not yet at war with them. */
  private provoked(struck: Warship, by: Warship): void {
    const enemy = this.enemies.find((e) => e.war === struck);
    if (!enemy || by !== this.flagship) return;
    if (enemy.friend) return this.companionHit(enemy);
    if (enemy.hostile) return this.fireAction(enemy);
    this.shops?.fireAtFriend(enemy.captain, !!this.seaIsland);
    for (const e of this.enemies) if (e === enemy || (e.group && e.group === enemy.group)) this.turnHostile(e);
    this.fireAction(enemy);
    this.showMessage(`${enemy.captain.get("Ship.Name") || "She"} returns fire!`);
  }

  /** Every hit by the player makes the group weigh the fight again, once a second at most. */
  private fireAction({ group, friend }: SeaEnemy): void {
    if (!group || friend || !this.shops) return;
    if (performance.now() - this.lastAttack < 1000) return;
    this.lastAttack = performance.now();
    this.countHulls();
    this.shops.attackGroup(group);
  }

  /**
   * Ship_FireAction for a companion the player has hit: it costs reputation, and one marked CompanionEnemyEnable
   * (Virgile Boon, on his quest) leaves the squadron as SeaAI_SetCompanionEnemy has it, to fight the player.
   */
  private companionHit(enemy: SeaEnemy): void {
    const group = this.shops?.fireAtCompanion(enemy.captain);
    if (!group) return;
    enemy.friend = false;
    enemy.group = group;
    this.turnHostile(enemy);
    this.showMessage(`${enemy.captain.get("Ship.Name") || "She"} turns on you!`);
  }

  /** Ship_CheckSituation's AITASK_BRANDER, and Ship_BranderDetonate ten seconds after she comes within reach. */
  private updateBrander(ship: SeaEnemy, dt: number): void {
    const { war, brander } = ship;
    const { flagship } = this;
    if (!brander || !flagship) return;
    const { x, z } = war.helm;
    if (brander.fuse === null) {
      const prey = brander.target.war;
      if (war.sinking || prey.sinking) return void (ship.brander = undefined); // nothing left to burn: back to the line
      if (Math.hypot(prey.helm.x - x, prey.helm.z - z) >= branderDistance(prey.type)) return;
      brander.fuse = BRANDER_FUSE;
      const places = Math.floor(war.firePlaces.length / 3);
      brander.sparks = Array.from({ length: places }, (_, place) => ({ at: Math.random() * BRANDER_FUSE, place }));
      return;
    }
    brander.fuse -= dt;
    for (const spark of brander.sparks.filter((s) => s.at >= brander.fuse!)) {
      war.fires.push({ place: spark.place, next: Math.random(), left: 30 });
      this.sound.play("ship_onfire", { x, y: 0, z });
    }
    brander.sparks = brander.sparks.filter((s) => s.at < brander.fuse!);
    if (brander.fuse > 0) return;
    ship.brander = undefined;
    ship.blownUp = true;
    for (const hurt of detonate(war, [flagship, ...this.enemies.map((e) => e.war)])) {
      if (!hurt.sinking) continue;
      this.sound.play("ship_sink", { x: hurt.helm.x, y: 0, z: hurt.helm.z });
      const lost = this.enemies.find((e) => e.war === hurt);
      if (lost) lost.shotDown = true; // KILL_BY_SPY blows up as KILL_BY_BALL does
    }
  }

  /** Ship_Serious_Boom. Its CreateBlast does nothing: no DLL of the shipped game has a "blast". */
  private seriousBoom(x: number, y: number, z: number): void {
    this.particles?.create("blast_inv", x, y, z);
    this.sound.play("ship_explosion", { x, y, z });
  }

  /** Explosions somewhere along her deck, `count` of them. */
  private deckBooms(war: Warship, count: number): void {
    const { helm, type } = war;
    const enemy = this.enemies.find((e) => e.war === war);
    const height = enemy ? enemy.model.group.position.y : this.shipY;
    for (let i = 0; i < count; i++) {
      const across = (Math.random() - 0.5) * type.beam * 2;
      const along = (Math.random() - 0.5) * type.length * 2;
      const x = helm.x + across * Math.cos(helm.yaw) + along * Math.sin(helm.yaw);
      const z = helm.z - across * Math.sin(helm.yaw) + along * Math.cos(helm.yaw);
      const y = 1 + height + Math.random() * 3;
      this.seriousBoom(x, y, z);
      this.particles?.create("blast", x, y, z);
    }
  }

  /** Ship_Detonate: two to six explosions at once by her class, and smaller ones after. */
  private detonateShip(war: Warship): void {
    this.deckBooms(war, Math.trunc(bring2Range(6, 2, 1, 7, war.type.rating ?? 7)) + Math.floor(Math.random() * 3));
    this.exploding.set(war, 0.6 + Math.random());
  }

  /** Ship_DetonateSmall: again and again until she is three metres under. */
  private updateExplosions(dt: number): void {
    for (const [war, left] of this.exploding) {
      const ship = this.enemies.find((e) => e.war === war);
      if (left > dt) {
        this.exploding.set(war, left - dt);
        continue;
      }
      if (ship && ship.model.group.position.y > -3) this.exploding.set(war, 0.2 + (war.type.rating ?? 6) * 0.3 + Math.random() * 0.9);
      else this.exploding.delete(war);
      if (ship) this.deckBooms(war, 1 + Math.floor(Math.random() * 2));
    }
  }

  /** AISeaGoods_ShipDead: some of what she carried comes up round her. */
  private spillCargo({ captain, war }: SeaEnemy): void {
    const { shops, level } = this;
    if (!shops) return;
    for (const good of dropCargo(shops.cargoOf(captain), (id) => shops.floatingKind(id), war.helm)) {
      const entry = { good, mesh: null as THREE.Object3D | null };
      this.floating.push(entry);
      void loadStaticModel(`RESOURCE/MODELS/SwimGoods/${good.model}`, "", "", this.lighting, "lit").then((model) => {
        if (!model || !this.floating.includes(entry) || this.level !== level) return;
        entry.mesh = model.group;
        level.add(model.group);
      });
    }
  }

  /** AISeaGoods::Execute: riding the swell, picked up by any ship that comes within half her length, or going under. */
  private updateFloating(dt: number, sea: (x: number, z: number) => number): void {
    if (!this.floating.length) return;
    this.pickupClock -= dt;
    const look = this.pickupClock <= 0;
    if (look) this.pickupClock = PICKUP_CHECK_SECONDS;
    const { flagship, shops } = this;
    const { player } = this.session;
    this.floating = this.floating.filter(({ good, mesh }) => {
      good.time -= dt;
      const depth = goodDepth(good.time);
      const y = sea(good.x, good.z) - (depth ?? 0);
      let taken = depth === null;
      if (!taken && good.time > 0 && look && flagship && shops) {
        const near = (war: Warship) => !war.sinking && Math.hypot(war.helm.x - good.x, y, war.helm.z - good.z) < war.type.length;
        const other = this.enemies.find((e) => near(e.war));
        if (near(flagship)) this.showMessage(shops.takeFloating(player, good.good, good.packs));
        else if (other) shops.takeFloating(other.captain, good.good, good.packs);
        taken = near(flagship) || !!other;
      }
      if (taken && mesh) this.level.remove(mesh);
      else mesh?.position.set(good.x, y, good.z);
      return !taken;
    });
  }

  private turnHostile(enemy: SeaEnemy): void {
    enemy.hostile = true;
    this.relations.clear();
  }

  private hullAt(helm: Helm, width: number): HullAt {
    return { x: helm.x, z: helm.z, yaw: helm.yaw, speed: helm.speed, width };
  }

  /** Ship_CheckMainCharacter: which enemy can be boarded, and whether they would rather board the player. */
  private updateAbordage(dt: number): void {
    const { helm, shops } = this;
    this.boardable = null;
    if (!helm || !shops || this.stormy) return; // disable any abordage if storm
    const { player } = this.session;
    const grappling = shops.tmpSkill(player, "Grappling");
    const ours = this.hullAt(helm, this.flagWidth);
    let best = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.war.sinking || !enemy.hostile || !shops.canBeBoarded(enemy.captain)) continue;
      const theirs = this.hullAt(enemy.war.helm, enemy.width);
      const distance = Math.hypot(ours.x - theirs.x, ours.z - theirs.z);
      if (distance < best && canBoard(ours, theirs, grappling, this.grapplingReach())) {
        best = distance;
        this.boardable = enemy;
      }
    }
    this.abordageClock -= dt;
    if (this.abordageClock > 0) return;
    this.abordageClock = ABORDAGE_CHECK_SECONDS;
    const target = this.boardable;
    if (!target || target.boarded) return;
    const fencing = shops.tmpSkill(player, "Fencing");
    const crew = (o: Obj) => toNumber(o.get("Ship.Crew.Quantity"));
    const pirate = toNumber(target.captain.get("nation")) === PIRATE;
    if (enemyWantsBoarding(fencing, crew(player), crew(target.captain), pirate)) void this.startBoarding(target, false).catch((e) => this.onError?.(e));
  }

  /** Abordage_ReloadEndFade and LAi_StartBoarding. */
  private async startBoarding(target: SeaEnemy, weAttack: boolean): Promise<void> {
    const { flagship, helm, shops } = this;
    if (!flagship || !helm || !shops) return;
    if (target.boarded && this.coop) return this.coop.joinDeck(target.boarded.by);
    this.loading = true;
    const { player } = this.session;
    const { captain, war } = target;
    if (!target.fort) {
      const damage = grappleDamage(war.hp, flagship.hp);
      war.hp = afterGrapple(war.hp, damage, shops.tmpSkill(captain, "Sneak"));
      flagship.hp = afterGrapple(flagship.hp, damage, shops.tmpSkill(player, "Sneak"));
      this.saveShip(war, captain);
    }
    this.saveShip(flagship, player);

    // The fight is on the deck of whoever was boarded. LOCINITBRD_DEFAULTLOCATION if it has none of its own.
    const wanted = shops.deckOf(weAttack ? captain : player);
    const deck = this.table.get(wanted.toLowerCase()) ?? this.table.get(target.fort ? "fort default deck" : "ship default deck");
    if (!deck) {
      this.loading = false;
      return;
    }
    let decks = 1;
    for (let d = deck; decks < MAX_DECKS; decks++) {
      const next = this.table.get((d.attrs.str("boarding.nextdeck") ?? "").toLowerCase());
      if (!next) break;
      d = next;
    }
    const morale = (o: Obj) => Number(o.get("Ship.Crew.Morale")) || 45;
    const fightLevel = (o: Obj) => Math.min(1, Math.max(0, Number(o.get("skill.Fencing")) / 10 || 0));
    this.boarding = new Boarding(
      deck.id,
      decks,
      toNumber(player.get("Ship.Crew.Quantity")),
      toNumber(captain.get("Ship.Crew.Quantity")) + 1,
      playerSideHp(this.fighter.maxHp, morale(player)),
      enemySideHp(LAI_DEFAULT_HP, morale(captain)),
      toNumber(captain.get("rank")),
      fightLevel(captain),
      fightLevel(player),
      this.officerSheets().length,
    );
    this.officersFrom = this.officerSheets().map((sheet) => {
      sheet.set("chr_ai.hp", sheet.get("chr_ai.hp_max")); // LAi_SetCurHPMax
      return { sheet, location: sheet.get("location"), group: sheet.get("location.group"), locator: sheet.get("location.locator") };
    });
    this.prize = {
      fort: target.fort,
      captain,
      x: war.helm.x,
      z: war.helm.z,
      yaw: war.helm.yaw,
      island: this.seaIsland,
      from: { x: helm.x, z: helm.z, yaw: helm.yaw, originX: this.seaOrigin.x, originZ: this.seaOrigin.z },
    };
    this.coop?.boards(target, this.boarding);
    this.alarmedAtSea = false;
    this.boardable = null;
    this.fighter.hp = this.fighter.maxHp; // LAi_SetCurHPMax
    await this.boardDeck(deck.id);
  }

  /** GetOfficersIndex, 1 to 3: who fights beside the player. */
  private officerSheets(): Obj[] {
    const { player, characters } = this.session;
    return [1, 2, 3].flatMap((i) => {
      const index = toNumber(player.get(`Fellows.Passengers.Officers.id${i}`) || -1);
      return (index > 0 && characters[index]) || [];
    });
  }

  /** boarding_adr: where the officers were before the fight, to go back to. */
  private officersFrom: { sheet: Obj; location: string; group: string; locator: string }[] = [];

  /** LAi_LoadLocation: the player at loc0 with blade out, then LAi_SetBoardingActors. */
  async boardDeck(deck: string): Promise<void> {
    const { boarding, shops, prize } = this;
    if (!boarding || !shops || !prize) return;
    const joins = !!this.coop && boarding.by !== this.coop.link.id;
    await this.enter(deck, "rld", joins ? `loc${1 + (this.coop!.link.id % 3)}` : "loc0");
    this.loading = true;
    if (!this.player.fighting) this.toggleFight();
    // LAi_LoadLocation: the officers have the first of the crew's places.
    const mates = this.people.filter((p) => p.sheet && this.officerSheets().includes(p.sheet));
    for (const mate of mates) mate.side = CREW;
    this.session.vm.entry("LAi_group_FightGroups", ["player", "brdenemy", 0]);
    if (this.coop?.guest) {
      boarding.canLeave = false;
      boarding.reloadIn = -1;
      boarding.waiting = true; // the fighters are on their way from the game that runs this deck
      this.loading = false;
      return;
    }
    const officers = mates.length;
    const { allies, enemies } = boarding.muster(officers);
    const { player } = this.session;
    const crew = Array.from({ length: allies }, (_, i) =>
      this.boarder(CREW, player, `loc${officers + i + 1}`, allyHp(boarding.ourHp), toNumber(player.get("rank")) - 1),
    );
    const foes = Array.from({ length: Math.min(DECK_CREW, enemies) }, (_, i) =>
      this.boarder(BOARDERS, prize.captain, `aloc${i}`, enemyHp(boarding.enemyHpBase), boarding.enemyRank),
    );
    const people = await Promise.all([...crew, ...foes]);
    for (const person of people) {
      if (!person) continue;
      this.people.push(person);
      this.bindPerson(person);
    }
    this.loading = false;
  }

  /** One fighter from LAi_SetBoardingActors: a sailor of the captain's nation, blade in hand. */
  async boarder(side: number, captain: Obj, locator: string, hp: number, rank: number, as?: string): Promise<Person | null> {
    const { shops, mesh } = this;
    const model = as ?? shops?.boardingModel(captain);
    const spot = this.findLocator("rld", locator);
    if (!shops || !mesh || !model || !spot) return null;
    const character = await Character.load(model, "man", this.lighting);
    if (!character) return null;
    const m = spot.matrix;
    const r = equipRank(rank);
    const blade = r > 0 ? shops.bladeFor(r) : "blade1";
    await character.equip("blade", blade, "Saber_hand", this.lighting);
    const yaw = Math.atan2(m[8], m[10]);
    const walker = new Walker(mesh, { x: m[12], y: m[13], z: m[14] }, yaw, [], () => this.aiRandom(), CITIZEN_PACE);
    character.animator.play("fight stand_1");
    const fighter = makeFighter(hp, hp, adjustedFencing(this.fighter.fencing));
    fighter.blade = shops.bladeStats(blade) ?? fighter.blade;
    const def: PersonDef = {
      id: `boarder_${locator}`,
      name: "",
      model,
      animation: "man",
      location: this.location?.id ?? "",
      group: "rld",
      locator,
      type: "Warrior",
      blade,
      gun: null,
      loginFrom: 0,
      loginTo: 24,
      hp,
      maxHp: hp,
      fencing: fighter.fencing,
      attrs: new Map(),
    };
    return {
      def,
      side,
      foe: null,
      character,
      walker,
      pos: walker.pos,
      yaw,
      phase: 0,
      owed: 0,
      gotos: [],
      idle: "idle_1",
      fighter,
      armed: true,
      hostile: true,
      syncedHp: NaN,
      address: "",
      dead: false,
      acting: false,
      cooldown: 0,
      blockTime: 0,
      bladeOut: true,
      sheet: null,
    };
  }

  /** Someone on the scripts' sheet as the groups know them, if they are here. */
  private memberOf(sheet: Obj): object | null {
    return sheet === this.session.player ? this.me : (this.people.find((p) => p.sheet === sheet) ?? null);
  }

  /** IsSetBalde: wears a blade, drawn or not. Monkeys fight without. */
  private hasBlade(person: Person): boolean {
    return person.armed || !!person.sheet?.get("equip.blade") || this.typeOf(person) === "monkey";
  }

  /** chr_ai.type: what someone does with their day, and whether they fight. */
  private typeOf(person: Person): string {
    return (person.sheet?.get("chr_ai.type") || person.def.type).toLowerCase();
  }

  /** What the groups see of the place. */
  private readonly groupsWorld: GroupsWorld<object> = {
    all: () => [this.me, ...this.people, ...(this.coop?.avatars.values() ?? [])],
    groupOf: (who) => {
      if (who === this.me) return "player";
      const { side, sheet, remote } = who as Person;
      if (remote) return "player";
      if (side) return side === CREW ? "player" : "brdenemy";
      return sheet?.get("chr_ai.group") ?? "";
    },
    dead: (who) => (who === this.me ? this.respawn > 0 : (who as Person).dead),
    armed: (who) => (who === this.me ? !!this.session.player.get("equip.blade") : (who as Person).remote !== undefined || this.hasBlade(who as Person)),
    pos: (who) => (who === this.me ? this.player.pos : (who as Person).pos),
    yaw: (who) => (who === this.me ? this.player.bodyYaw : (who as Person).yaw),
    height: CHARACTER_HEIGHT,
    sees: (who, other) => {
      const [from, to] = [this.groupsWorld.pos(who), this.groupsWorld.pos(other)];
      return this.clearBetween(from, to);
    },
    fighting: (who) => {
      if (who === this.me) return null;
      const { hostile, afraid, foe } = who as Person;
      return hostile && !afraid ? (foe ?? this.me) : null;
    },
  };

  /**
   * LAi_type_*_CharacterUpdate: the enemy someone fights or fears now. Guards, soldiers and officers go by the enemies
   * they know of. Townspeople mind only one who comes near: a citizen with a blade fights, the rest are afraid.
   */
  private enemyFor(person: Person, dt: number): object | null {
    const { groups } = this;
    const type = this.typeOf(person);
    const at = person.hostile ? (person.foe ?? this.me) : null;
    if (person.side || FIGHTERS.has(type)) {
      person.afraid = false;
      if (this.isOfficer(person)) return this.officerEnemy(person, at);
      const tired = type === "guardian" && (person.pickIn = (person.pickIn ?? 0) - dt) <= 0;
      if (at && !tired && groups.isTarget(person, at)) return at;
      const next = groups.target(person);
      if (next && next !== at) person.pickIn = 8 + Math.floor(Math.random() * 13);
      return next;
    }
    const reach = TIMID[type];
    if (!reach) return null;
    const armed = type === "citizen" && this.hasBlade(person);
    if (armed && at && groups.isTarget(person, at)) return at;
    if ((this.frameIndex + person.phase) % 4) return at;
    if (person.fright && at && !person.fright.over && !this.groupsWorld.dead(at)) return at;
    // Once afraid they are so until the enemy is a little farther off. A citizen's fright ends by itself (LAi_afraid.c).
    const near = groups.nearEnemy(person, at && !armed ? reach.leave : reach.come, !at);
    person.afraid = !armed;
    return near;
  }

  /**
   * LAi_type_officer: with a foe they stay until it is lost, or it runs and the player is far. Without, and near the
   * player, they take one of their own or of the player's enemies, if it is near them both.
   */
  private officerEnemy(person: Person, at: object | null): object | null {
    const { groups, groupsWorld: world } = this;
    const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    const { pos } = this.player;
    const away = gap(person.pos, pos);
    if (at && !world.dead(at) && groups.isEnemy(person, at)) {
      if (gap(person.pos, world.pos(at)) <= FIGHT_REACH || away <= OFFICER_LEASH) return at;
      return null;
    }
    if (away >= OFFICER_SEEK_RANGE) return null;
    for (const next of [groups.target(person), groups.target(this.me)]) {
      if (next && gap(world.pos(next), pos) < OFFICER_FIGHT_RANGE && gap(world.pos(next), person.pos) < OFFICER_FIGHT_RANGE) return next;
    }
    return null;
  }

  /** On their feet, in a chair or on the ground, by the pose they have. */
  private rest(person: Person): void {
    person.character.animator.rest(POSES.get(person.idle) ?? [person.idle]);
  }

  private playClip(person: Person): void {
    const { clip } = person;
    if (!clip || clip.started) return;
    clip.started = true;
    if (!person.character.animator.play(clip.name, { loop: clip.loop, restart: true })) person.clip = null;
  }

  /** What they do by their type, which a quest may change under them. */
  private habitOf(person: Person): Habit | null {
    const type = this.typeOf(person);
    if (person.habit?.type === type) return person.habit;
    person.habit?.interrupt();
    person.clip = null;
    if (!Habit.has(type) || isLying(person) || (type === "sit" && person.walker)) return (person.habit = null);
    if (person.walker) {
      const pose = TRADE_POSE[type] ?? STAND[0];
      person.idle = person.character.animator.has(pose) ? pose : STAND[0];
    }
    return (person.habit = new Habit(type, this.bodyOf(person), person.yaw));
  }

  /** The rand of what people do for themselves. Citizens' walks have their own, which the comparison with the original seeds. */
  habitRoll = (max: number) => Math.floor(Math.random() * (max + 1));

  private bodyOf(person: Person): Body {
    const kept = new Map<string, number>();
    const { sheet } = person;
    const spot = (group: string, locator: string) => {
      const m = this.findLocator(group, locator)?.matrix;
      return m && { x: m[12], y: m[13], z: m[14], yaw: Math.atan2(m[8], m[10]) };
    };
    return {
      roll: (max) => this.habitRoll(max),
      woman: sheet?.get("sex") === "woman",
      pos: () => person.pos,
      near: (radius, visible) => {
        const all = [this.me as object, ...this.people].flatMap((who) => {
          if (who === person || this.groupsWorld.dead(who)) return [];
          const at = this.groupsWorld.pos(who);
          const distance = Math.hypot(at.x - person.pos.x, at.y - person.pos.y, at.z - person.pos.z);
          if (distance > radius || (visible && !this.sees(person, at))) return [];
          const me = who === this.me;
          const other = me ? null : (who as Person);
          return [{
            type: other ? this.typeOf(other) : "player",
            pos: at,
            distance,
            me,
            fighting: other ? other.bladeOut : this.player.fighting,
            habit: other && !other.hostile && !(other.sheet && this.orders.has(other.sheet)) ? other.habit ?? null : null,
          }];
        });
        return all.sort((a, b) => a.distance - b.distance);
      },
      spot,
      spots: (group) => this.locators.filter((l) => l.groupName.toLowerCase() === group).map((l) => l.name),
      walk: (to) => {
        const { walker } = person;
        const mesh = this.mesh;
        if (!walker || !mesh) return false;
        return walker.goTo(mesh.findNode(to).node >= 0 ? to : mesh.nearestPoint(to), WALK_SPEED);
      },
      walking: () => !!person.walker?.walking,
      halt: () => {
        if (person.walker) person.walker.walking = false;
      },
      teleport: (to) => {
        person.walker?.teleport(to);
        if (person.walker) person.pos = person.walker.pos;
      },
      play: (clip, loop) => {
        person.clip = clip ? { name: clip, loop } : null;
      },
      played: () => !person.clip || (!!person.clip.started && person.character.animator.finished),
      say: (sound) => this.sound.play(sound, person.pos),
      threatened: () => !!this.groups.nearEnemy(person, 5),
      sneak: () => toNumber(this.session.player.get("skill.Sneak") || 0),
      // DialogMain, with LAi_type_player_CanDialog: not over another conversation, and not with a weapon drawn.
      addressPlayer: () => {
        const busy = this.status.dialog || this.speaker || this.talkStarting || this.shops?.ui.open || this.shopOpening || this.loading ||
          this.inScene || this.boarding || this.player.fighting || this.respawn > 0 || this.afterTalk || this.orders.has(this.session.player);
        if (busy || !this.canTalkTo(person) || this.shunsTalk(person)) return false;
        void this.talk(person);
        return true;
      },
      stroll: () => person.walker?.stroll(),
      get: (name) => (sheet ? toNumber(sheet.get(`chr_ai.type.${name}`) || 0) : kept.get(name) ?? 0),
      set: (name, value) => void (sheet ? sheet.set(`chr_ai.type.${name}`, value) : kept.set(name, value)),
    };
  }

  /** LAi_group_Init, at every load. What was made of the groups since is kept over it (LoadDataRelations). */
  private initGroups(): void {
    this.groups.renew();
    this.session.vm.entry("LAi_group_Init");
  }

  /** LocAi_Init, the first time ashore after the sea or the map: the player and the officers are whole again. */
  private restoreAshore(): void {
    const { vm } = this.session;
    if (!this.boarding && toNumber(vm.globals.get("lai_restorestates") ?? 0)) {
      this.fighter.hp = this.fighter.maxHp;
      for (const sheet of this.officerSheets()) sheet.set("chr_ai.hp", sheet.get("chr_ai.hp_max"));
    }
    vm.globals.set("lai_restorestates", 0);
  }

  private isOfficer(person: Person): boolean {
    return this.typeOf(person) === "officer" && this.groupsWorld.groupOf(person).toLowerCase() === "player";
  }

  /** An officer with no fight on hand, out of reach of the player: runs to them. True when that was all this frame. */
  private followPlayer(person: Person, dt: number): boolean {
    const { pos } = this.player;
    const distance = Math.hypot(pos.x - person.pos.x, pos.y - person.pos.y, pos.z - person.pos.z);
    if (distance < OFFICER_SEEK_RANGE) return false;
    const { walker } = person;
    if (!walker) return false;
    person.foe = null;
    walker.chase(pos, RUN_SPEED, dt);
    person.yaw = walker.yaw;
    person.character.animator.play("run");
    return true;
  }

  /** At a foe: after them, and at them. */
  private fightEnemy(person: Person, enemy: object, dt: number): void {
    const at = this.groupsWorld.pos(enemy);
    // Height counts: someone a storey up is not within reach however near they are on the plan.
    const distance = Math.hypot(at.x - person.pos.x, at.y - person.pos.y, at.z - person.pos.z);
    // For the side-by-side test: where each fighter is and whom she is after, every two seconds.
    person.traceAt = (person.traceAt ?? 0) - dt;
    if (person.traceAt <= 0 && person.sheet) {
      person.traceAt = 2;
      sbsTrace(`fight: ${person.sheet.get("id")} group ${person.sheet.get("chr_ai.group")} at ${person.pos.x.toFixed(1)},${person.pos.y.toFixed(1)},${person.pos.z.toFixed(1)} -> ${person.foe?.sheet?.get("id") ?? "the player"} ${distance.toFixed(1)} m`);
    }
    person.hostile = true;
    this.fightPlayer(person, distance, dt, at);
  }

  private updateBoarder(person: Person, dt: number): void {
    const enemy = this.enemyFor(person, dt);
    if (!enemy && this.isOfficer(person) && this.followPlayer(person, dt)) return;
    person.foe = enemy && enemy !== this.me ? (enemy as Person) : null;
    if (enemy) {
      this.fightEnemy(person, enemy, dt);
      return;
    }
    if (person.hostile) this.calmDown(person);
    const { walker } = person;
    const animator = person.character.animator;
    if (person.acting) {
      if (!animator.finished) return;
      person.acting = false;
    }
    walker?.update(dt, false);
    if (walker) person.yaw = walker.yaw;
    if (walker?.walking) animator.play("run");
    else this.rest(person);
  }

  /** LAi_BoardingGroupKill and LAi_EnableReload: five seconds after the last enemy here falls. */
  private updateBoarding(dt: number): void {
    const { boarding } = this;
    if (!boarding || this.respawn > 0) return;
    if (boarding.canLeave) return; // Log_SetActiveAction("Reload")
    if (boarding.waiting && !this.people.some((p) => p.side === BOARDERS)) return;
    boarding.waiting = false;
    if (this.people.some((p) => p.side === BOARDERS && !p.dead)) return;
    if (boarding.reloadIn < 0) boarding.reloadIn = ENABLE_RELOAD_SECONDS;
    boarding.reloadIn -= dt;
    if (boarding.reloadIn > 0) return;
    boarding.canLeave = true;
    if (this.player.fighting) this.toggleFight();
    boarding.ourCrew += this.people.filter((p) => !p.dead && (p.side === CREW || (p.sheet && this.officerSheets().includes(p.sheet)))).length;
  }

  private nextDeck(location: LocationDef | null): LocationDef | undefined {
    return this.table.get((location?.attrs.str("boarding.nextdeck") ?? "").toLowerCase());
  }

  /** LAi_ActivateReload and LAi_ReloadEndFade: on down the ship, or the end of the fight. */
  private async leaveDeck(): Promise<void> {
    const { boarding, shops, prize } = this;
    if (!boarding || !shops || !prize) return;
    if (this.coop && !this.coop.leadsDeck(boarding)) return this.showMessage("Whoever boarded her first leads the way.");
    const next = this.nextDeck(this.location);
    if (boarding.enemyCrew > 0 && next) {
      this.coop?.nextDeck(next.id, boarding);
      await this.boardDeck(next.id);
      return;
    }
    const { vm, player } = this.session;
    vm.entry("SetCrewQuantity", [player, boarding.finalCrew()]);
    vm.entry("SetCrewQuantity", [prize.captain, survivingEnemyCrew(boarding.enemyBaseCrew)]);
    this.coop?.deckWon(Math.trunc(boarding.experience));
    shops.addExperience(Math.trunc(boarding.experience));
    this.levelUp();
    for (const { sheet, location, group, locator } of this.officersFrom) sheet.set("location", location).set("location.group", group).set("location.locator", locator);
    this.officersFrom = [];
    this.boarding = null;
    this.ransacking = true;
    this.shopOpening = true;
    try {
      if (prize.fort) await shops.openFortCapture(prize.captain); // LAi_ReloadEndFade's BRDLT_FORT
      else await shops.openRansack(prize.captain);
    } finally {
      this.shopOpening = false;
    }
  }

  /** Back to one's own ship from a deck, with nothing to show for it: a friend has the prize, or the fight was lost. */
  async backToShip(): Promise<void> {
    const { prize } = this;
    if (!prize) return;
    this.boarding = null;
    this.prize = null;
    if (this.player.fighting) this.toggleFight();
    await this.enterSea(prize.island, "", prize.from);
  }

  /** What a friend needs to come aboard as well. */
  get boardingNow(): { boarding: Boarding; prize: NonNullable<Game["prize"]>; deck: string } | null {
    const { boarding, prize, location } = this;
    return boarding && prize && !prize.fort && location ? { boarding, prize, deck: location.id } : null;
  }

  /** Onto the deck a friend is fighting on. */
  async boardWith(given: { boarding: Boarding; prize: NonNullable<Game["prize"]>; deck: string }): Promise<void> {
    if (this.loading || this.boarding) return;
    const { helm, seaOrigin, flagship } = this;
    if (flagship) this.saveShip(flagship, this.session.player);
    // Back to where one's ship lies: here, or by the friend's if one came from the map.
    const from = helm ? { x: helm.x, z: helm.z, yaw: helm.yaw, originX: seaOrigin.x, originZ: seaOrigin.z } : { ...given.prize.from, x: given.prize.from.x - 90, z: given.prize.from.z - 90 };
    this.boarding = Object.assign(Object.create(Boarding.prototype) as Boarding, given.boarding, { canLeave: false, reloadIn: -1 });
    this.prize = { ...given.prize, from };
    this.fighter.hp = this.fighter.maxHp;
    await this.boardDeck(given.deck);
  }

  /** AddCharacterExp's level up adds five hit points, which live on the fighter here. */
  levelUp(): void {
    const max = Number(this.session.player.get("chr_ai.hp_max"));
    if (max > this.fighter.maxHp) {
      this.fighter.hp += max - this.fighter.maxHp;
      this.fighter.maxHp = max;
    }
  }

  /** F2, the "Interface" control: the menu of character, ship and hold screens. */
  openSelectMenu(): void {
    const { shops } = this;
    if (!shops || this.loading || this.respawn > 0 || this.status.dialog || shops.ui.open || this.shopOpening) return;
    this.session.player.set("chr_ai.hp", this.fighter.hp).set("chr_ai.hp_max", this.fighter.maxHp);
    if (this.flagship) this.saveShip(this.flagship, this.session.player);
    shops.nextMenu = "i_selectmenu";
  }

  /** ILaunchAfterFrame: one screen hands over to the next as it closes. */
  private updateMenus(): void {
    const { shops } = this;
    if (!shops?.nextMenu || shops.ui.open || this.shopOpening) return;
    this.shopOpening = true;
    void shops
      .openMenuScreen(shops.nextMenu)
      .catch((e) => this.onError?.(e))
      .finally(() => (this.shopOpening = false));
  }

  /** Between the capture screens, as ProcessInterfaceControl chains them. */
  private updateRansack(): void {
    const { shops, prize } = this;
    if (!this.ransacking || !shops || !prize || shops.ui.open || this.shopOpening) return;
    if (prize.fort) {
      // RC_INTERFACE_FORTCAPTURE_EXIT: the fort is dead, the town is taken, and the player goes ashore.
      this.ransacking = false;
      this.prize = null;
      this.session.events?.run("ReloadAfterFortCapture");
      return;
    }
    if (shops.ransackDone) {
      this.ransacking = false;
      void this.returnToSea().catch((e) => this.onError?.(e));
      return;
    }
    this.shopOpening = true;
    void shops
      .nextRansackScreen(prize.captain)
      .catch((e) => this.onError?.(e))
      .finally(() => (this.shopOpening = false));
  }

  /** Return2SeaAfterAbordage: the same water, with the prize going down beside the ship. */
  private async returnToSea(): Promise<void> {
    const { prize, shops } = this;
    this.prize = null;
    if (!prize || !shops) return;

    const type = shops.classOf(prize.captain);
    await this.enterSea(prize.island, "", prize.from, type ? [{ type, x: prize.x, z: prize.z, yaw: prize.yaw, captain: prize.captain, sinking: true }] : []);
  }

  private playerFire(flagship: Warship): void {
    const shops = this.shops;
    if (!shops) return;
    const say = (message: string) => {
      if (!this.log.lines.some((line) => line.text === message)) this.showMessage(message);
    };
    if (SIDES.every((s) => !flagship.gunCount(s))) return say("This ship carries no guns.");
    // AIShipCameraController: the battery the camera looks over is the one that fires.
    const looking = flagship.bears(this.seaYaw);
    if (!looking) return say("No guns bear that way.");
    const { side } = looking;
    if (!flagship.ready(side)) return say("The guns on that side are still loading.");
    const count = flagship.gunCount(side);
    // The gunners lay on the nearest enemy in reach of that battery; with none, along the camera at full range.
    const range = maxRange(flagship.gun, flagship.shot);
    const { helm } = flagship;
    let turn = looking.turn;
    let distance = range;
    for (const { war, hostile } of this.enemies) {
      if (!hostile || war.sinking) continue;
      const away = Math.hypot(war.helm.x - helm.x, war.helm.z - helm.z);
      const at = flagship.bears(Math.atan2(war.helm.x - helm.x, war.helm.z - helm.z));
      if (at?.side !== side || away >= distance) continue;
      turn = at.turn;
      distance = away;
    }
    const { player } = this.session;
    if (shops.shotAboard(player, flagship.charge) < count) return this.showMessage(`Not enough ${this.convertString(flagship.charge.name)} in the hold.`);
    shops.spendShot(player, flagship.charge, count);
    this.launch(flagship.fire(side, distance, Math.random, turn));
  }

  /** Ship_CheckSituation: out of one shot she loads another, and with none left at all she runs, unless she is ours. */
  private checkSituation(enemy: SeaEnemy, dt: number): void {
    enemy.situation = (enemy.situation ?? Math.random() * 4) - dt;
    if (enemy.situation > 0) return;
    enemy.situation = 2 + Math.random() * 2;
    const { shops } = this;
    const { war, captain } = enemy;
    if (!shops) return;
    const charge = shops.enemyCharge(captain);
    if (!charge) {
      if (!enemy.friend && enemy.group) shops.orderShip(captain, "Runaway");
    } else if (charge.good !== war.charge.good) {
      shops.setCharge(captain, charge);
      war.changeCharge(charge);
    }
  }

  /** AIShipCannonController: a battery fires if there is a ball aboard for each of its guns. */
  private enemyFire({ war, captain }: SeaEnemy, shots: Shot[]): void {
    const { shops } = this;
    for (const { side, turn, distance, height } of shots) {
      const count = war.gunCount(side);
      if (!shops || shops.shotAboard(captain, war.charge) < count) continue;
      shops.spendShot(captain, war.charge, count);
      this.launch(war.fire(side, distance, Math.random, turn, height));
    }
  }

  /** The battle interface's charge icons: keys 1 to 4 at sea. */
  private changeCharge(index: number): void {
    const { shops, flagship } = this;
    const charge = shops?.charges[index];
    if (!shops || !flagship || !charge || charge.good === flagship.charge.good) return;
    shops.setCharge(this.session.player, charge);
    flagship.changeCharge(charge);
    this.showMessage(`Loading ${this.convertString(charge.name)}`);
  }

  /** What a fight did to a ship, back onto its sheet for the shipyard and the capture screens. */
  private saveShip(war: Warship, captain: Obj): void {
    captain.set("Ship.HP", war.hp).set("Ship.SP", war.sp).set("Ship.Crew.Quantity", war.crew);
  }

  /** shown: fired in another game, and only to be seen in this one. */
  launch(balls: Ball[], shown = false): void {
    if (!shown) this.coop?.fleet.shots(balls);
    for (const ball of balls) {
      const mesh = new THREE.Mesh(this.ballGeometry, this.ballMaterial);
      mesh.position.set(ball.x, ball.y, ball.z);
      this.level.add(mesh);
      // Ball_AddBall: smoke along the barrel. A bomb trails its own (AIBalls.Balls.Bombs.Particle).
      const flat = Math.cos(ball.angle);
      this.particles?.create("cancloud", ball.x, ball.y, ball.z, { x: Math.sin(ball.yaw) * flat, y: Math.sin(ball.angle), z: Math.cos(ball.yaw) * flat });
      const trail = ball.charge.name === "Bombs" ? this.particles?.create("bomb_smoke", ball.x, ball.y, ball.z) : undefined;
      if (trail) this.trails.add(trail);
      this.shots.push({ ball, mesh, trail, shown });
    }
    const first = balls[0];
    if (first) this.sound.play("cannon_fire", { x: first.x, y: first.y, z: first.z });
  }

  private updateMap(dt: number): void {
    const { mapShip, input } = this;
    if (!mapShip) return;
    const before = { x: mapShip.x, z: mapShip.z, yaw: mapShip.yaw };
    const touching = this.landInBox(mapShip);
    mapShip.step(dt, { forward: input.forward, back: input.backward, left: input.left, right: input.right });
    const land = this.landInBox(mapShip);
    // The port's own rule: a ship already touching land (she can be put out there from a port) may still
    // move along or off it, so only a move that puts more of her box on land is undone.
    if (land && (!touching || land.n > touching.n)) {
      mapShip.x = before.x;
      mapShip.z = before.z;
      mapShip.yaw = before.yaw;
      mapShip.strike(land.x, land.z);
    }
    this.mapView?.place(mapShip);
    updateTrack(mapShip, dt);
    this.mapWake?.set(trackStrip(mapShip, 1));
    this.coop?.chart.update(dt);
    this.mapSea?.update(dt);

    this.seaYaw += input.lookX * 0.01 * config.mouseSensitivity;
    // Never far enough up to see past the sea, which is all there is.
    this.seaPitch = Math.max(MAP_MIN_PITCH, Math.min(1.45, this.seaPitch + input.lookY * 0.01 * config.mouseSensitivity));
    input.lookX = 0;
    input.lookY = 0;
    input.jumpPressed = false;
    const cos = Math.cos(this.seaPitch);
    this.camera.position.set(
      mapShip.x - Math.sin(this.seaYaw) * cos * MAP_CAMERA_RADIUS,
      Math.sin(this.seaPitch) * MAP_CAMERA_RADIUS,
      -(mapShip.z - Math.cos(this.seaYaw) * cos * MAP_CAMERA_RADIUS),
    );
    this.camera.lookAt(mapShip.x, 0, -mapShip.z);
    this.player.pos.x = mapShip.x;
    this.player.pos.z = mapShip.z;
    this.mapIsland = islandAt(this.mapIslands, mapShip.x, mapShip.z);
    this.townLabelAlpha = fadeLocationLabels(this.townLabelAlpha, this.camera.position.y, this.mapLabelStyle.heightView, dt);
    this.iconFrame = (this.iconFrame + dt * this.mapLabelStyle.icon.fps) % this.mapLabelStyle.icon.frames;
    const { day, month, year, hour, minute } = this.mapDate;
    this.mapCounter?.update(day, month, year, hour + minute / 60);
    const today = this.mapDate.day;
    this.mapDate.advance(dt);
    this.pushDate();
    if (this.mapDate.day !== today) this.session.events?.post("NextDay", 0);
    this.updateEncounters(dt, mapShip);
    if (this.ambientClouds) {
      const { field, sprites } = this.ambientClouds;
      field.update(dt, this.camera.position.y);
      field.groups.forEach((group, i) => group.clouds.forEach((cloud, j) =>
        this.placeMapCloud(cloud, sprites[i][j], group.x, group.y, group.z)));
    }
    this.updateMapStorms(dt, mapShip);
    if (!this.mapShip) return;
    const target = this.mapMerchant
      ? this.mapMerchant.kind === "warring"
        ? "E  Join the battle"
        : "E  Intercept the merchant"
      : this.mapIsland
        ? `E  Sail into ${this.mapIsland.label}`
        : "E  Heave to in open sea";
    const friend = this.coop?.chart.near(mapShip.x, mapShip.z);
    this.status.prompt = friend ? `E  Join ${friend.name}${friend.battle ? "'s battle" : ""}` : target;
  }

  private updateMapStorms(dt: number, ship: MapShip): void {
    const fresh = this.stormGenerator.update(dt, this.storms.length, ship.x, ship.z);
    if (fresh) void this.addMapStorm(fresh);
    for (const entry of this.storms) {
      const { storm, clouds } = entry;
      const dx = ship.x - storm.x;
      const dz = ship.z - storm.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 0) {
        // WdmStorm::Update slowly turns toward the player, biased by their heading.
        const tx = dx / distance + Math.sin(ship.yaw) * 0.1;
        const tz = dz / distance + Math.cos(ship.yaw) * 0.1;
        const length = Math.hypot(tx, tz);
        const turn = Math.min(1, dt * 0.03);
        storm.dirX += (tx / length - storm.dirX) * turn;
        storm.dirZ += (tz / length - storm.dirZ) * turn;
        const direction = Math.hypot(storm.dirX, storm.dirZ);
        if (direction > 0) {
          storm.dirX /= direction;
          storm.dirZ /= direction;
        }
      }
      storm.x += storm.dirX * storm.speed * dt;
      storm.z += storm.dirZ * storm.speed * dt;
      storm.life -= dt;
      entry.fading ||= storm.life <= 0 || distance > STORM_KILL_DISTANCE || Math.abs(storm.x) > 800 || Math.abs(storm.z) > 800;
      entry.opacity = THREE.MathUtils.clamp(entry.opacity + dt * (entry.fading ? -0.3 : 0.1), 0, 1);
      const alpha = stormOpacity(this.camera.position.y, distance, entry.opacity);
      for (const { cloud, sprites } of clouds) {
        cloud.update(dt, alpha);
        this.placeMapCloud(cloud, sprites, storm.x, STORM_CLOUD_HEIGHT, storm.z);
      }
      if (Math.hypot(storm.x - ship.x, storm.z - ship.z) < STORM_RADIUS) {
        void this.leaveMap(this.mapIsland, [], true).catch((error: Error) => this.onError?.(error));
        return;
      }
    }
    this.storms = this.storms.filter((entry) => {
      if (!entry.fading || entry.opacity > 0) return true;
      for (const { sprites } of entry.clouds) for (const s of sprites) {
        this.level.remove(s);
        s.material.dispose();
      }
      return false;
    });
  }

  private async loadMapCloudFrames(): Promise<boolean> {
    if (!this.cloudFrames) {
      const map = await getTexture("clouds.tga", "WorldMap");
      if (!map) return false;
      this.cloudFrames = [0, 1, 2, 3].map((f) => {
        const t = map.clone();
        t.repeat.set(0.5, 0.5);
        t.offset.set((f % 2) * 0.5, 0.5 - Math.floor(f / 2) * 0.5);
        t.needsUpdate = true;
        return t;
      });
    }
    return true;
  }

  private makeMapCloud(cloud: WdmCloud): THREE.Sprite[] {
    return cloud.puffs.map((p) => {
      const material = new THREE.SpriteMaterial({ map: this.cloudFrames![p.frame], color: p.color, transparent: true, opacity: 0, fog: false, depthWrite: false });
      // WdmClouds takes RGB from the puff and multiplies its alpha by the atlas.
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "diffuseColor.a *= texture2D( map, vMapUv ).a;");
      };
      material.customProgramCacheKey = () => "wdmclouds";
      const sprite = new THREE.Sprite(material);
      sprite.userData.tint = p.color;
      sprite.scale.setScalar(p.size * 2);
      sprite.visible = false;
      this.level.add(sprite);
      return sprite;
    });
  }

  private placeMapCloud(cloud: WdmCloud, sprites: THREE.Sprite[], x: number, y: number, z: number): void {
    cloud.puffs.forEach((p, i) => {
      const sprite = sprites[i];
      sprite.position.set(x + cloud.ox + p.x, y + cloud.oy + p.y, z + cloud.oz + p.z);
      sprite.material.rotation = p.angle;
      sprite.material.opacity = p.opacity;
      if (sprite.userData.tint !== p.color) {
        sprite.material.color.setHex(p.color);
        sprite.userData.tint = p.color;
      }
      sprite.visible = p.opacity > 0;
    });
  }

  private async addMapStorm(storm: MapStorm): Promise<void> {
    const entry = { storm, opacity: 0, fading: false, clouds: [] as { cloud: WdmCloud; sprites: THREE.Sprite[] }[] };
    this.storms.push(entry);
    if (!(await this.loadMapCloudFrames()) || !this.mapShip || !this.storms.includes(entry)) return;
    entry.clouds = stormClouds().map((cloud) => ({ cloud, sprites: this.makeMapCloud(cloud) }));
  }

  private updateEncounters(dt: number, ship: MapShip): void {
    const fresh = this.generator.update(dt, this.encounters.length, ship.x, ship.z, this.mapIslands, Math.random, (x, z) => this.isLandUnder(x, z));
    if (fresh) this.addEncounter(fresh);
    this.mapMerchant = null;
    for (const entry of this.encounters) {
      const { e, view } = entry;
      steerEncounter(e, ship, dt, [ship, ...this.encounters.map((o) => o.e.ship)], this.mapIslands);
      // WdmShip::ShipUpdate: a ship that runs on an island stops there.
      const land = this.landInBox(e.ship);
      if (land) e.ship.strike(land.x, land.z);
      view.place(e.ship);
      const distance = Math.hypot(e.ship.x - ship.x, e.ship.z - ship.z);
      const arrived = e.kind === "merchant" && !!e.goal && Math.hypot(e.goal.x - e.ship.x, e.goal.z - e.ship.z) < MERCHANT_ARRIVAL;
      view.alpha = fadeEncounter(e, dt, distance, arrived);
      updateTrack(e.ship, dt);
      entry.wake?.set(trackStrip(e.ship, e.fade));
      // WdmWarringShip::Update: a ship going takes her opponent with her.
      if (e.partner && e.fade < 1 && e.partner.fade >= 1) e.partner.fade = e.fade;
      if (entry.smoke) this.updateSmoke(entry.smoke, e.ship, view.alpha, dt);
      const close = distance < MAP_CONTACT_DISTANCE;
      if (close && e.kind === "follow") {
        void this.engage(e).catch((error: Error) => this.onError?.(error));
        return;
      }
      if (close) this.mapMerchant = e;
    }
    this.encounters = this.encounters.filter(({ e, view, wake, smoke }) => {
      if (e.fade > 0) return true;
      view.removeFrom(this.level);
      for (const sprite of smoke?.sprites ?? []) {
        this.level.remove(sprite);
        sprite.material.dispose();
      }
      if (wake) {
        this.level.remove(wake.mesh);
        wake.dispose();
      }
      if (e.slot !== undefined) this.shops?.releaseEncounter(e.slot);
      return false;
    });
  }

  /** Each ship in its nation's own model, faded out until the first update sets its alpha. A battle is two. */
  private addEncounter(e: MapEncounter): void {
    const shops = this.shops;
    if (!shops) return;
    const [slot, second] = shops.mapEncounters(e.kind, this.mapIsland?.id ?? null);
    if (slot < 0) return; // nobody fitting: no enemy nation to hunt the player, say
    if (e.partner && second < 0) return shops.releaseEncounter(slot);
    const pair = e.partner ? [e, e.partner] : [e];
    pair.forEach((ship, i) => {
      ship.slot = i ? second : slot;
      ship.nation = shops.encounterNation(ship.slot);
      const view = new MapInstance(this.mapShipModels[ship.nation]);
      view.alpha = 0;
      view.addTo(this.level);
      const wake = this.newWake(ship.ship);
      const smoke = e.partner ? this.newSmoke() : undefined;
      this.encounters.push({ e: ship, view, wake, smoke });
    });
  }

  /** WdmWarringShip's 24 puffs, drawn with WdmWarringShipClouds' blend: one and one minus the source. */
  newSmoke(): { sim: WarSmoke; sprites: THREE.Sprite[] } | undefined {
    const map = this.smokeTexture;
    if (!map) return undefined;
    const sprites = Array.from({ length: 24 }, () => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, transparent: true }),
      );
      sprite.visible = false;
      this.level.add(sprite);
      return sprite;
    });
    return { sim: new WarSmoke(), sprites };
  }

  updateSmoke(smoke: { sim: WarSmoke; sprites: THREE.Sprite[] }, ship: MapShip, alpha: number, dt: number): void {
    smoke.sim.update(dt, ship, alpha);
    smoke.sprites.forEach((sprite, i) => {
      const puff = smoke.sim.puffs[i];
      sprite.visible = !!puff && puff.alpha > 0.004;
      if (!puff) return;
      sprite.position.set(puff.x, puff.y, puff.z);
      sprite.scale.setScalar(puff.size * 2);
      sprite.material.rotation = puff.angle;
      sprite.material.color.setScalar(puff.alpha);
    });
  }

  private mapOwnModel: THREE.Object3D | null = null;

  /** One more ship like the player's on the map. */
  mapInstance(): MapInstance | null {
    if (!this.mapOwnModel || !this.mapShip) return null;
    const view = new MapInstance(this.mapOwnModel);
    view.addTo(this.level);
    return view;
  }

  /** A wake starting at the ship, so it does not stream in from the map's middle. */
  newWake(ship: MapShip): MapWake | undefined {
    if (!this.wakeTexture) return undefined;
    for (const line of ship.track) Object.assign(line, { x: ship.x, z: ship.z, ay: ship.yaw, size: 0 });
    const wake = new MapWake(this.wakeTexture, TRACK_LINES * 2 + 1);
    wake.mesh.renderOrder = -0.5; // over the sea's passes, under the ships
    wake.set(trackStrip(ship, 0));
    this.level.add(wake.mesh);
    return wake;
  }

  /** wdmInitWorldMap's label settings, which WdmIslands reads as the map opens. */
  private readLabelStyle(): void {
    const map = this.session.vm.globals.get("worldmap") as Obj | undefined;
    if (!map) return;
    const style = this.mapLabelStyle;
    const n = (key: string, fallback: number) => (map.has(key) ? Number(map.get(key)) : fallback);
    style.pivot = [n("labelPivotX", 0.5), n("labelPivotY", 0.5)];
    style.heightView = n("heightViewLabel", style.heightView);
    if (map.has("icon.texture")) style.icon.texture = `WorldMap\\Interfaces\\${map.get("icon.texture").replace(/\.tga$/i, "")}.tga`;
    style.icon.width = n("icon.width", style.icon.width);
    style.icon.height = n("icon.height", style.icon.height);
    style.icon.rows = n("icon.num", style.icon.rows);
    style.icon.frames = n("icon.frames", style.icon.frames);
    style.icon.fps = Math.max(0, n("icon.fps", style.icon.fps));
    if (map.has("fontIslands")) style.islandFont = map.get("fontIslands");
    if (map.has("fontLocations")) style.townFont = map.get("fontLocations");
  }

  /**
   * WdmIslands' labels: each island's name at its centre at sea level, always shown, and over it the names of the
   * towns and shores opened there, each with its nation's flag, fading out when the camera is above heightViewLabel.
   */
  private mapLabels(): MapLabel[] {
    if (!this.mapShip) return [];
    const style = this.mapLabelStyle;
    // The date is WdmCounter's drums, drawn in the scene. Without them it is written out.
    const out: MapLabel[] = this.mapCounter ? [] : [{ text: this.mapDate.text, x: 0.8, y: 0.03 }];
    const p = new THREE.Vector3();
    const onScreen = (x: number, y: number, z: number) => {
      p.set(x, y, -z).project(this.camera);
      return Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2 && p.z < 1 ? { x: (p.x + 1) / 2, y: (1 - p.y) / 2 } : null;
    };
    this.mapIslands.forEach((island, group) => {
      const at = onScreen(island.centreX, 0, island.centreZ);
      if (at) out.push({ text: island.label, ...at, font: style.islandFont, pivot: style.pivot, group });
      for (const place of this.mapLocations) {
        if (place.island !== island.id || !place.text) continue;
        const spot = onScreen(place.x, place.y, place.z);
        if (!spot) continue;
        const icon = place.icon >= 0 ? { texture: style.icon.texture, row: place.icon, rows: style.icon.rows, frame: Math.floor(this.iconFrame), frames: style.icon.frames, width: style.icon.width, height: style.icon.height } : undefined;
        out.push({ text: place.text, ...spot, font: style.townFont, pivot: style.pivot, group, alpha: this.townLabelAlpha, icon });
      }
    });
    (this.coop?.chart.labels() ?? []).forEach(({ text, x, y, z }, i) => {
      const spot = onScreen(x, y, z);
      if (spot) out.push({ text, ...spot, font: style.townFont, pivot: style.pivot, group: 1000 + i });
    });
    return out;
  }

  /** Land under a whole map ship: its length and beam clear of the shore (GeneratePosition's 6 by 1.9 box, doubled). */
  /**
   * WdmIslands::CollisionTest (0x10007830) for a ship's box, 6 either way along her and 1.9 across, with the
   * height test on: the middle of the land inside it, or nothing. The engine clips the islands' triangles to the
   * box and averages what is left; this samples the box on a grid.
   */
  private landInBox(ship: MapShip): { x: number; z: number; n: number } | null {
    const fx = Math.sin(ship.yaw);
    const fz = Math.cos(ship.yaw);
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (let i = -2; i <= 2; i++) {
      for (let j = -1; j <= 1; j++) {
        const along = i * 3;
        const across = j * 1.9;
        const x = ship.x + fx * along + fz * across;
        const z = ship.z + fz * along - fx * across;
        if (!this.isShoal(x, z, 0.5)) continue;
        sx += x;
        sz += z;
        n++;
      }
    }
    return n ? { x: sx / n, z: sz / n, n } : null;
  }

  private isLandUnder(x: number, z: number): boolean {
    const reach = 12;
    return [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(([dx, dz]) => this.isShoal(x + dx, z + dz, 0.5));
  }

  /** Island ground at or above the keel here. */
  private isShoal(x: number, z: number, keel = -2): boolean {
    this.raycaster.set(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0));
    this.raycaster.far = 500 - keel;
    return this.colliders.some((c) => this.raycaster.intersectObject(c, false).length > 0);
  }

  private async lightPlasma(): Promise<void> {
    const ship = this.shipModel;
    const ball = await Plasma.load({ sceneDepth: this.afterSeaDepth, viewport: this.afterSeaViewport });
    if (!ball) return;
    if (!ship || !this.helm || ship !== this.shipModel) return ball.dispose(); // sailed off meanwhile
    this.putOutPlasma();
    const size = ship.box;
    this.afterSeaWorld.add(ball.group);
    this.plasma = { ball, from: new THREE.Vector3(0, size.y * PLASMA_UP, -size.z * PLASMA_AFT) };
  }

  private updatePlasma(dt: number): void {
    const { plasma, shipModel, lighting } = this;
    if (!plasma || !shipModel) return;
    const { group } = shipModel;
    const at = plasma.from.clone().applyEuler(group.rotation).add(group.position);
    plasma.ball.update(dt, at);
    const { dimness } = plasma.ball.clock;
    lighting.lightPosition[0].set(at.x, at.y, -at.z);
    lighting.lightColor[0].setRGB(PLASMA_LIGHT.r, PLASMA_LIGHT.g, PLASMA_LIGHT.b);
    lighting.lightFalloff[0].set(PLASMA_LIGHT.near * dimness, PLASMA_LIGHT.far * dimness, 0, PLASMA_LIGHT.range);
  }

  /** SeaLogoff deletes the class. */
  private putOutPlasma(): void {
    if (!this.plasma) return;
    this.plasma.ball.dispose();
    this.plasma = null;
    this.lighting.lightFalloff[0].w = 0;
  }

  private updateLights(dt: number): void {
    const { lighting, lights, player } = this;
    for (const { light } of lights) flickerLight(light, dt);
    // The original picks per character. One set for everyone keeps each material a single shared one.
    const near = nearestLights(lights.map((l) => l.light), player.pos.x, player.pos.y, player.pos.z);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = near[i];
      if (!l) {
        lighting.lightFalloff[i].w = 0;
        continue;
      }
      lighting.lightPosition[i].set(l.x, l.y, -l.z); // display space mirrors z
      lighting.lightColor[i].setRGB(l.r, l.g, l.b);
      lighting.lightFalloff[i].set(l.type.att0, l.type.att1, l.type.att2, l.type.range);
    }
    const eye = this.camera.position;
    for (const { light, corona } of lights) {
      if (!corona) continue;
      const { alpha, size } = coronaGlow(light, Math.hypot(light.x - eye.x, light.y - eye.y, light.z + eye.z));
      corona.visible = alpha > 0.01;
      corona.material.opacity = alpha;
      corona.scale.setScalar(size * 2);
    }
  }

  /** For the talking head, which lights with the scene's ambient. */
  get sceneLighting(): Lighting {
    return this.lighting;
  }

  /** Back to this location's music once a menu has played its own. */
  restoreMusic(): void {
    this.sound.setMusic(this.alarmed ? "music_bitva" : this.peacefulMusic);
  }

  /** A lobby's game, already playing, from here on: with what a captain sets out with, where the host is. */
  async joinIn(captain?: () => void): Promise<void> {
    this.shops?.outfitPlayer(true);
    this.session.player.set("Items.Spyglass1", 1).set("Items.potion1", 2).set("equip.spyglass", "Spyglass1").set("money", 2000); // as Tut_SkipTutorialOnShip leaves the host
    captain?.(); // or with what they had the last time
    this.hullHp = Number(this.session.player.get("Ship.HP")) || null;
    void this.wearEquipment();
    this.orders.clear();
    this.travel = null;
    const host = this.coop?.link.player(this.coop.link.host)?.place ?? "";
    const to = this.table.get(host) ?? this.table.get(this.shipAt) ?? this.table.get("oxbay_port")!;
    if (to.hasSea) this.moorShip(to.id);
    await this.enter(to.id, "reload", to.reloads[0]?.name ?? "reload1");
  }

  /** Past the tutorial and onto Oxbay's dock, by the quest that Hatcher's "let me out of here" runs, without him. */
  async skipTutorial(): Promise<void> {
    const { player, events } = this.session;
    const quests = player.path("quest", false);
    quests?.children.delete("tut_start");
    quests?.names.delete("tut_start");
    player.set("quest.tutorial.Spyglass", 1); // Tut_start's: the trader keeps the common spyglass until a better one is bought
    this.closeDialog();
    this.orders.clear();
    events?.run("CompleteQuestName", ["Tut_SkipTutorialOnShip"]);
    this.travel = null; // it reloads to the same place
    this.moorShip("Oxbay_port");
    await this.enter("Oxbay_port", "reload", "Reload2");
  }

  /** New Game from the menu: the start of the game, with nothing remembered. */
  async newGame(begin = true): Promise<void> {
    this.coop?.quit(); // another story than the lobby's
    this.groups.forget();
    this.wounds.clear();
    this.stayed = 0;
    this.over = false;
    this.shipLost = 0;
    this.boarding = null;
    this.prize = null;
    this.ransacking = false;
    for (const person of this.people) {
      person.dead = false;
      person.fighter.hp = person.fighter.maxHp;
    }
    this.fighter.hp = this.fighter.maxHp;
    this.respawn = 0;
    this.oneShot = false;
    this.player.acting = false;
    this.player.fighting = false;
    // A conversation or errand of the game being left must not run on into this one.
    this.closeDialog();
    this.speaker = null;
    this.afterTalk = "";
    this.heldTalks = [];
    this.travel = null;
    await this.bootScripts(false);
    this.startClock();
    if (begin) await this.enter(FIRST_LOCATION, "reload", "reload1"); // NewGame_continue in seadogs.c
  }

  /** The player's equip attributes on the model, which quests and the items screen change. */
  private async wearEquipment(): Promise<void> {
    const { character } = this;
    if (!character) return;
    const { player } = this.session;
    const work: Promise<void>[] = [];
    const wear = (kind: "blade" | "gun", slot: string) => {
      const item = player.get(`equip.${kind}`);
      if (item === this.worn[kind]) return;
      this.worn[kind] = item;
      character.unequip(kind);
      if (item) work.push(character.equip(kind, item, this.player.fighting ? (kind === "blade" ? "Saber_hand" : "Gun_hand") : slot, this.lighting));
    };
    wear("blade", "Saber_belt");
    wear("gun", "Gun_Belt");
    await Promise.all(work);
  }

  private readonly worn = { blade: "", gun: "" };

  /** Once per screen object: interface.c posts evntQuestsCheck as a screen closes, so what was bought there counts. */
  private chain(first: () => void, then: () => void): () => void {
    if (this.closeChained) return first;
    this.closeChained = true;
    return () => {
      first();
      then();
    };
  }

  private closeChained = false;

  /** Quests' orders, by character. */
  readonly orders = new Map<Obj, Order>();
  private fightLocked = false;
  private inLocators = new Map<Obj, Set<string>>();
  /** Someone's address changed while a location is loaded. */
  private castChanged = false;
  /**
   * Sent away from the loaded place since the last recast (LogoffCharacter). Their address alone does not tell: the same
   * reaction can make an officer of them, and SetOfficersIndex writes the player's location on the sheet without logging
   * anyone in (Story_DanielleGoesToBlazeShip: Danielle is off to the ship, not back in Muelle_port).
   */
  private readonly loggedOff = new Set<Obj>();
  /** Errands that completed on arrival, by whether it was a run: their completion is handled after the recast. */
  private readonly postedGoto = new Map<Obj, boolean>();
  private playerHp = NaN;
  /** A quest for the end of the conversation an actor started. */
  private afterTalk = "";
  /** Told to start another conversation while in one: the original's world stands still for a talk, so it comes after. */
  private heldTalks: [Obj, Order][] = [];
  /** locCameraToPos: where the scene holds the camera (it looks at the player from there), and where it is on its way. */
  private cameraSpot: Vec3 | null = null;
  private cameraEye: THREE.Vector3 | null = null;
  /** The camera of a scene a friend is in, and whom it looks at: whoever hides with them sees it as they do. */
  friendCamera: { eye: Vec3; at: Vec3 } | null = null;
  /** Where a scene holds this player's camera. */
  get sceneCamera(): Vec3 | null {
    return this.cameraSpot;
  }
  /** Conversations whose first line is still being fetched. */
  talkStarting = 0;
  /** Seconds an actor with an order has been missing from the place they are addressed to. */
  private readonly absentSince = new Map<Obj, number>();
  private readonly stage: Stage = {
    order: (who, order) => {
      if (order?.kind === "dialog" && this.status.dialog && this.speaker?.sheet === who) return void this.heldTalks.push([who, order]);
      const person = this.people.find((p) => p.sheet === who);
      if (person?.hostile && order?.kind !== "attack") this.calmDown(person);
      const before = this.orders.get(who);
      const seated = before && "sit" in before && before.sit;
      if (seated && (order?.kind === "dialog" || order?.kind === "stand")) order.sit = true;
      if (order) this.orders.set(who, order);
      else this.orders.delete(who);
      sbsTrace(`order: ${who.get("id")} ${order ? `${order.kind}${"locator" in order ? ` ${order.group}:${order.locator}` : ""}${"quest" in order ? ` quest "${order.quest}"` : ""}${"by" in order && order.by ? ` (${order.by})` : ""}${"sit" in order && order.sit ? " SITTING" : ""}` : "none"}`);
      // Up from the chair and back on the floor.
      if (seated && !order && who === this.session.player && this.mesh) {
        this.player.place(this.mesh, this.player.pos, this.player.viewYaw);
      }
    },
    officer: (who) => this.getUp(who, "LAi_SetOfficerType"),
    cameraToPos: (at) => {
      this.cameraSpot = at;
      if (!at) this.cameraEye = null;
    },
    where: (who) => (who === this.session.player ? this.player.pos : this.people.find((p) => p.sheet === who)?.pos ?? null),
    walkable: (x, y, z) => !this.mesh || (this.mesh.findNode({ x, y, z }).node >= 0 && !this.spotTaken(x, y, z)),
    hold: (who) => {
      const order = this.orders.get(who);
      // Made an actor while standing about in their trade's pose (the shipyard owner's governor-style thinking): the
      // plain idle from here on.
      const loaded = this.people.find((p) => p.sheet === who);
      if (loaded) {
        const plain = STAND.find((c) => loaded.character.animator.has(c));
        if (plain && who.get("chr_ai.type.mode") !== "lay" && loaded.idle !== plain && POSES.get(loaded.idle) !== SIT) loaded.idle = plain;
      }
      // Entering actor type from sit type starts in stay mode in LAi_actor.c.
      if (order && "sit" in order && order.sit && who.get("chr_ai.type.mode") === "stay") {
        this.stage.order(who, null);
      }
      if (!this.orders.has(who) || order?.kind === "attack") this.stage.order(who, { kind: "stand", by: "hold" });
    },
    citizen: (who) => {
      const person = this.people.find((p) => p.sheet === who);
      if (!person || person.dead || !this.mesh || !person.walker || person.def.type === "Citizen") return;
      // Edgar Attwood in the Redmond prison: a cell prisoner until the quest makes him a citizen, who then walks off.
      const gotos = this.gotoPoints();
      if (!gotos.length) return;
      person.walker = new Walker(this.mesh, person.walker.pos, person.yaw, gotos, () => this.aiRandom(), CITIZEN_PACE);
      person.pos = person.walker.pos;
    },
    layMode: (who) => {
      const person = this.people.find((p) => p.sheet === who);
      if (person?.character.animator.has("Lay_1")) person.idle = "Lay_1";
    },
    stayMode: (who) => {
      const lying = this.people.find((p) => p.sheet === who && isLying(p));
      if (lying) lying.idle = STAND[0];
      const order = this.orders.get(who);
      if (!order || ("sit" in order && order.sit)) this.stage.order(who, { kind: "stand", by: "LAi_ActorSetStayMode" });
      // An actor made to stand from the chair (the shipyard owner called to the player) must be able to walk: a seated
      // person has no walker, and the stand order must not carry the sitting on.
      // (Their seat is their post: the chair's own people have no order saying so, only no walker.)
      const seatedPerson = who !== this.session.player ? this.people.find((p) => p.sheet === who && !p.walker && !p.dead) : undefined;
      if (seatedPerson || (order && "sit" in order && order.sit && who !== this.session.player)) this.getUp(who, "LAi_ActorSetStayMode");
    },
    moved: (who) => {
      if (who !== this.session.player) {
        this.castChanged = true;
        if (who.get("location").toLowerCase() === this.location?.id.toLowerCase()) this.loggedOff.delete(who);
        else this.loggedOff.add(who);
        // LoginCharacter restarts an errand left over from elsewhere. Its locator is not here, so LAi_tmpl_goto teleports
        // and completes, and that completion is a posted event (LAi_Character_TemplateComplite): by the time it is
        // handled the same reaction may have given a new errand, and it is that one's quest that fires. So Massoni,
        // still bound for Oxbay_town's reload12, talks at once in Oxbay_town_exit instead of walking to citizen018.
        const order = this.orders.get(who);
        const arriving = who.get("location").toLowerCase() === this.location?.id.toLowerCase() && !this.people.some((p) => p.sheet === who);
        sbsTrace(`moved: ${who.get("id")} to ${who.get("location")} (loaded ${this.location?.id}, here ${!arriving}, order ${order?.kind}${order && "locator" in order ? ` ${order.locator} found ${!!this.findLocator(order.group, order.locator)}` : ""})`);
        if (arriving && order?.kind === "goto" && !this.findLocator(order.group, order.locator)) this.postedGoto.set(who, order.run);
        return;
      }
      const location = who.get("location");
      const group = who.get("location.group");
      const locator = who.get("location.locator");
      if (location.toLowerCase() !== this.location?.id.toLowerCase()) {
        this.travel = { location, group, locator };
        return;
      }
      const spot = this.findLocator(group, locator);
      if (spot && this.mesh) {
        this.player.place(this.mesh, { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }, Math.atan2(spot.matrix[8], spot.matrix[10]));
      }
    },
    plasma: () => void this.lightPlasma().catch((e: Error) => this.onError?.(e)),
    fade: () => {
      if (this.loading || this.fade) return;
      void this.fadeOut("", QUEST_FADE_SECONDS).then(() => this.fadeIn(QUEST_FADE_SECONDS));
    },
    onMap: () => !!this.mapShip,
    fightMode: (on) => {
      if (this.player.fighting !== on) this.toggleFight();
    },
    lockFight: (locked) => (this.fightLocked = locked),
    turn: (who, to) => {
      const person = this.people.find((p) => p.sheet === who);
      const spot = to instanceof Obj ? null : this.findLocator(to.group, to.locator);
      const at = to instanceof Obj ? this.whereIs(to) : spot && { x: spot.matrix[12], z: spot.matrix[14] };
      if (!person || !at) return;
      person.yaw = Math.atan2(at.x - person.pos.x, at.z - person.pos.z);
      if (person.walker) person.walker.yaw = person.yaw;
    },
    gameOver: (kind) => this.endGame(kind),
    sound: (name, at) => this.sound.play(name, at),
    particles: (name, at, direction) => {
      if (this.helm || !(name in PRESETS)) return; // at sea the battle makes its own
      this.particles ??= this.seaParticles();
      this.particles.create(name as PresetName, at.x, at.y, at.z, direction && Math.hypot(direction.x, direction.y, direction.z) > 0 ? direction : undefined);
    },
    mainMenu: () => {
      this.over = true;
      this.onGameOver?.();
    },
    video: (name) => {
      this.onVideo?.(name, () => this.session.events?.run("_Procedure_EndVideoPlay"));
      if (!this.onVideo) this.session.events?.run("_Procedure_EndVideoPlay");
    },
    toMap: (at) => void this.enterMap(at).catch((e) => this.onError?.(e)),
    toSea: (login) => {
      const island = login.get("Island") || null;
      const num = (key: string) => Number(login.get(key)) || 0;
      const groups = [...(login.path("QuestGroups", false)?.children.values() ?? [])].map((g) => g.value);
      const from = { x: num("PlayerGroup.x"), z: num("PlayerGroup.z"), yaw: num("PlayerGroup.ay"), originX: 0, originZ: 0 };
      void this.enterSea(island, "", from, [], false, groups).catch((e) => this.onError?.(e));
    },
  };

  /** Plays a movie and calls back when it ends. Set by the page: with none, movies are skipped. */
  onVideo: ((name: string, done: () => void) => void) | null = null;

  private questDone(quest: string): void {
    if (quest) this.session.events?.run("LAi_QuestDelay", [quest, 0]);
  }

  /** An order is over: they stand there as an actor, go where it said next, and the quest hears of it. */
  private orderDone(who: Obj, order: Extract<Order, { quest: string }>): void {
    sbsTrace(`order done: ${who.get("id")} ${order.kind}${"locator" in order ? ` ${order.group}:${order.locator}` : ""} -> quest "${order.quest}"`);
    this.orders.set(who, { kind: "stand" });
    if ("then" in order && order.then) this.session.vm.entry("ChangeCharacterAddressGroup", [who, ...order.then]);
    this.questDone(order.quest);
  }

  /** LAi_CheckKillCharacter's side of a death: the group's quest, then EVENT_CHARACTER_DEAD, which runs QuestsCheck. */
  private personDied(person: Person): void {
    const { sheet } = person;
    if (!sheet) return;
    const { session } = this;
    sheet.set("chr_ai.hp", 0);
    person.syncedHp = 0;
    this.orders.delete(sheet);
    // LAi_ActorAttack's quest, and who it was for.
    for (const [who, order] of this.orders) {
      if (order.kind !== "attack" || order.to !== sheet) continue;
      this.orders.delete(who);
      this.questDone(order.quest);
    }
    const living = this.people.filter((p) => p.sheet && !p.dead).map((p) => session.characters.indexOf(p.sheet!));
    session.vm.globals.set("lai_loginedcharacters", living);
    session.vm.globals.set("lai_numloginedcharacters", living.length);
    session.events?.run("LAi_group_CheckGroupQuest", [sheet]);
    session.events?.post("EventCharacterDead", 0, [sheet]);
  }

  /**
   * Ship_OnDead's part of it, for whoever sank her: statistics for the quests that count them, then SHIP_DEAD. Her
   * captain dies with her, which Group_isDead reads, and the last of a group is what Group_Death waits for.
   */
  private shipSunk(captain: Obj, group: string | null = null): void {
    const { session } = this;
    const index = session.characters.indexOf(captain);
    this.shops?.captainLost(captain);
    if (index >= 0) session.events?.run("DoShipKilledStatistics", [session.mainIndex, index]);
    // BI_DeadShip: a companion lost with her ship leaves the player's service, and her place is free.
    if (toNumber(session.vm.call("IsCompanion", [captain])) && captain !== session.player) session.vm.call("RemoveCharacterCompanion", [session.player, captain]);
    if (group && toNumber(session.vm.call("Group_isDead", [group]))) session.player.set(`GroupDeath.${group}`, 1);
    session.events?.post("ShpDead", 0, [index]);
  }

  /**
   * The detectors AddCharacterLocatorGroup asks for: QuestsCheck names the groups it is waiting on in
   * Quests.LocatorCheck, and the engine reports the main character going in and out of their locators.
   */
  private updateLocators(): void {
    const { session, location } = this;
    if (!location) return;
    const place = storyLocation(session, location.id);
    if (!place) return;
    // The main character and anyone else a quest is watching (a guide who must reach a place with the player).
    const subjects: { sheet: Obj; pos: Vec3 }[] = [{ sheet: session.player, pos: this.player.pos }];
    for (const person of this.people) if (!person.dead && person.sheet) subjects.push({ sheet: person.sheet, pos: person.pos });
    const next = new Map<Obj, Set<string>>();
    for (const { sheet, pos } of subjects) {
      const groups = [...(sheet.path("Quests.LocatorCheck", false)?.children.keys() ?? [])];
      const now = new Set<string>();
      for (const group of groups) {
        const radii = place.path(`locators_radius.${group}`, false);
        for (const l of this.locators) {
          if (l.groupName.toLowerCase() !== group) continue;
          const radius = (Number(radii?.path(l.name, false)?.value || radii?.value) || DEFAULT_LOCATOR_RADIUS) + LOCATOR_BODY_SLACK;
          if (Math.hypot(l.matrix[12] - pos.x, l.matrix[13] - pos.y, l.matrix[14] - pos.z) < radius) now.add(`${group}|${l.name}`);
        }
      }
      next.set(sheet, now);
    }
    const report = (event: string, sheet: Obj, key: string) => {
      const [group, name] = key.split("|");
      session.events?.fire(event, [place, sheet, group, name, 0]);
    };
    for (const [sheet, before] of this.inLocators) for (const key of before) if (!next.get(sheet)?.has(key)) report("Location_CharacterExitFromLocator", sheet, key);
    for (const [sheet, now] of next) for (const key of now) if (!this.inLocators.get(sheet)?.has(key)) report("Location_CharacterEntryToLocator", sheet, key);
    this.inLocators = next;
  }

  /** Where someone an order refers to is. Null, the main character. */
  private whereIs(who: Obj | null): Vec3 | null {
    if (!who || who === this.session.player) return this.player.pos;
    return this.people.find((p) => p.sheet === who)?.pos ?? null;
  }

  /** Someone sent on an errand who is not here can't do it, and must not hold up the story. */
  private updateAbsentActors(dt: number): void {
    for (const [who, order] of this.orders) {
      if (who === this.session.player || !("left" in order) || this.people.some((p) => p.sheet === who)) continue;
      // An errand to a locator waits for them to be logged in somewhere, as LAi_tmpl_goto only runs for one who is.
      if (order.kind === "goto") continue;
      // So does a pose: the old man on Greenford's square is told to sit there while the player is still in the prison.
      if (order.kind === "animation" && !order.quest) continue;
      // LoginCharacter has them in the place the moment it loads; here they come in a beat later (a model to fetch). One
      // whose address is this place is on the way in, not absent: the scene waits for them, as it does in the original.
      if (this.loading) continue;
      if (who.get("location").toLowerCase() === this.location?.id.toLowerCase()) {
        this.absentSince.set(who, (this.absentSince.get(who) ?? 0) + dt);
        if ((this.absentSince.get(who) ?? 0) < ABSENT_ARRIVING_SECONDS) continue;
      }
      order.left = Math.min(order.left, ABSENT_ACTOR_SECONDS) - dt;
      if (order.left <= 0) {
        this.absentSince.delete(who);
        this.orderDone(who, order);
      }
    }
  }

  /** ChangeCharacterAddressGroup while the location is loaded: who left, who came, and who moved within it. */
  private async recast(): Promise<void> {
    const { location, mesh } = this;
    if (!location || !mesh) return;
    const id = location.id.toLowerCase();
    const here = (def: PersonDef) => this.addressOf(def).location.toLowerCase() === id;
    const gone = new Set(this.loggedOff);
    this.loggedOff.clear();
    this.people = this.people.filter((person) => {
      if (!person.sheet || (here(person.def) && !gone.has(person.sheet))) return true;
      this.crowd.remove(person.character.group);
      return false;
    });
    for (const person of this.people) {
      if (!person.sheet) continue;
      const address = this.addressOf(person.def);
      const key = `${address.group}/${address.locator}`.toLowerCase();
      const spot = person.address !== key ? this.findLocator(address.group, address.locator) : undefined;
      person.address = key;
      if (!spot) continue;
      const to = { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] };
      person.walker?.teleport(to);
      person.pos = person.walker?.pos ?? to;
    }
    // ChangeCharacterAddressGroup logs in only the one it moves here from elsewhere, and LoginCharacter checks the hour
    // first: the night patrols assigned to Redmond's port stay out at noon when a quest moves someone else.
    const arriving = this.peopleDefs.filter(
      (def) =>
        here(def) &&
        this.sheets.get(def) !== this.session.player &&
        this.lastLocation.get(def) !== id &&
        this.onDuty(def) &&
        !this.staysDead(def) && // LoginCharacter again: no quest raises them by moving them
        !this.people.some((p) => p.def === def),
    );
    sbsTrace(`recast ${id}: here ${this.peopleDefs.filter(here).map((d) => `${d.id}${this.lastLocation.get(d) === id ? " (was here)" : ""}${this.onDuty(d) ? "" : " (off duty)"}${this.people.some((p) => p.def === d) ? " (loaded)" : ""}`).join(", ")} | arriving ${arriving.length} | hour ${this.mapDate.hour}`);
    this.noteLocations();
    const loaded = await Promise.all(arriving.map((def) => this.loadPerson(def, this.gotoPoints())));
    if (this.location !== location) return;
    for (const person of loaded) {
      if (!person) continue;
      this.people.push(person);
      this.bindPerson(person);
    }
    // LAi_type_actor_TemplateComplite: an actor reset to waiting ignores it; otherwise the errand they have now, if it is
    // the same template (goto or runto), is the one completed.
    const posted = [...this.postedGoto];
    this.postedGoto.clear();
    for (const [who, run] of posted) {
      const order = this.orders.get(who);
      if (order?.kind === "goto" && order.run === run) this.orderDone(who, order);
    }
  }

  /**
   * Location.dll's busy test (FUN_1002ca60), asked by a walker within 2 m of its goal: is anyone else standing on it?
   * Someone is when within their radius (0.7, squared distance against radius * 0.8) and height (1.8 * 0.8) of it.
   */
  private goalTaken(walker: Person, goal: Vec3): boolean {
    if ((goal.x - walker.pos.x) ** 2 + (goal.z - walker.pos.z) ** 2 >= 4) return false;
    const taken = (pos: Vec3) => (goal.x - pos.x) ** 2 + (goal.z - pos.z) ** 2 <= 0.7 * 0.8 && Math.abs(goal.y - pos.y) <= 1.8 * 0.8;
    if (taken(this.player.pos)) return true;
    return this.people.some((p) => p !== walker && !p.dead && taken(p.pos));
  }

  /** LAi_IsCapturedLocation: the town of the loaded place was taken from the sea (ReloadAfterFortCapture). */
  private captured = false;

  /** LAi_CharacterLogin in a captured town: only the player's officers, and those marked for it (location.loadcapture). */
  private mayEnterCaptured(def: PersonDef): boolean {
    const sheet = this.sheets.get(def);
    if (toNumber((sheet ?? def.attrs).get("location.loadcapture") ?? 0) !== 0) return true;
    return !!sheet && this.officerSheets().includes(sheet);
  }

  /** LAi_login_CheckTime, by GetTime: the hour with its minutes. */
  private onDuty(def: PersonDef): boolean {
    if (this.captured && !this.mayEnterCaptured(def)) return false;
    return isOnDuty(def, this.mapDate.hour + this.mapDate.minute / 60, this.sheets.get(def));
  }

  private noteLocations(): void {
    for (const def of this.peopleDefs) this.lastLocation.set(def, this.addressOf(def).location.toLowerCase());
  }

  gotoPoints(): Vec3[] {
    return this.locators
      .filter((l) => l.groupName.toLowerCase() === "goto")
      .map((l) => ({ x: l.matrix[12], y: l.matrix[13], z: l.matrix[14], yaw: Math.atan2(l.matrix[8], l.matrix[10]) }));
  }

  private citizenContext(def: PersonDef) {
    const sheet = this.sheets.get(def);
    const wait = sheet?.get("chr_ai.tmpl.maxtime");
    const near = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    return {
      initialWait: wait && sheet?.get("chr_ai.tmpl") === "walk" ? Number(wait) - Number(sheet.get("chr_ai.tmpl.time") || 0) : undefined,
      roll: (max: number) => this.citizenRoll(max),
      occupied: (point: Vec3) => {
        const covers = (p: Vec3) => Math.abs(p.y - point.y) <= 1.8 * 0.8 &&
          (p.x - point.x) ** 2 + (p.z - point.z) ** 2 <= 0.7 * 0.8;
        return covers(this.player.pos) || this.people.some(p => !p.dead && covers(p.pos));
      },
      canRest: () => {
        const me = this.people.find(p => p.def === def);
        if (!me) return true;
        let count = 0;
        for (const p of this.people) {
          if (p !== me && !p.dead && !p.walker?.walking && !p.hostile && near(me.pos, p.pos) <= 4 && ++count > 1) return false;
        }
        return true;
      },
      lookTarget: () => {
        const me = this.people.find(p => p.def === def);
        if (!me) return;
        let nearest: Vec3 | undefined, range = 2;
        const consider = (at: Vec3) => {
          const d = near(me.pos, at);
          if (d <= range && this.sees(me, at)) { nearest = at; range = d; }
        };
        consider(this.player.pos);
        for (const p of this.people) if (!p.dead && p !== me) consider(p.pos);
        return nearest;
      },
    };
  }

  private dumpScript(): SavedGame["script"] {
    const { vm, characters } = this.session;
    const script: SavedGame["script"] = {
      locations: (vm.globals.get("locations") as unknown as Obj[]).map(dumpObj),
      characters: {},
      delays: dumpObj(vm.globals.get("lai_questdelays") as Obj),
      groupQuests: dumpObj((vm.globals.get("lai_grp_relations") as Obj).path("quests")!),
      tables: dumpTables(vm.globals),
      flags: Object.fromEntries(QUEST_FLAGS.filter((f) => vm.globals.has(f)).map((f) => [f, vm.globals.get(f) as number | string])),
      relations: vm.globals.get("nationsrelations") as number[],
      relationsToPlayer: vm.globals.get("nationsrelations2maincharacter") as number[],
    };
    characters.forEach((c, i) => {
      if (c?.get("id")) script.characters[i] = dumpObj(c);
    });
    return script;
  }

  private restoreScript(saved: SavedGame["script"]): void {
    const { vm, characters } = this.session;
    this.clearFantoms(); // those of the game being left
    const locations = vm.globals.get("locations") as unknown as Obj[];
    saved.locations.forEach((l, i) => locations[i] && restoreObj(locations[i], l));
    for (const [i, c] of Object.entries(saved.characters)) {
      const character = characters[Number(i)];
      if (character) restoreObj(character, c);
    }
    restoreObj(vm.globals.get("lai_questdelays") as Obj, saved.delays);
    const groupQuests = (vm.globals.get("lai_grp_relations") as Obj | undefined)?.path("quests", true);
    if (groupQuests) restoreObj(groupQuests, saved.groupQuests ?? {});
    restoreTables(vm.globals, saved.tables ?? {});
    for (const [f, value] of Object.entries(saved.flags ?? {})) vm.globals.set(f, value);
    vm.globals.set("nationsrelations", saved.relations);
    vm.globals.set("nationsrelations2maincharacter", saved.relationsToPlayer);
    this.session.events?.clearPosted();
    this.session.events?.run("QuestsInit"); // reposts what DoQuestCheckDelay had waiting
  }

  /** What a quest has the main character do. Only ever a walk: the rest of the time the player stands still. */
  private updatePlayerOrder(dt: number): void {
    const me = this.session.player;
    const order = this.orders.get(me);
    if (!order) return;
    Object.assign(this.input, emptyInput());
    if (order.kind === "dialog") {
      // A scene can hand the player the first word, as the tavern does with Massoni.
      const partner = this.people.find((p) => p.sheet === order.to);
      // Made or moved here by the same script (the beggar in Conceicao's tavern room): on the way in, not absent.
      if (!partner && order.to && order.to !== me && order.to.get("location").toLowerCase() === this.location?.id.toLowerCase()) {
        const waited = (this.absentSince.get(order.to) ?? 0) + dt;
        this.absentSince.set(order.to, waited);
        if (waited < ABSENT_ARRIVING_SECONDS) return;
      }
      if (order.to) this.absentSince.delete(order.to);
      // LAi_ActorDialog walks them up to each other first (Rheims's house: from the door to Danielle by the bodies). Out of
      // time on the way they talk from where they are (LAi_tmpl_follow_Teleport puts the player on their own spot).
      // LAi_ActorDialogNow has no time at all.
      if (partner && !order.sit && order.left > 0) {
        order.left -= dt;
        const step = approach((order.way ??= {}), this.player.pos, partner.pos);
        if (step !== "there") {
          this.walkPlayer(partner.pos, step === "walk");
          return;
        }
      }
      if (partner) this.traceTalk(me, order.to, this.player.pos, partner.pos);
      this.orders.set(me, { kind: "stand", sit: order.sit });
      if (partner) {
        this.afterTalk = order.quest;
        void this.talk(partner);
      } else if (order.to === me) {
        this.afterTalk = order.quest;
        void this.talkToSelf();
      } else this.questDone(order.quest);
      return;
    }
    if (order.kind === "animation") {
      if (!order.quest) return; // a pose: updateAnimation holds it
      if (!order.started) this.playOnce(order.clip);
      order.started = true;
      order.left -= dt;
      if (order.left <= 0 || !this.oneShot) this.orderDone(me, order);
      return;
    }
    if (order.kind !== "goto" && order.kind !== "follow") return;
    const spot = order.kind === "goto" ? this.findLocator(order.group, order.locator) : null;
    const target: { x: number; y?: number; z: number } | null = spot ? { x: spot.matrix[12], z: spot.matrix[14] } : order.kind === "follow" ? this.whereIs(order.to) : null;
    const { pos } = this.player;
    const dx = (target?.x ?? pos.x) - pos.x;
    const dz = (target?.z ?? pos.z) - pos.z;
    order.left -= dt;
    const step = order.kind === "follow" && target ? approach((order.way ??= {}), pos, { ...target, y: target.y ?? pos.y }) : "run";
    const there = order.kind === "goto" ? Math.hypot(dx, dz) < 0.5 : step === "there";
    if (!target || there || order.left <= 0) {
      if (target && !there) {
        sbsTrace(`stuck: the player's walk ran out of time ${Math.hypot(dx, dz).toFixed(1)} m short, at ${pos.x.toFixed(1)},${pos.z.toFixed(1)}`);
        // LAi_tmpl_goto_Teleport: out of time on the way they are put on the locator.
        if (spot && this.mesh) this.player.place(this.mesh, { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }, this.player.bodyYaw);
      }
      this.orderDone(me, order);
      return;
    }
    this.walkPlayer(target, order.kind === "goto" ? !order.run : step === "walk");
  }

  /** A scene moves the player a step toward this place. */
  private walkPlayer(to: { x: number; z: number }, walk: boolean): void {
    this.player.viewYaw = Math.atan2(to.x - this.player.pos.x, to.z - this.player.pos.z);
    this.input.forward = true;
    this.input.walk = walk;
  }

  /** For the side-by-side test: how far apart two people are as their talk begins. */
  private traceTalk(who: Obj, to: Obj | null, from: Vec3, at: Vec3): void {
    sbsTrace(`talk: ${who.get("id")} to ${to?.get("id") ?? "the player"} from ${Math.hypot(at.x - from.x, at.z - from.z).toFixed(2)} m`);
  }

  /** LAi_ActorSetSitMode: on the chair the sit locator marks, which the walk mesh knows nothing of. */
  private seatPlayer(): boolean {
    const me = this.session.player;
    const order = this.orders.get(me);
    if (!order || !("sit" in order) || !order.sit) return false;
    const spot = this.findLocator(me.get("location.group"), me.get("location.locator"));
    if (spot) this.player.pos = { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] };
    return true;
  }

  /** The seat or hiding place a scene has the player in. */
  get seat(): { group: string; locator: string } | null {
    const me = this.session.player;
    const order = this.orders.get(me);
    return order && "sit" in order && order.sit ? { group: me.get("location.group").toLowerCase(), locator: me.get("location.locator").toLowerCase() } : null;
  }

  /** Where the seats of this place are. */
  get seats(): { x: number; y: number; z: number; yaw: number }[] {
    return this.locators.filter((l) => l.groupName.toLowerCase() === "sit").map(({ matrix: m }) => ({ x: m[12], y: m[13], z: m[14], yaw: Math.atan2(m[8], m[10]) }));
  }

  /** Minutes since the year 0, by the game's calendar of even months. */
  get minutes(): number {
    const { year, month, day, hour, minute } = this.mapDate;
    return ((((year * 12 + month - 1) * DAYS_IN_MONTH + day - 1) * 24 + hour) * 60) + minute;
  }

  /** A friend's calendar is further on: so is this one, then. */
  passTime(minutes: number): void {
    const { day } = this.mapDate;
    this.mapDate.advance(0);
    const days = Math.floor(minutes / 1440);
    const months = Math.floor(days / DAYS_IN_MONTH);
    Object.assign(this.mapDate, { year: Math.floor(months / 12), month: (months % 12) + 1, day: (days % DAYS_IN_MONTH) + 1, hour: Math.floor((minutes % 1440) / 60), minute: minutes % 60 });
    this.pushDate();
    if (this.mapDate.day !== day) this.session.events?.post("NextDay", 0);
  }

  /** One stride towards someone else, at the pace the approach has. */
  private goAfter(person: Person, target: Vec3, run: boolean, dt: number): void {
    const walker = person.walker!;
    walker.chase(target, run ? RUN_SPEED : ERRAND_WALK_SPEED, dt);
    person.yaw = walker.yaw;
    person.character.animator.play(run ? "run" : "walk");
  }

  /** What a quest has someone do, instead of their ordinary life. */
  private updateOrder(person: Person, order: Order, distance: number, dt: number): void {
    const { walker, character } = person;
    const sheet = person.sheet!;
    // The main quest's people go to whoever is nearest, as all are in on it. Others come to the player they have business with.
    const company = !!this.coop?.avatars.size;
    if (order.kind === "dialog" && company) order.story ||= this.storyTalk(person, order.quest);
    const forAll = order.kind === "dialog" ? order.story : order.kind !== "follow" || this.storyTalk(person, order.quest);
    const pos = company && forAll ? this.nearestPlayer(person.pos) : this.player.pos;
    if (order.kind === "dialog" && order.to && order.to !== this.session.player && order.to !== sheet) {
      // A talk with another character (a French soldier to the shipyard owner): walks up, talks for a while, and that is the
      // whole of it. There is no conversation on the screen: only the player's own have one.
      const there = this.whereIs(order.to);
      order.left -= dt;
      if (!order.met && order.left > 0 && walker && there) {
        const step = approach((order.way ??= {}), person.pos, there);
        if (step !== "there") {
          this.goAfter(person, there, step === "run", dt);
          return;
        }
      }
      order.met = true; // out of time on the way, they talk from where they are
      if (walker && there) {
        walker.faceToward(there, dt);
        person.yaw = walker.yaw;
      }
      this.rest(person);
      order.talk = (order.talk ?? 0) - dt;
      if (order.talk <= 0) this.orderDone(sheet, order);
      return;
    }
    if (order.kind === "dialog") {
      order.left -= dt;
      const step = !order.met && order.left > 0 && walker ? approach((order.way ??= {}), person.pos, pos) : "there";
      if (step === "there") {
        order.met = true;
        if (this.status.dialog || this.shops?.ui.open || this.loading) return;
        // Out of time on the way they talk from where they are: LAi_tmpl_follow_Teleport puts them on their own spot. The
        // original's log has Leborio Drago do so in Oxbay_mine, 3.4 m from the player.
        this.traceTalk(sheet, order.to, person.pos, pos);
        this.orders.set(sheet, { kind: "stand", sit: order.sit });
        this.afterTalk = order.quest;
        void this.talk(person);
        return;
      }
      this.goAfter(person, pos, step === "run", dt);
      return;
    }
    if (order.kind === "goto") {
      const spot = this.findLocator(order.group, order.locator);
      const goal = spot ? { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] } : null;
      const speed = order.run ? RUN_SPEED : ERRAND_WALK_SPEED;
      if (goal && walker && !order.started) order.started = walker.goTo(goal, speed, ERRAND_ARRIVE);
      if (goal && walker && order.started && (order.turned ?? 0) < ERRAND_SET_OFF && order.left > 0) {
        order.turned = (order.turned ?? 0) + dt;
        order.left -= dt;
        walker.faceToward(goal, dt);
        person.yaw = walker.yaw;
        this.rest(person);
        return;
      }
      order.left -= dt;
      if (order.wait && order.wait > 0 && order.left > 0) {
        // LAi_tmpl_goto_BusyPos: they stand until the wait runs down to a second, then set off again.
        order.wait -= dt;
        this.rest(person);
        if (order.wait <= 1 && goal && walker) {
          order.wait = 0;
          order.started = walker.goTo(goal, speed, ERRAND_ARRIVE);
        }
        return;
      }
      if (goal && walker && order.started && walker.walking && order.left > 0 && this.goalTaken(person, goal)) {
        // Location.dll's goto step: within 2 m of a locator that someone else stands on, the walker posts
        // Location_CharacterBusyPos and waits; after a few such tries ((rand & 3) + 1 < tries) it gives up, and
        // LAi_tmpl_goto_FailureGoToPoint teleports them there and completes. So Massoni, sent to Oxbay_town's
        // reload12 while the player stands on it, is still on his way when the player goes through.
        order.busy = (order.busy ?? 0) + 1;
        if (Math.floor(Math.random() * 4) + 1 < order.busy) {
          walker.teleport(goal);
          person.pos = walker.pos;
          this.orderDone(sheet, order);
          return;
        }
        walker.walking = false;
        order.wait = 3 + Math.floor(Math.random() * 4) * 0.5; // chr.chr_ai.tmpl.wait = 3.0 + rand(4)*0.5
        this.rest(person);
        return;
      }
      if (walker && order.started && walker.walking && order.left > 0) {
        walker.update(dt, false);
        person.yaw = walker.yaw;
        character.animator.play(order.run ? "run" : "walk");
        return;
      }
      // Out of time on the way: LAi_tmpl_goto_Teleport puts them on the locator, then it completes. So does no way there at
      // all (the walk mesh has none from the prison cell to goto13): the prisoner Edgar ends up outside the bars.
      if ((order.left <= 0 || !order.started) && goal && walker) {
        walker.teleport(goal);
        person.pos = walker.pos;
      }
      this.orderDone(sheet, order);
      return;
    }
    if (order.kind === "follow") {
      // On the way to a word with the player any of them will do; an escort keeps to the one it goes with.
      const target = Number.isFinite(order.left) && order.to === this.session.player ? pos : this.whereIs(order.to);
      order.left -= dt;
      if (!target || !walker || order.left <= 0) return this.orderDone(sheet, order);
      const step = approach((order.way ??= {}), person.pos, target);
      if (step === "there") {
        if (Number.isFinite(order.left)) this.orderDone(sheet, order); // FollowEverywhere just keeps on
        else this.rest(person);
        return;
      }
      this.goAfter(person, target, step === "run", dt);
      return;
    }
    if (order.kind === "animation" && !order.quest && character.animator.has(order.clip)) {
      person.acting = false;
      character.animator.play(order.clip);
      return;
    }
    if (order.kind === "animation") {
      if (!order.started) person.acting = character.animator.play(order.clip, { loop: false, restart: true });
      order.started = true;
      order.left -= dt;
      if (order.left <= 0 || !person.acting || character.animator.finished) {
        person.acting = false;
        this.orderDone(sheet, order);
      }
      return;
    }
    if (order.kind === "afraid") {
      // LAi_ActorAfraid: every script that asks for it lets them move. LAi_type_actor has them so until the next order.
      const of = order.of && order.of !== this.session.player ? this.people.find((p) => p.sheet === order.of) : this.me;
      if (of && walker) this.flee(person, of, dt);
      else this.rest(person);
      return;
    }
    if (order.kind !== "stand") return;
    if (order.sit) {
      if (character.animator.has(SIT[0])) character.animator.rest(SIT);
      if (this.typeOf(person) === "sit") this.habitOf(person)?.update(dt);
      return;
    }
    if (walker && !isLying(person)) {
      walker.faceToward(pos, dt);
      person.yaw = walker.yaw;
    }
    if (!person.acting) this.rest(person);
    else if (character.animator.finished) person.acting = false;
  }

  /**
   * chr_ai.hp both ways, since fights run here and quests change it there. Then LAi_ProcessCheckMinHP, which quests
   * hang on, and which can itself put hp back.
   */
  private syncHp(sheet: Obj, fighter: Fighter, last: number): number {
    const script = Number(sheet.get("chr_ai.hp"));
    // A body freshly in the world is alive, whatever a death left on its sheet.
    // Scripts also write back what they read, rounded: that is no change, and must not undo a blow of this frame.
    if (sheet.get("chr_ai.hp") !== "" && !(Math.abs(script - last) < 1e-4) && !(Number.isNaN(last) && script <= 0)) {
      fighter.hp = script;
      const max = Number(sheet.get("chr_ai.hp_max"));
      if (max > 0) fighter.maxHp = max;
    } else if (toNumber(sheet.get("chr_ai.immortal")) && fighter.hp < last) {
      fighter.hp = last; // LAi_ApplyCharacterBladeDamage: no damage at all
    }
    sheet.set("chr_ai.hp", fighter.hp);
    if (sheet.has("chr_ai.hpchecker")) {
      this.session.events?.run("LAi_ProcessCheckMinHP", [sheet]);
      fighter.hp = Number(sheet.get("chr_ai.hp"));
    }
    // As it reads back: attributes round, and a fight's fractions must not look like a script's change.
    return Number(sheet.get("chr_ai.hp"));
  }

  private syncAllHp(): void {
    this.playerHp = this.syncHp(this.session.player, this.fighter, this.playerHp);
    if (this.coop?.guest) return;
    for (const person of this.people) {
      if (!person.sheet || person.dead) continue;
      person.syncedHp = this.syncHp(person.sheet, person.fighter, person.syncedHp);
      if (person.fighter.hp <= 0) this.killPerson(person); // LAi_KillCharacter
    }
  }

  /** Skills, rank, perks and what is in the player's hands, once a second, as any screen can change them. */
  private updateFitness(dt: number): void {
    this.fitClock -= dt;
    if (this.fitClock > 0) return;
    this.fitClock = 1;
    this.shops?.fitFighter(this.session.player, this.fighter);
  }

  /** The clock quests run on: posted events, LAi_QuestDelay, and a reaction asking to take the player somewhere. */
  private updateQuests(dt: number): void {
    void this.wearEquipment();
    this.updateFitness(dt);
    this.syncAllHp();
    this.updateAbsentActors(dt);
    this.updateLocators();
    if (this.castChanged) {
      this.castChanged = false;
      void this.recast().catch((e) => console.warn(e));
    }
  }

  /** Posted events and scripted journeys run everywhere, at sea and on the map too. */
  private updateEvents(dt: number): void {
    // LAi_group_UpdateAlarm
    this.session.vm.globals.set("lai_grp_playeralarm", this.groups.playerAlarm).set("lai_grp_alarmactive", this.groups.alarmActive ? 1 : 0);
    this.session.events?.update(dt);
    if (!this.coop?.holdsStory()) this.session.events?.run("LAi_QuestDelayProcess", [dt]);
    const trip = this.travel;
    if (!trip || this.loading || this.status.dialog || this.shops?.ui.open) return;
    this.travel = null;
    // A quest can send the player to an island too, which is out to sea (Story_GreenfordAssaultStarted: Oxbay, reload_4).
    const island = !this.table.has(trip.location.toLowerCase()) && this.shops?.island(trip.location);
    const going = island ? this.enterSea(trip.location, trip.locator) : this.enter(trip.location, trip.group, trip.locator);
    void going.catch((e) => this.onError?.(e as Error));
  }

  /** True while a dialog has handed over to a shop that is still loading. */
  get shopLaunching(): boolean {
    return this.shopOpening;
  }

  /** Developer aid, not in the original: main.ts only offers it on localhost. Nothing hurts the player or their ship. */
  godMode = false;

  toggleGodMode(): void {
    this.godMode = !this.godMode;
    this.applyGodMode();
    this.showMessage(this.godMode ? "Invulnerable: on." : "Invulnerable: off.");
  }

  /** Kept up every frame, since the fighter and the flagship are made anew with each location and battle. */
  private applyGodMode(): void {
    const fighter = this.fighter;
    if (this.godMode) {
      fighter.immortal = true;
      if (fighter.hp < fighter.maxHp) fighter.hp = fighter.maxHp;
    } else if (fighter.immortal && !toNumber(this.session.player.get("chr_ai.immortal"))) {
      fighter.immortal = false;
    }
    if (this.flagship) this.flagship.invulnerable = this.godMode;
  }

  /** Developer aid, not in the original: main.ts only offers it on localhost. */
  maxGold(): void {
    this.session.player.set("money", MAX_GOLD);
    this.showMessage("Gold set to the maximum.");
  }

  /** qmIsNoReload: between StartQuestMovie and EndQuestMovie no door opens. */
  get inScene(): boolean {
    return toNumber(this.session.vm.globals.get("questmovieprocess") as Value ?? 0) > 0 && toNumber(this.session.vm.call("qmIsNoReload", [])) !== 0;
  }

  /** And InterfaceStates.Buttons.Save.enable is what the innermost scene's noSave says, which reads the wrong way round. */
  private get sceneLetsSave(): boolean {
    const { globals } = this.session.vm;
    const deep = toNumber(globals.get("questmovieprocess") as Value ?? 0);
    return deep <= 0 || toNumber((globals.get("questmoviestack") as Obj).get(`L${deep - 1}.noSave`)) !== 0;
  }

  /** mainmenu.c: no saving at sea or during a boarding. The world map holds no saved state here either. */
  get canSave(): boolean {
    return !!this.mesh && !this.helm && !this.mapShip && !this.boarding && !this.prize && this.respawn <= 0 && !this.loading && this.sceneLetsSave;
  }

  /** What the save screen asked for as it closed. */
  async applySaveRequest(): Promise<void> {
    const request = this.shops?.saveRequest;
    if (!request) return;
    this.shops!.saveRequest = null;
    if (request.kind === "save") await this.saveGame(request.name, request.describe);
    else await this.loadGame(request.name);
  }

  /** The scrshoter of interface.c: the screen as it is when the menu comes up, without the interface, for a save's picture. */
  takePicture(): void {
    this.picture = undefined;
    if (!this.canSave) return;
    this.draw(); // what was drawn is gone from the canvas once the browser has shown it
    const small = document.createElement("canvas");
    small.width = small.height = PICTURE_SIZE;
    const context = small.getContext("2d");
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(this.renderer.domElement, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    this.picture = small.toDataURL("image/jpeg", 0.85);
  }
  private picture: string | undefined;

  private async saveGame(name: string, describe: string): Promise<void> {
    const { shops } = this;
    const data = this.saveData();
    if (!shops?.store || !data) return;
    await shops.store.write({ name, describe, time: new Date().toLocaleString(), size: data.length, picture: this.picture }, data);
    this.showMessage("Game saved.");
  }

  /** The game as it stands, as a save holds it. */
  saveData(): string | null {
    const { shops, location, player } = this;
    if (!shops || !location) return null;
    const defIndex = new Map(this.peopleDefs.map((d, i) => [d, i]));
    const wounds = new Map<number, number>();
    for (const [def, hp] of this.wounds) wounds.set(defIndex.get(def) ?? -1, hp);
    for (const person of this.people) {
      if (!person.sheet) continue;
      const i = defIndex.get(person.def) ?? -1;
      if (person.dead) wounds.set(i, 0);
      else if (person.fighter.hp < person.fighter.maxHp) wounds.set(i, person.fighter.hp);
    }
    const sheets: SavedGame["sheets"] = {};
    for (const [def, sheet] of this.sheets) sheets[defIndex.get(def) ?? -1] = dumpObj(sheet);
    const { year, month, day, hour, minute } = this.mapDate;
    const { stores, towns } = shops.savedTables;
    const saved: SavedGame = {
      version: SAVE_VERSION,
      world: {
        location: location.id,
        x: player.pos.x,
        y: player.pos.y,
        z: player.pos.z,
        yaw: player.viewYaw,
        shipAt: this.shipAt,
        hp: this.fighter.hp,
        maxHp: this.fighter.maxHp,
        groups: this.groups.save(),
        date: { year, month, day, hour, minute },
        wounds: [...wounds],
        orders: [...this.orders].map(([who, o]) => [this.session.characters.indexOf(who), packOrder(o, this.session.characters)]),
        places: this.people.flatMap((p): [number, number, number, number, number][] => (p.sheet && p.walker && !p.dead ? [[this.session.characters.indexOf(p.sheet), p.pos.x, p.pos.y, p.pos.z, p.yaw]] : [])),
      },
      player: dumpObj(this.session.player),
      sheets,
      stores: stores.map(dumpObj),
      towns: dumpObj(towns),
      script: this.dumpScript(),
      mapSeen: shops.mapSeen,
    };
    return JSON.stringify(saved);
  }

  private async loadGame(name: string): Promise<void> {
    const data = await this.shops?.store?.read(name);
    if (!data) return this.showMessage("That save could not be read.");
    if (await this.loadData(data)) this.showMessage("Game loaded.");
    else this.showMessage("That save is from another version.");
  }

  /** Goes on from what saveData gave. False if it is another version's. */
  async loadData(data: string): Promise<boolean> {
    const { shops } = this;
    const saved = JSON.parse(data) as SavedGame;
    if (!shops || saved.version !== SAVE_VERSION) return false;
    this.coop?.quit(); // another story than the lobby's
    const { world } = saved;
    this.flagship = null; // or enter would write the ship left behind over the one just loaded
    this.over = false;
    this.shipLost = 0;
    this.boarding = null;
    this.prize = null;
    this.ransacking = false;
    restoreObj(this.session.player, saved.player);
    this.restoreScript(saved.script);
    this.session.vm.call("ResetQuestMovie", []); // as the original does on every load
    this.orders.clear();
    for (const [i, clip] of world.poses ?? []) {
      const who = this.session.characters[i];
      if (who) this.orders.set(who, { kind: "animation", clip, quest: "", left: Infinity });
    }
    for (const [i, order] of world.orders ?? []) {
      const who = this.session.characters[i];
      if (who) this.orders.set(who, unpackOrder(order, this.session.characters));
    }
    this.travel = null;
    this.afterTalk = "";
    this.heldTalks = [];
    this.fightLocked = false;
    this.peopleDefs.forEach((def, i) => {
      const sheet = this.sheets.get(def);
      if (sheet && saved.sheets[i]) restoreObj(sheet, saved.sheets[i]);
    });
    const { stores, towns } = shops.savedTables;
    saved.stores.forEach((s, i) => stores[i] && restoreObj(stores[i], s));
    restoreObj(towns, saved.towns);
    if (saved.mapSeen) await shops.restoreMapSeen(saved.mapSeen);
    shops.restoreBoxes(Object.fromEntries(Object.entries(saved.boxes ?? {}).map(([key, s]) => [key, (place: Obj) => restoreObj(place, s)])));
    this.shipAt = world.shipAt;
    if (world.groups) {
      this.groups.forget();
      this.groups.load(world.groups);
    } else for (const [key, relation] of world.groupRelations ?? []) this.groups.setRelation(...(key.split("|") as [string, string]), relation);
    Object.assign(this.mapDate, world.date);
    this.pushDate();
    this.fighter.hp = world.hp;
    this.fighter.maxHp = world.maxHp;
    this.people = []; // the people on screen are about to go, and must not write their wounds back
    this.wounds.clear();
    for (const [i, hp] of world.wounds) if (this.peopleDefs[i]) this.wounds.set(this.peopleDefs[i], hp);
    this.respawn = 0;
    this.oneShot = false;
    this.player.acting = false;
    this.player.fighting = false;
    // LocAi_Init puts the officers round the locator the player came in at (reload1 -> officers reload1_1), which the save
    // keeps on the player's sheet: entered without it, they had no place to stand and were gone after a load.
    const came = this.session.player;
    this.restoring = true;
    try {
      await this.enter(world.location, came.get("location.group") || "reload", came.get("location.locator") ?? "");
    } finally {
      this.restoring = false;
    }
    // MSG_LOCATION_TLPCHRPOSITIONS: everyone back where they stood.
    for (const [i, x, y, z, yaw] of world.places ?? []) {
      const person = this.people.find((p) => p.sheet && p.sheet === this.session.characters[i]);
      if (!person?.walker) continue;
      person.walker.teleport({ x, y, z });
      person.walker.yaw = yaw;
      person.pos = person.walker.pos;
      person.yaw = yaw;
    }
    if (this.mesh) this.player.place(this.mesh, { x: world.x, y: world.y, z: world.z }, world.yaw);
    return true;
  }

  /** XI_ConvertString, for the interface. */
  convertString(key: string): string {
    return this.session.strings.get(key.toLowerCase()) ?? key;
  }

  /** The script asked for a shop while it ran, and the shopkeeper stays put until it is closed. */
  async openPendingShop(): Promise<void> {
    if (!this.shops) return;
    this.shopOpening = true;
    try {
      await this.shops.launchPending();
    } catch (e) {
      console.warn("The shop did not open", e);
      if (this.shops.ui.open) this.shops.ui.close();
    } finally {
      this.shopOpening = false;
    }
  }

  /** A key or a click on a shop screen. A script failure closes it rather than trapping the player. */
  shopCommand(node: string, command: string): void {
    const ui = this.shops?.ui;
    if (!ui?.open) return;
    try {
      // Esc must always do something, even with a button selected that has since been switched off.
      const usable = ui.node(node);
      if (command === "deactivate" && (!usable?.use || !usable.selectable || ui.itemsOpen)) return ui.cancel();
      ui.select(node);
      const page = ui.nodes;
      ui.command(node, command);
      // Some controls take the command and do nothing with it, as the items screen's Equip button does.
      if (command === "deactivate" && ui.open && ui.nodes === page && ui.current === node) ui.cancel();
    } catch (e) {
      console.warn(e);
      ui.close();
    }
  }

  /** Runs a mouse action on a screen. As with shopCommand, a script failure closes it. */
  shopAction(action: () => void): void {
    try {
      action();
    } catch (e) {
      console.warn(e);
      this.shops?.ui.close();
    }
  }

  /** Leaves a conversation whatever state its script is in. */
  closeDialog(): void {
    if (this.coop?.leaveTalk()) return;
    this.session.exit();
    this.status.dialog = null;
  }

  /** Follows answer `index`. The dialog closes itself on the script's DialogExit. */
  chooseAnswer(index: number, from = 0): void {
    if (this.coop && !from && !this.coop.mayAnswer(index)) return;
    const link = this.status.dialog?.links[index];
    const next = link ? this.session.choose(link.go) : null;
    const speaker = this.status.dialog?.speaker ?? "";
    const head = this.status.dialog?.head ?? "";
    this.status.dialog = next ? { ...next, speaker, head } : null;
    if (!next) void this.openPendingShop();
  }

  /** The player's fight logic that runs every frame, and coming back after a death. */
  private updateFight(dt: number): void {
    const f = this.fighter;
    // Character::CheckAttackHit counts the hit reaction as still blocking.
    const clip = this.character?.animator.actionName;
    f.blocking = clip === "block" || clip === "block_hit";
    this.gunReady = Math.min(1, this.gunReady + dt / gunReloadSeconds(f));
    if (f.hp > 0) {
      f.hp = Math.min(f.maxHp, f.hp + REGEN_PER_SECOND * dt + this.physic(this.session.player, dt));
      if (f.hp <= 0) this.playerHit(false, true); // of poison
    }
    this.status.hp = f.hp;
    this.status.maxHp = f.maxHp;
    if (this.down) this.respawn = DEATH_SECONDS; // until a friend helps, or the time is up
    else if (this.respawn > 0) {
      this.respawn -= dt;
      if (this.respawn <= 0 && !this.over) this.endGame(this.boarding ? "boarding" : "land"); // LAi_event_GameOver
    }
  }

  /** Lying, with friends about who can help. */
  private down = false;

  /** Up again, with this much of their health. */
  stand(share: number): void {
    this.down = false;
    this.respawn = 0;
    this.fighter.hp = Math.max(1, this.fighter.maxHp * share);
    this.session.player.set("chr_ai.hp", this.fighter.hp);
    this.playerHp = this.fighter.hp;
    this.oneShot = false;
    this.player.acting = false;
    this.showMessage("");
  }

  /** The alarm is over: back to normal life, and guards back to their posts. */
  private calmDown(person: Person): void {
    person.hostile = false;
    person.fright = null;
    person.fighter.blocking = false;
    person.blockTime = 0;
    if (person.bladeOut) {
      person.bladeOut = false;
      person.character.setSlot("blade", "Saber_belt");
      person.acting = person.character.animator.play("Fight to normal", { loop: false, restart: true });
    }
    if (!["citizen", "patrol", "waitress", "barman"].includes(this.typeOf(person))) {
      person.walker?.goTo(person.walker.home, RUN_SPEED);
    }
    person.habit?.calmed();
  }

  /** Merchants, barmen, waitresses and beggars stay where they are, turned as they were, and shake. */
  private cower(person: Person): void {
    const { animator } = person.character;
    if (person.acting) {
      if (!animator.finished) return;
      person.acting = false;
    }
    if (person.walker) person.walker.walking = false;
    if (animator.has("afraid")) animator.play("afraid");
    else this.rest(person);
  }

  /** A citizen without a blade (Fright). */
  private flee(person: Person, enemy: object, dt: number): void {
    const { character } = person;
    const walker = person.walker!;
    const at = this.groupsWorld.pos(enemy);
    if (person.acting) {
      if (!character.animator.finished) return;
      person.acting = false;
    }
    if (!person.fright || person.fright.over || person.fright.of !== enemy) {
      walker.walking = false;
      person.fright = new Fright({
        roll: (max) => this.habitRoll(max),
        woman: person.sheet?.get("sex") === "woman",
        distance: () => {
          const from = this.groupsWorld.pos(enemy);
          return Math.hypot(from.x - person.pos.x, from.y - person.pos.y, from.z - person.pos.z);
        },
        run: (fast, again) => {
          const { fright, gotos } = person;
          if (!gotos.length || !fright) return false;
          if (!again || !fright.to) fright.to = gotos[this.habitRoll(gotos.length - 1)];
          return walker.goTo(fright.to, fast ? RUN_SPEED : WALK_SPEED);
        },
        moving: () => walker.walking,
        halt: () => void (walker.walking = false),
      });
    }
    const fright = person.fright!;
    fright.of = enemy;
    fright.update(dt, !!fright.fled);
    fright.fled = fright.state === "escape" && walker.flee(at, RUN_SPEED, dt);
    if (walker.walking) walker.update(dt, false);
    else if (fright.state === "afraid") walker.faceToward(at, dt);
    person.yaw = walker.yaw;
    const { animator } = character;
    if (fright.state === "escape" || (walker.walking && walker.speed > 2)) animator.play("run");
    else if (walker.walking) animator.play("walk");
    else if (fright.state === "afraid" && animator.has("afraid")) animator.play("afraid");
    else this.rest(person);
  }

  /** Characters stand apart: the engine keeps them out of each other's radius. */
  private spreadCrowd(dt: number): void {
    const { people } = this;
    for (let i = 0; i < people.length; i++) {
      const a = people[i];
      if (a.dead || !a.walker) continue;
      for (let j = i + 1; j < people.length; j++) {
        const b = people[j];
        if (b.dead || !b.walker) continue;
        // People at their posts hold still and let walkers go round them.
        if (!a.walker.walking && !b.walker.walking && !a.hostile && !b.hostile) continue;
        const dx = a.pos.x - b.pos.x;
        const dz = a.pos.z - b.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= PERSONAL_SPACE || d < 1e-3 || Math.abs(a.pos.y - b.pos.y) > 1.5) continue;
        const push = (Math.min(1.5, PERSONAL_SPACE - d) * dt * 2) / d;
        if (a !== this.speaker) a.walker.nudge(dx * push, dz * push);
        if (b !== this.speaker) b.walker.nudge(-dx * push, -dz * push);
      }
    }
  }

  /** The LAi fight template, simplified: close in, then swing or block on a cooldown. */
  private fightPlayer(person: Person, distance: number, dt: number, at: Vec3 = this.player.pos): void {
    const { walker, character } = person;
    const animator = character.animator;
    person.cooldown -= dt;
    if (person.blockTime > 0) {
      person.blockTime -= dt;
      if (walker) {
        walker.faceToward(at, dt);
        person.yaw = walker.yaw;
      }
      if (person.blockTime > 0) {
        if (animator.actionName !== "block_hit" || animator.finished) animator.play("block");
        return;
      }
      person.acting = false;
      person.fighter.blocking = false;
    }
    const { fastEnemies, attackOnTheMove } = this.rules;
    if (person.acting) {
      // Not in the original, whose fighters stand to strike: with the rule on they keep after whoever runs from the blow.
      if (attackOnTheMove && !animator.finished && distance > FIGHT_REACH * 0.7 && /^attack/i.test(animator.actionName)) {
        walker?.chase(at, config.combatMoveSpeed, dt);
        if (walker) person.yaw = walker.yaw;
      }
      if (!animator.finished) return;
      person.acting = false;
    }
    if (!person.bladeOut) {
      person.acting = animator.play("Normal to fight", { loop: false, restart: true });
      person.bladeOut = !person.acting;
      return;
    }
    this.npcAim(person, distance, dt);
    if (person.acting) return;
    if (distance > FIGHT_REACH) {
      // As fast as a player runs, and as they sprint when they are getting away.
      const speed = !fastEnemies ? RUN_SPEED : config.runSpeed * (distance > SPRINT_AFTER ? config.sprintMultiplier : 1);
      walker?.chase(at, speed, dt);
      if (walker) person.yaw = walker.yaw;
      if (attackOnTheMove && distance < FIGHT_REACH + LUNGE_REACH && person.cooldown <= 0 && Math.random() < npcRates(person.fighter).attack * dt) {
        person.acting = true;
        person.cooldown = NPC_ATTACK_GAP + Math.random() * NPC_ATTACK_GAP;
        animator.play(`attack_${1 + Math.floor(Math.random() * 4)}`, { loop: false, restart: true });
        return;
      }
      animator.play("fight run", { speed: speed / RUN_SPEED });
      // One that runs on the spot (the walk mesh gives no way to a foe who is another's target) is put at the foe's side.
      const mark = person.chaseMark;
      if (!mark || mark.distance - distance > 0.25) person.chaseMark = { distance, time: 0 };
      else if ((mark.time += dt) > 3 && person.foe && walker && Math.abs(at.y - person.pos.y) < 2.5) {
        const away = Math.atan2(person.pos.x - at.x, person.pos.z - at.z);
        sbsTrace(`unstuck: ${person.def.name} ran on the spot for 3 s after ${person.foe.def.name}`);
        walker.teleport({ x: at.x + Math.sin(away) * FIGHT_REACH * 0.8, y: at.y, z: at.z + Math.cos(away) * FIGHT_REACH * 0.8 });
        person.pos = walker.pos;
        person.chaseMark = undefined;
      }
      return;
    }
    person.chaseMark = undefined;
    if (walker) {
      walker.faceToward(at, dt);
      person.yaw = walker.yaw;
    }
    // NPC_Event_GetAttackActive and GetDefenceActive are chances per second. The blow of a swing tells them when to parry.
    const rates = npcRates(person.fighter);
    const swung = !person.foe && /^attack/i.test(this.character?.animator.actionName ?? "");
    if (Math.random() < rates.defence * dt * (swung ? PARRY_ALERT : 1)) {
      person.fighter.blocking = true;
      person.blockTime = blockSeconds(person.fighter);
      animator.play("block");
    } else if (person.cooldown <= 0 && Math.random() < rates.attack * dt) {
      person.acting = true;
      // Not measured against the original: a breath between blows, so a crowd does not swing every time its clip ends.
      person.cooldown = NPC_ATTACK_GAP + Math.random() * NPC_ATTACK_GAP;
      animator.play(`attack_${1 + Math.floor(Math.random() * 4)}`, { loop: false, restart: true });
    } else animator.play("fight stand_1");
  }

  /**
   * NPC_Event_GetFireActive: a pistol out of reach of the blade, if it is loaded, they are good enough to use it, and
   * nothing stands between them. Shots use up a charge as anyone's do, by LAi_GunReloadSpeed.
   */
  private npcAim(person: Person, distance: number, dt: number): void {
    const { fighter } = person;
    person.gunReady = Math.min(1, (person.gunReady ?? 1) + dt / gunReloadSeconds(fighter));
    if (person.foe || person.gunReady < 1 || distance > GUN_RANGE || !person.gunCarried) return;
    const rates = npcRates(fighter);
    if (!rates.canFire || Math.random() >= rates.fire * dt || !this.sees(person)) return;
    if (person.character.animator.play("ShotFast", { loop: false, restart: true })) {
      person.acting = true;
      person.gunReady = 0;
    }
  }

  /** The shot on the clip's Fire frame: LAi_ApplyCharacterFireDamage, on the player. */
  private npcShot(person: Person): void {
    this.sound.play("pistol_shot", person.pos);
    if (this.coop?.guest) return;
    const mate = person.foe?.remote !== undefined ? (person.foe as Avatar) : null;
    const { pos } = mate ?? this.player;
    if (Math.hypot(person.pos.x - pos.x, person.pos.z - pos.z) > GUN_RANGE || !this.sees(person, pos)) return;
    if (mate) {
      this.groups.attack(person, mate);
      return this.coop?.struck(mate, person, true);
    }
    if (this.respawn > 0) return;
    this.groups.attack(person, this.me);
    this.shotBy(person);
  }

  /** Someone's shot is aimed well enough to have a chance at the player. */
  shotBy(person: Person): void {
    const { pos } = this.player;
    const range = Math.hypot(person.pos.x - pos.x, person.pos.z - pos.z);
    const hit = gunHit(person.fighter, this.fighter, Math.max(0, 1 - range / GUN_RANGE));
    if (hit.damage > 0) this.playerHit(false, hit.killed);
  }

  /** The walls between two pairs of eyes, as CharacterVisibleCheck looks. */
  private sees(person: Person, pos: Vec3 = this.player.pos): boolean {
    return this.clearBetween(person.pos, pos);
  }

  private clearBetween(from: Vec3, pos: Vec3): boolean {
    const eye = new THREE.Vector3(from.x, from.y + EYE_HEIGHT, from.z);
    const to = new THREE.Vector3(pos.x, pos.y + EYE_HEIGHT, pos.z).sub(eye);
    const distance = to.length();
    if (distance < 0.01) return true;
    this.raycaster.set(eye, to.normalize());
    this.raycaster.far = distance;
    return !this.colliders.some((c) => this.raycaster.intersectObject(c, false).length > 0);
  }

  get locationCount(): number {
    return this.table.size;
  }

  /** Every location the scripts define, for travel and for the test harness. */
  get locationIds(): string[] {
    return [...this.table.values()].map((l) => l.id);
  }

  async enter(locationId: string, group: string, name: string): Promise<void> {
    const def = this.table.get(locationId.toLowerCase());
    if (!def) throw new Error(`no location ${locationId}`);
    if (this.status.dialog) this.closeDialog(); // a talk stays where it was: open, it would hold up every scene from here on
    this.coop?.leaving();
    this.loading = true;
    this.loggedOff.clear();
    this.cameraSpot = null; // a new place starts with the camera behind the player (locCameraInit)
    this.cameraEye = null;
    this.player.pitch = START_PITCH; // LoadLocation makes a new locationcamera, which knows nothing of the last one's angle
    if (this.scope) this.toggleSpyglass();
    await this.fadeOut(def.attrs.str("image") ?? "loading\\battle.tga", RELOAD_FADE); // locations.c, Locations[].image
    if (this.location) this.session.events?.fire(LOCATION_UNLOAD);
    this.inLocators.clear();
    this.inReload.clear();
    this.reloadLogged = false;
    this.reloadLock = group.toLowerCase() === "reload" ? name.toLowerCase() : "";
    this.session.vm.globals.set("bseaactive", 0);
    if (this.flagship && !this.flagship.sinking) this.saveShip(this.flagship, this.session.player);
    this.passLocationTime();
    const locked = def.attrs.str("lockWeather");
    if (locked) this.session.vm.entry("SetNextWeather", [locked]);
    await this.chooseWeather(false, def.outdoors ? { sea: def.hasSea } : null, this.boarding ? `${this.boarding.battle}:${def.id.toLowerCase()}` : def.id.toLowerCase());
    this.helm = null;
    this.mapShip = null;
    this.flagship = null;
    this.enemies = [];
    this.shots = [];
    this.encounters = [];
    this.storms = [];
    this.shipModel = null;
    this.moorings = [];
    this.mooring = null;
    this.setViewDistance(LAND_VIEW_DISTANCE);
    await this.embodyPlayer();
    if (this.character) this.character.group.visible = true;
    const base = `RESOURCE/MODELS/${def.modelsPath}`;
    const walk = this.night ? (def.nightPatch ?? def.patch) : def.patch;
    const patch = walk ? await gameFile(`${base}/${walk}.ptc`) : null;
    if (!patch) throw new Error(`location ${def.id} has no walk mesh`);
    const locatorFile = def.locators ? await gameFile(`${base}/${def.locators}.gm`) : null;

    this.applyAtmosphere(def);
    const live = storyLocation(this.session, def.id);
    const { models: list, setups } = live?.has("models") ? liveModels(live, this.night) : { models: this.night ? def.nightModels : def.models, setups: def.setups };
    const backdrop = def.back ? `${def.back}${this.insideBack}` : null;
    const [models, back, grass, shoreMap] = await Promise.all([
      Promise.all(list.map((m) => loadStaticModel(`${base}/${m}`, this.lightingName, "", this.lighting))),
      backdrop ? loadStaticModel(`${base}/${backdrop}`, this.lightingName, "", this.lighting) : null,
      def.grass ? loadGrass(`${base}/${def.grass}`, this.lighting, this.time) : Promise.resolve(null),
      def.hasSea ? loadShoreMap(`RESOURCE/foam/${def.modelsPath}/${def.id}.ini`) : null,
      def.hasSea ? this.loadWaterRings() : undefined,
    ]);

    this.clearLevel();
    this.shoreMap = shoreMap;
    this.cameraGap = this.cameraZoom || ZOOM_MIN; // BornCamera
    if (back) this.level.add(back.group); // scenery past the glass, which nobody can reach
    models.forEach((model, i) => {
      if (!model) return;
      const setup = setups.get(list[i]);
      if (setup) applyModelSetup(model.group, setup, this.time);
      this.level.add(model.group);
      if (def.hasSea && setup?.foam) this.addShoreMeshes(model.group);
      const geometry = collisionGeometry(model.gm);
      if (geometry) {
        geometry.computeBoundsTree();
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        this.colliders.push(mesh);
      }
    });
    if (grass) this.level.add(grass);

    this.mesh = new WalkMesh(parsePtc(patch));
    this.location = def;
    this.shops?.setLocation(def.id, def.attrs.str("townsack") ?? undefined, def.attrs.str("id.label"));
    this.session.player.set("location", def.id).set("location.group", group).set("location.locator", name);
    this.locators = locatorFile ? parseGm(locatorFile).labels : [];
    models.forEach((model, i) => {
      const setup = setups.get(list[i]);
      if (model && setup) this.placeModel(model.group, setup);
    });
    this.shops?.loadBoxes(def.id, this.locators.filter((l) => l.groupName.toLowerCase() === "box").map((l) => l.name));
    await this.layGroundItems(def);
    await this.buildEnvironment(def);
    await this.placeLights();
    await this.mooredShip();
    // The location's own load event can run a quest that places someone by the player (PlaceCharacter: the nearest
    // free locator to the player): the locators are known and the player stands at the door by then, as in the original.
    const loadPlace = storyLocation(this.session, def.id);
    if (loadPlace) {
      this.publishLocators(loadPlace);
      this.session.vm.globals.set("loadedlocation", loadPlace);
      this.session.vm.call("CreateParticles", [loadPlace]); // smoke, hearths, candles and torches, by the game's own script
    }
    // Nowhere named to stand is the first entrance, and that door is the one to lock, or the player walks straight out of it.
    if (!this.findLocator(group, name)) this.reloadLock = def.reloads[0]?.name.toLowerCase() ?? "";
    const entry = this.findLocator(group, name) ?? this.findLocator("reload", def.reloads[0]?.name ?? "");
    if (entry) this.player.place(this.mesh, { x: entry.matrix[12], y: entry.matrix[13], z: entry.matrix[14] }, Math.atan2(entry.matrix[8], entry.matrix[10]));
    // LoadLocation has the officers in the new place (LocAi_Init) before it posts the load event, whose QuestsCheck can wait
    // for one of them to arrive somewhere (Artois Voysey at Conceicao_port: Artois_missed).
    if (!this.restoring) {
      this.clearFantoms();
      this.initGroups();
      this.restoreAshore();
    }
    await this.coop?.arriving(this.boarding ? `${this.boarding.battle}:${def.id.toLowerCase()}` : def.id.toLowerCase());
    this.placeOfficers(def);
    this.placeFollowers(def);
    this.captured = toNumber(this.session.vm.call("IsLocationCaptured", [def.id])) !== 0;
    this.session.events?.fire(LOCATION_LOAD);
    await this.shops?.openMapLocation(def.attrs.str("worldmap") ?? "");
    // CreateAnimals: a flock at each seagull locator, where the location has weather.
    const gullSpots = this.locators.filter((l) => l.groupName.toLowerCase() === "seagull").map((l) => ({ x: l.matrix[12], z: l.matrix[14] }));
    const sky = storyLocation(this.session, def.id)?.get("environment.weather") === "true";
    if (gullSpots.length && sky) await this.releaseGulls(gullSpots);
    // CreateAnimals: butterflies in the jungle, on the same days the gulls fly.
    if (storyLocation(this.session, def.id)?.get("type") === "jungle" && this.fairWeather()) await this.releaseButterflies();
    await this.releaseWildlife(storyLocation(this.session, def.id)?.get("type") ?? "");
    await this.spawnPeople(def);

    const spot = this.findLocator(group, name) ?? this.findLocator("reload", def.reloads[0]?.name ?? "");
    const m = spot?.matrix;
    const p = m ? { x: m[12], y: m[13], z: m[14] } : { x: 0, y: 0, z: 0 };
    this.player.place(this.mesh, p, m ? Math.atan2(m[8], m[10]) : 0);
    this.player.water = def.hasSea ? (this.sea?.waves ?? null) : null;
    this.status.location = def.attrs.str("id.label") ?? def.id;
    this.showMessage(this.status.location); // the log line, as there is no fixed place label
    this.startLocationSound(def);
    this.loading = false;
    this.coop?.arrived();
    this.faderReady = true;
    this.fadeIn(RELOAD_FADE);
  }

  /** SetSchemeForLocation and SetStaticSounds in sound.c. */
  private startLocationSound(def: LocationDef): void {
    const { schemes, music } = schemesFor(def.attrs.str("type"));
    this.sound.setSchemes(schemes);
    this.peacefulMusic = music;
    this.alarmed = false;
    this.sound.setMusic(music);
    for (const l of this.locators) {
      if (l.groupName.toLowerCase() !== "sound") continue;
      const type = l.name.slice(0, -3);
      if (type !== "nightinsects" && type !== "tree") {
        void this.sound.addStaticLoop(type, { x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] });
      }
    }
  }

  /** Sound_OnAlarm: battle music while a group here is out for the player. */
  private updateAlarm(): void {
    const alarmed = this.groups.alarmActive;
    if (alarmed === this.alarmed) return;
    this.alarmed = alarmed;
    this.sound.setMusic(alarmed ? "music_bitva" : this.peacefulMusic);
  }

  /** Jump and landing are driven by the controller, not by clip events. */
  private updateMoveSounds(): void {
    const { air, pos } = this.player;
    if (air !== this.wasAir) this.sound.play(air ? "jump" : "clothes", pos);
    this.wasAir = air;
  }

  /** RandItems_OnLoadLocation's models, each at its locator as MSG_MODEL_SET_POSITION puts it. */
  private async layGroundItems(def: LocationDef): Promise<void> {
    this.groundItems = [];
    const spots = this.locators.filter((l) => l.groupName.toLowerCase() === "randitem");
    const items = this.shops?.loadRandItems(def.id, spots.map((l) => l.name), (locator) => def.attrs.str(`items.${locator}`) || undefined) ?? [];
    for (const item of items) {
      const spot = spots.find((l) => l.name.toLowerCase() === item.locator)!;
      this.groundItems.push({ slot: item.slot, ...(await this.layItem(item.folder, item.model, spot)) });
    }
    // Item_OnLoadLocation: what quests have left about, and what was put down at a button.
    for (const item of this.shops?.questItemsAt(def.id) ?? []) {
      const spot = this.locators.find((l) => l.name.toLowerCase() === item.locator.toLowerCase());
      if (!spot) continue;
      const laid = await this.layItem(item.folder, item.model, spot);
      if (!item.placed) this.groundItems.push({ slot: 0, quest: item.index, ...laid });
    }
  }

  /**
   * MSG_MODEL_SET_POSITION at the locator. 23 of the items name a model that is only in Ammo, with the weapons in the
   * hand. The original draws nothing for those, which leaves a pick-up nobody can see, so they use that one.
   */
  private async layItem(folder: string, name: string, spot: GmLabel): Promise<Pick<GroundThing, "x" | "y" | "z" | "object">> {
    const model =
      (await loadStaticModel(`RESOURCE/MODELS/${folder}/${name}`, "", folder, this.lighting, "lit")) ??
      (await loadStaticModel(`RESOURCE/MODELS/Ammo/${name}`, "", "Ammo", this.lighting, "lit"));
    if (model) {
      model.group.matrixAutoUpdate = false;
      model.group.matrix.fromArray(spot.matrix);
      this.level.add(model.group);
    }
    return { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14], object: model?.group ?? null };
  }

  /** Item_OnPickItem. The model fades out over a second, as MSG_MODEL_BLEND does. */
  private pickGroundItem(item: GroundThing): void {
    const { location, shops } = this;
    if (!location || !shops) return;
    const said = item.quest !== undefined ? shops.pickQuestItem(item.quest) : shops.pickRandItem(location.id, item.slot);
    if (!said) return;
    if (item.object) {
      item.object.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        // Each model loads its own, but they hold shared uniforms and a mesh can hold several.
        o.material = ([o.material].flat() as THREE.ShaderMaterial[]).map((m) => {
          const own = m.clone();
          own.transparent = true;
          return own;
        });
      });
      this.fadingItems.push({ object: item.object, left: ITEM_FADE_SECONDS });
    }
    this.groundItems = this.groundItems.filter((g) => g !== item);
    this.showMessage(said);
  }

  private updateFadingItems(dt: number): void {
    this.fadingItems = this.fadingItems.filter((item) => {
      item.left -= dt;
      if (item.left <= 0) {
        this.level.remove(item.object);
        return false;
      }
      item.object.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        for (const m of [o.material].flat() as THREE.ShaderMaterial[]) m.uniforms.blend.value = item.left / ITEM_FADE_SECONDS;
      });
      return true;
    });
  }

  /** MSG_LOCATION_MODEL_SET_POS and SET_ROT: a model that stands at a locator, turned as the script says. */
  private placeModel(group: THREE.Object3D, setup: ModelSetup): void {
    const { locator, rotate } = setup;
    if (rotate) group.rotation.set(rotate[0], rotate[1], rotate[2]);
    if (!locator) return;
    const spot = this.locators.find((l) => l.groupName.toLowerCase() === locator.group.toLowerCase() && l.name.toLowerCase() === locator.name.toLowerCase());
    if (spot) group.position.set(spot.matrix[12], spot.matrix[13], spot.matrix[14]);
  }

  private addShoreMeshes(group: THREE.Object3D): void {
    this.hasShoreMeshes = true;
    group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.layers.enable(1);
    });
  }

  private clearLevel(): void {
    this.hasShoreMeshes = false;
    this.shoreMap?.texture.dispose();
    this.shoreMap = null;
    for (const sprite of this.ambientClouds?.sprites.flat(2) ?? []) sprite.material.dispose();
    this.ambientClouds = null;
    this.fadingItems = [];
    this.butterflies = null;
    this.wildlife?.dispose();
    this.creatures?.dispose();
    this.creatures = null;
    this.wildlife = null;
    this.bodySplashes = [];
    for (const trail of this.bladeTrails.values()) trail.dispose();
    this.bladeTrails.clear();
    for (const foam of this.foams.values()) foam.dispose();
    this.foams.clear();
    this.wakes.clear();
    this.putOutPlasma();
    for (const { spray } of this.sprays.values()) spray.stop();
    this.sprays.clear();
    for (const { blots } of this.blots.values()) blots.dispose();
    this.blots.clear();
    this.sinks = [];
    this.fireEffects?.dispose();
    this.fireEffects = null;
    this.particles?.dispose();
    this.particles = null;
    this.exploding.clear();
    this.trails.clear();
    this.floating = [];
    this.waterRings?.clear();
    for (const flags of this.flags.values()) flags.dispose();
    this.flags.clear();
    for (const crew of this.crews.values()) crew?.dispose();
    this.crews.clear();
    this.gulls = null;
    this.wreckage = [];
    this.splashes?.clear(); // they live outside the level, but belong to this sea
    this.level.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    this.level.clear();
    this.rowboat = null;
    for (const collider of this.colliders) collider.geometry.dispose();
    this.colliders = [];
    for (const person of this.people) {
      if (!person.sheet) {
        person.character.dispose();
        continue;
      }
      if (person.dead) this.wounds.set(person.def, 0);
      else if (person.fighter.hp < person.fighter.maxHp) this.wounds.set(person.def, person.fighter.hp);
      else this.wounds.delete(person.def);
      person.character.dispose();
    }
    this.people = [];
    this.crowd.clear();
  }

  private applyAtmosphere(def: LocationDef, atSea = false): void {
    const { lighting, weather } = this;
    const special = atSea ? weather.seaFog : null;
    this.sea?.useFog(atSea);
    if (def.outdoors) {
      lighting.ambient.setRGB(...weather.sunAmbient);
      lighting.sunColor.setRGB(...weather.sunColor);
      lighting.fogColor.setRGB(...(special?.color ?? weather.fogColor));
      lighting.fogDensity.value = special?.density ?? weather.fogDensity;
    } else {
      lighting.ambient.setRGB(...interiorAmbient(def.attrs.str("type")));
      lighting.sunColor.setRGB(0, 0, 0);
      lighting.fogDensity.value = 0;
    }
  }

  private findLocator(group: string, name: string): GmLabel | undefined {
    const g = group.toLowerCase();
    const n = name.toLowerCase();
    return this.locators.find((l) => l.groupName.toLowerCase() === g && l.name.toLowerCase() === n);
  }

  /**
   * LAi_CharacterLogin goes by chr_ai.hp, wherever they died: Ferro Cerezo went down with the ship, never having been
   * killed in a place. `wounds` only speaks for someone whose sheet has no hp.
   */
  private isSlain(person: PersonDef): boolean {
    const hp = this.sheets.get(person)?.get("chr_ai.hp") ?? "";
    return hp !== "" ? Number(hp) < 1 : this.wounds.get(person) === 0;
  }

  /**
   * The dead stay dead where LAi_NoRebirthEnable marked them: quests set that on the live sheet at any time (the Oxbay
   * gate guards, Story_FraSoldiers_attack_in_jungles_2), so the sheet is the one to read. Nor does a loaded game raise
   * anyone (actLoadFlag in LAi_CharacterLogin): those killed before the save lie dead.
   */
  private staysDead(person: PersonDef): boolean {
    if (!this.isSlain(person)) return false;
    return this.restoring || toNumber((this.sheets.get(person) ?? person.attrs).get("location.norebirth") ?? "") !== 0;
  }

  /** LAi_CharacterLogin brings the dead back at full health under a new name: someone else took the post. */
  private rebirth(person: PersonDef): void {
    this.wounds.delete(person);
    const sheet = this.sheets.get(person);
    if (!sheet) return;
    sheet.set("chr_ai.hp", Number(sheet.get("chr_ai.hp_max")) || person.maxHp);
    const peers = this.peopleDefs.filter((p) => p !== person && p.type === person.type && p.animation === person.animation);
    const donor = this.sheets.get(peers[Math.floor(Math.random() * peers.length)]);
    if (donor) {
      sheet.set("name", donor.get("name"));
      sheet.set("lastname", donor.get("lastname"));
    }
    sheet.set("quest.meeting", "0");
    sheet.set("Dialog.CurrentNode", "First time");
    sheet.set("Dialog.TempNode", "First time");
  }

  private async spawnPeople(def: LocationDef): Promise<void> {
    const mesh = this.mesh!;
    const id = def.id.toLowerCase();
    this.noteLocations();
    const here = this.peopleDefs
      .filter((p) => this.sheets.get(p) !== this.session.player) // Danielle, while a quest has her as the player
      .filter((p) => this.addressOf(p).location.toLowerCase() === id && this.onDuty(p))
      .filter((p) => !this.staysDead(p))
      .slice(0, MAX_PEOPLE);
    const gotos = this.gotoPoints();
    const loaded: (Person | null)[] = [];
    if (this.aiSeeded) {
      // Test seeds must be consumed in character order, independent of asset-loading completion.
      for (const person of here) loaded.push(await this.loadPerson(person, gotos));
    } else loaded.push(...await Promise.all(here.map((person) => this.loadPerson(person, gotos))));
    // A quest the location's load fired may have moved someone here while the models were loading: recast logged them
    // in (and bound them), and they must not be dropped by taking only those who were here when the load began.
    const joined = this.people.filter((p) => !here.includes(p.def));
    const mine = loaded.filter((p): p is Person => !!p);
    this.people = [...mine, ...joined];
    for (const person of mine) this.bindPerson(person);
    if (this.coop?.guest) return; // whoever runs this place says who else is here
    await this.loginFantoms(def);
    await this.loadLeftBehind(def);
  }

  /**
   * LocAi_Init: the player's officers come along, each to the "officers" locator named for where the player came in
   * (entry locator + "_" + 1, 2, 3). A place with no officers group leaves them out.
   */
  private placeOfficers(def: LocationDef): void {
    const { player } = this.session;
    let entry = String(player.get("location.locator") ?? "");
    // A load comes in by the location's first door in the original (LoadMainCharacterInFirstLocation with no locator). Where a
    // scene had put the player last (Muelle_port's goto character4) there is no spot for officers, so they take that door's.
    if (this.restoring && !this.findLocator("officers", `${entry}_1`)) entry = def.reloads[0]?.name ?? entry;
    const table = this.session.characters;
    const has = this.locators.some((l) => l.groupName.toLowerCase() === "officers");
    let n = 1;
    for (let i = 1; i < 4; i++) {
      const index = toNumber(player.get(`Fellows.Passengers.Officers.id${i}`) ?? -1);
      const sheet = index >= 0 ? table[index] : undefined;
      if (!sheet) continue;
      const mine = this.peopleDefs.find((d) => this.sheets.get(d) === sheet);
      if (!mine) continue;
      if (this.boarding) sheet.set("location", def.id).set("location.group", "rld").set("location.locator", `loc${n++}`);
      else if (has) {
        sheet.set("location", def.id).set("location.group", "officers").set("location.locator", `${entry}_${n}`);
        n++;
      } else sheet.set("location", "none").set("location.group", "").set("location.locator", "");
    }
  }

  /**
   * LAi_CharacterLogin and LAi_CharacterPostLogin: whoever was told to follow the player everywhere (Lucas Da Saldanha,
   * Clair Larrouse) comes through the door too, at the free goto locator nearest the player.
   */
  private placeFollowers(def: LocationDef): void {
    if (this.restoring) return; // the save has them where they stood
    const { player, characters, vm } = this.session;
    const { x, y, z } = this.player.pos;
    for (const sheet of characters) {
      if (!sheet?.has("location.follower") || sheet === player) continue;
      sheet.set("location", def.id).set("location.group", player.get("location.group")).set("location.locator", player.get("location.locator"));
      const near = toText(vm.call("LAi_FindNearestFreeLocator", ["goto", x, y, z]));
      if (near) sheet.set("location.group", "goto").set("location.locator", near);
    }
  }

  /** Blaze himself, lying there while Danielle is the player: no person of the location tables, as he is always the player. */
  private async loadLeftBehind(def: LocationDef): Promise<void> {
    const blaze = this.session.characters.find((c) => c?.get("id") === "Blaze");
    if (!blaze || blaze === this.session.player || blaze.get("location").toLowerCase() !== def.id.toLowerCase()) return;
    const person = this.fantomDef(blaze, def.id);
    this.sheets.set(person, blaze);
    this.fantomDefs.push(person); // forgotten with them at the next place
    const body = await this.loadPerson(person, this.gotoPoints());
    if (!body) return;
    this.people.push(body);
    this.bindPerson(body);
  }

  /** The player's body is that of the main character: another model when a quest hands the player someone else. */
  private async embodyPlayer(): Promise<void> {
    const { player } = this.session;
    const blaze = player.get("id") === "Blaze";
    const model = blaze ? "Blaze" : player.get("model");
    if (model === this.playerModel) return;
    const body = await Character.load(model, blaze ? "man" : player.get("model.animation") || "man", this.lighting);
    if (!body) return;
    if (this.character) this.world.remove(this.character.group);
    this.playerModel = model;
    this.character = body;
    this.worn.blade = "";
    this.worn.gun = "";
    this.world.add(body.group);
    body.animator.onEvent = (event) => this.onPlayerClipEvent(event);
    body.animator.play("idle_2");
    await this.wearEquipment();
  }

  private playerModel = "Blaze";

  async loadPerson(person: PersonDef, gotos: Vec3[]): Promise<Person | null> {
    const mesh = this.mesh!;
    {
      {
        const wound = this.wounds.get(person);
        if (this.isSlain(person)) this.rebirth(person);
        const address = this.addressOf(person);
        const spot = this.findLocator(address.group, address.locator);
        // LoginCharacter deletes whoever TeleportCharacterToLocator cannot place ("error teleportation"): Ed Postle's
        // merchant1 is not in Oxbay_town, nor Virginie Ruinart's goto merchant02 in Falaise_de_fleur_location_03.
        if (!spot && !this.fantomDefs.includes(person)) {
          sbsTrace(`not placed: ${person.id} at ${address.location} ${address.group}/${address.locator} (no such locator)`);
          return null;
        }
        const start = spot
          ? { x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] }
          : gotos[Math.floor(this.aiRandom() * gotos.length)];
        if (!start) return null;
        // Quests change these: the commander at Oxbay turns French.
        const known = this.sheets.get(person);
        const character = await Character.load(known?.get("model") || person.model, person.animation, this.lighting);
        if (!character) return null;
        const blade = known?.get("equip.blade") || person.blade;
        const gun = known?.get("equip.gun") || person.gun;
        if (blade) await character.equip("blade", blade, "Saber_belt", this.lighting);
        if (gun) await character.equip("gun", gun, "Gun_Belt", this.lighting);

        const yaw = spot ? Math.atan2(spot.matrix[8], spot.matrix[10]) : Math.random() * Math.PI * 2;
        const sheet = this.sheets.get(person);
        const liveType = sheet?.get("chr_ai.type").toLowerCase();
        const seated = liveType ? liveType === "sit" : person.type === "Sit";
        // An actor (a quest has taken them over: LAi_type_actor) stands with the plain idle, whatever their trade.
        const idleType = seated ? "Sit" : liveType === "actor" || person.type === "Sit" ? "" : person.type;
        const walker = seated
          ? null
          : new Walker(mesh, start, yaw, person.type === "Citizen" ? gotos : [], () => this.aiRandom(), CITIZEN_PACE,
              person.type === "Citizen" ? this.citizenContext(person) : undefined);
        const lies = liveType === "actor" && sheet?.get("chr_ai.type.mode") === "lay" && character.animator.has("Lay_1");
        const idle = lies ? "Lay_1" :
          [TRADE_POSE[idleType.toLowerCase()], ...STAND].find((c) => c && character.animator.has(c)) ?? STAND[0];
        if (person.type === "Sit" || seated) sbsTrace(`loaded ${person.id}: chr_ai.type "${liveType ?? ""}", seated ${seated}, idle ${idle}, walker ${!!walker}`);
        character.animator.rest(POSES.get(idle) ?? [idle]);
        character.update(Math.random() * 4); // so a crowd does not breathe in step
        const fighter = makeFighter(wound || person.hp, person.maxHp, person.fencing);
        if (sheet) this.shops?.fitFighter(sheet, fighter);
        return {
          def: person,
          side: 0,
          foe: null,
          character,
          walker,
          pos: walker ? walker.pos : start,
          yaw,
          phase: Math.floor(Math.random() * 8),
          owed: 0,
          gotos,
          idle,
          fighter,
          armed: !!blade,
          gunCarried: !!gun,
          hostile: false,
          dead: false,
          acting: false,
          cooldown: 0,
          blockTime: 0,
          bladeOut: false,
          sheet: this.sheets.get(person) ?? null,
          syncedHp: NaN,
          address: `${address.group}/${address.locator}`.toLowerCase(),
        };
      }
    }
  }

  /** Where someone is: ChangeCharacterAddress moves them on the scripts' character, so that wins over the file. */
  private addressOf(person: PersonDef): { location: string; group: string; locator: string } {
    const sheet = this.sheets.get(person);
    const location = sheet?.get("location");
    if (!location) return person;
    return { location, group: sheet!.get("location.group"), locator: sheet!.get("location.locator") };
  }

  /**
   * CheckLocationPosition also turns down a spot someone stands on: at Douwesen_port Danielle is sent to goto22, as Nol Meens
   * has the nearer goto1. While a place loads its people are not on screen yet, and their locators say where they will be.
   */
  private spotTaken(x: number, y: number, z: number): boolean {
    const on = (at: { x: number; y: number; z: number }) => Math.hypot(at.x - x, at.z - z) < PASSING_GAP && Math.abs(at.y - y) < 1.5;
    if (on(this.player.pos) || this.people.some((p) => !p.dead && on(p.pos))) return true;
    const loading = this.session.vm.globals.get("loadedlocation");
    const id = loading instanceof Obj ? String(loading.get("id")).toLowerCase() : "";
    return this.peopleDefs.some((def) => {
      if (this.sheets.get(def) === this.session.player || this.people.some((p) => p.def === def)) return false;
      const { location, group, locator } = this.addressOf(def);
      if (location.toLowerCase() !== id || !this.onDuty(def) || this.staysDead(def)) return false;
      const spot = this.findLocator(group, locator);
      return !!spot && on({ x: spot.matrix[12], y: spot.matrix[13], z: spot.matrix[14] });
    });
  }

  /**
   * The goto points too: LAi_FindNearestFreeLocator reads them from the loaded location (PlaceCharacter, an officer
   * joining). And the doors, which quests send people out by (a dismissed officer) or in by (the gunman after Artois).
   */
  private publishLocators(place: Obj): void {
    const near = this.locators.filter((l) => !/^(sit|item|randitem|box|characters?|sound|rld)$/i.test(l.groupName));
    for (const l of near) {
      place.set(`locators.${l.groupName}.${l.name}.x`, l.matrix[12]).set(`locators.${l.groupName}.${l.name}.y`, l.matrix[13]).set(`locators.${l.groupName}.${l.name}.z`, l.matrix[14]);
      place.set(`locators.${l.groupName}.${l.name}.vz.x`, l.matrix[8]).set(`locators.${l.groupName}.${l.name}.vz.y`, l.matrix[9]).set(`locators.${l.groupName}.${l.name}.vz.z`, l.matrix[10]);
    }
  }

  /**
   * LAi_CharacterPostLogin: raiders, street fights and monsters, by the scripts' own rolls. They get the locators the
   * engine would have given them, and whoever they make is brought to life as anyone else is.
   */
  private async loginFantoms(def: LocationDef): Promise<void> {
    const { session } = this;
    const { vm } = session;
    const place = storyLocation(session, def.id);
    const base = vm.defines.get("loc_fantom_characters") as number | undefined;
    const table = vm.globals.get("characters") as unknown as Obj[];
    if (!place || base === undefined || !session.events) return;
    this.publishLocators(place);
    vm.globals.set("loadedlocation", place);
    const living = this.people.filter((p) => p.sheet && !p.dead).map((p) => session.characters.indexOf(p.sheet!));
    vm.globals.set("lai_loginedcharacters", living);
    vm.globals.set("lai_numloginedcharacters", living.length);
    this.loggingFantoms = true;
    try {
      // LAi_CharacterPostLogin: after a load there are no new encounters, only those the save knew.
      if (!this.restoring) session.events.run("PortLoginFantoms", [place]);
    } finally {
      this.loggingFantoms = false;
    }
    const gotos = this.gotoPoints();
    for (let i = 0; i < FANTOM_SLOTS; i++) {
      const sheet = table[base + i];
      if (!sheet?.get("id") || sheet.get("location").toLowerCase() !== def.id.toLowerCase()) continue;
      // Those a quest made on arrival are here already (enterFantom), and the fallen stay so in a save.
      if (this.fantomDefs.some((d) => this.sheets.get(d) === sheet)) continue;
      if (this.restoring && Number(sheet.get("chr_ai.hp")) < 1) continue;
      const person = this.fantomDef(sheet, def.id);
      this.sheets.set(person, sheet);
      this.fantomDefs.push(person);
      const body = await this.loadPerson(person, gotos);
      if (!body) continue;
      this.people.push(body);
      this.bindPerson(body);
    }
  }

  /**
   * LocAi_Init empties the fantoms' slots before anyone logs in and before the load event. Done later it took the sheets
   * from those a quest makes on arrival (Story_FightingInGreenfordPort's soldiers), who then belonged to no group.
   */
  private clearFantoms(): void {
    const { vm } = this.session;
    const base = vm.defines.get("loc_fantom_characters") as number | undefined;
    for (const d of this.fantomDefs) this.sheets.delete(d);
    this.fantomDefs = [];
    (vm.globals.get("lai_grp_relations") as Obj | undefined)?.path("quests")?.children.clear(); // LAi_group_Release
    (vm.globals.get("lai_grp_relations") as Obj | undefined)?.path("quests")?.names.clear();
    if (base === undefined) return;
    const table = vm.globals.get("characters") as unknown as Obj[];
    for (let i = 0; i < FANTOM_SLOTS; i++) {
      const sheet = table[base + i];
      if (!sheet) continue;
      sheet.children.clear();
      sheet.names.clear();
      sheet.set("index", base + i).set("id", "").set("location", "none").set("location.group", "").set("location.locator", "");
    }
  }

  fantomDef(sheet: Obj, location: string): PersonDef {
    const hp = Number(sheet.get("chr_ai.hp")) || LAI_DEFAULT_HP;
    return {
      id: sheet.get("id"),
      name: "",
      model: sheet.get("model"),
      animation: sheet.get("model.animation") || "man",
      location,
      group: sheet.get("location.group"),
      locator: sheet.get("location.locator"),
      type: "Warrior",
      blade: sheet.get("equip.blade") || null,
      gun: sheet.get("equip.gun") || null,
      loginFrom: 0,
      loginTo: 24,
      hp,
      maxHp: Number(sheet.get("chr_ai.hp_max")) || hp,
      fencing: 1,
      attrs: new Map(),
    };
  }

  /**
   * MSG_CHARACTER_ENTRY_TO_LOCATION (the end of LAi_CreateFantomCharacter): the character steps into the place that is
   * already loaded, as the tavern soldiers do when Danielle's talk ends. The script goes on setting their id, hit points
   * and type after the call, so they are read, and loaded, once it has finished.
   */
  private enterFantom(sheet: Obj, group: string, locator: string): boolean {
    const location = this.location;
    if (!location || !this.mesh) return false;
    if (sheet.get("location").toLowerCase() !== location.id.toLowerCase()) return false;
    if (this.loggingFantoms) return true; // or everyone in an encounter would be there twice
    void Promise.resolve().then(async () => {
      if (this.location !== location || !sheet.get("id")) return;
      sheet.set("location.group", group).set("location.locator", locator);
      const person = this.fantomDef(sheet, location.id);
      this.sheets.set(person, sheet);
      this.fantomDefs.push(person);
      const body = await this.loadPerson(person, this.gotoPoints());
      if (!body || this.location !== location) return;
      this.people.push(body);
      this.bindPerson(body);
    }).catch((e) => console.warn(e));
    return true;
  }

  /** Clip events to sounds and hits, and the character into the scene. */
  bindPerson(person: Person): void {
    person.character.animator.onEvent = (event) => {
      if (Math.hypot(person.pos.x - this.player.pos.x, person.pos.z - this.player.pos.z) < AUDIBLE_DISTANCE) {
        this.clipSound(event, person.pos, person.walker?.node ?? -1, person.def.animation !== "man", person.bladeOut, person.yaw);
      }
      if (event.startsWith("Attack_")) this.npcStrike(person);
      if (event === "Fire") this.npcShot(person);
      if (event === "Blade to hand") {
        person.bladeOut = true;
        person.character.setSlot("blade", "Saber_hand");
      }
    };
    this.crowd.add(person.character.group);
    person.character.group.position.set(person.pos.x, person.pos.y, person.pos.z);
    person.character.group.rotation.y = person.yaw;
  }

  private clearHeavens(): void {
    this.heavens?.dispose();
    this.heavens = null;
    this.environment.clear();
  }

  /** The sky round the camera. The sea itself is the Sea class. */
  private async buildEnvironment(def: LocationDef, atSea = false): Promise<void> {
    this.clearHeavens();
    if (!def.outdoors) {
      this.renderer.setClearColor(0x000000);
      return;
    }
    const fog = this.lighting.fogColor;
    this.renderer.setClearColor(fog);
    const { globals } = this.session.vm;
    const [sky, sun, rain] = ["sky", "sunglow", "rain"].map((name) => globals.get(name) as Obj | undefined);
    this.heavens = await Heavens.load(skySettings(this.weather.skyDir, sky, sun, rain), sunDirection(this.weather), {
      color: fog,
      height: (atSea ? this.weather.seaFog?.height : null) ?? this.weather.fogHeight,
    });
    this.environment.add(this.heavens.group);
  }

  /**
   * The doors as the story has them now. A location's door list is read once when it loads, and a door without a
   * destination is left out; but quests open and re-point doors while the player is there (renting the room at the
   * Falaise de Fleur tavern gives its stairs door a destination). So the list follows the live script location.
   */
  private refreshDoors(): void {
    const def = this.location;
    if (!def) return;
    const live = storyLocation(this.session, def.id);
    const entries = live?.path("reload", false)?.children.values();
    if (!live || !entries) return;
    const doors: ReloadLink[] = [];
    for (const entry of entries) {
      const name = entry.get("name");
      const go = entry.get("go");
      if (!name || !go) continue;
      const known = def.reloads.find((r) => r.name === name);
      doors.push({
        name,
        go,
        emerge: entry.get("emerge"),
        label: entry.get("label") || go,
        radius: known?.radius ?? (Number(live.get(`locators_radius.reload.${name}`)) || 1),
        auto: Number(entry.get("autoreload") || 0) !== 0,
      });
    }
    def.reloads = doors;
  }

  /**
   * chrCharacterEntryToLocator, "reload" group: a door marked autoreload is taken the moment the player steps into its
   * locator, as the town exits and the jungle paths are. The locator the player came out at is locked until they leave it
   * (reload.c: lockedReloadLocator), and nothing happens while a conversation or a scripted scene has them.
   */
  private updateAutoReload(): void {
    const def = this.location;
    if (!def || this.loading || this.helm || this.mapShip || !this.mesh) return;
    const { pos } = this.player;
    const now = new Set<string>();
    for (const link of def.reloads) {
      const l = this.findLocator("reload", link.name);
      if (!l) continue;
      const d = (l.matrix[12] - pos.x) ** 2 + (l.matrix[14] - pos.z) ** 2;
      if (d < link.radius * link.radius && Math.abs(l.matrix[13] - pos.y) < 8) now.add(link.name.toLowerCase());
    }
    if (!this.reloadLogged) {
      this.reloadLogged = true;
      const near = def.reloads.map((r) => { const l = this.findLocator("reload", r.name); return l ? `${r.name}${r.auto ? "*" : ""} ${Math.hypot(l.matrix[12] - pos.x, l.matrix[14] - pos.z).toFixed(1)}/${r.radius}` : `${r.name} none`; });
      sbsTrace(`reload first frame in ${def.id}: player ${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)} lock "${this.reloadLock}" in [${[...now].join(",")}] doors ${near.join(" ")}`);
    }
    const entered = [...now].filter((n) => !this.inReload.has(n));
    if (entered.length) sbsTrace(`reload entry: ${entered.join(",")} lock "${this.reloadLock}" dialog ${!!this.status.dialog} respawn ${this.respawn} type ${String(this.session.player.get("chr_ai.type") ?? "")}`);
    this.inReload = now;
    if (this.reloadLock && !now.has(this.reloadLock)) this.reloadLock = "";
    for (const name of entered) {
      if (name === this.reloadLock) {
        this.reloadLock = "";
        continue;
      }
      const link = def.reloads.find((r) => r.name.toLowerCase() === name);
      if (!link?.auto || this.inScene || !doorOpen(this.session, def.id, link.name)) continue;
      if (this.status.dialog || this.shops?.ui.open || this.respawn > 0) continue;
      if (String(this.session.player.get("chr_ai.type") ?? "").toLowerCase() === "actor") continue;
      if (!this.table.has(link.go.toLowerCase()) && !this.shops?.island(link.go)) continue;
      const going = this.shops?.island(link.go) ? this.enterSea(link.go, link.emerge) : this.enter(link.go, "reload", link.emerge);
      void going.catch((e: Error) => this.onError?.(e));
      return;
    }
  }

  private updateNearby(): void {
    this.refreshDoors();
    this.nearbyDoor = null;
    this.shutDoor = false;
    this.nearbyPerson = null;
    this.nearbyBox = null;
    this.nearbyItem = null;
    this.nearbyButton = null;
    this.status.prompt = null;
    if (this.respawn > 0 || this.status.dialog || this.shops?.ui.open || this.coop?.fallen) return;
    const { pos } = this.player;
    let best = Infinity;
    for (const link of this.location?.reloads ?? []) {
      const l = this.findLocator("reload", link.name);
      if (!l) continue;
      // Door locators can sit metres below the floor, so reach is measured across the ground.
      const d = (l.matrix[12] - pos.x) ** 2 + (l.matrix[14] - pos.z) ** 2;
      const reach = Math.max(REACH, link.radius);
      if (d < reach * reach && d < best && Math.abs(l.matrix[13] - pos.y) < 8) {
        if (this.inScene || !doorOpen(this.session, this.location!.id, link.name)) {
          this.shutDoor = true;
          continue;
        }
        best = d;
        this.nearbyDoor = link;
        this.status.prompt = `E  ${this.doorLabel(link)}`;
      }
    }
    // LAi_CanNearEnemy: nobody talks to an enemy, and LAi_LoadLocation sets dialogDisable on a deck.
    if (this.nearbyDoor) return;
    best = REACH * REACH;
    for (const person of this.people) {
      if (person.dead || person.hostile || this.boarding || !this.canTalkTo(person) || this.shunsTalk(person)) continue;
      const d = (person.pos.x - pos.x) ** 2 + (person.pos.z - pos.z) ** 2;
      if (d < best && Math.abs(person.pos.y - pos.y) < 2) {
        best = d;
        this.nearbyPerson = person;
        this.status.prompt = `E  ${this.nameOf(person)}`;
      }
    }
    if (this.nearbyPerson) return;
    // Box_EnterToLocator. Reach is across the ground, as a chest's locator can sit well above the floor.
    best = REACH * REACH;
    for (const l of this.locators) {
      if (l.groupName.toLowerCase() !== "box" || !this.shops?.boxOffered(this.location!.id, l.name)) continue;
      const d = (l.matrix[12] - pos.x) ** 2 + (l.matrix[14] - pos.z) ** 2;
      if (d < best && Math.abs(l.matrix[13] - pos.y) < 3) {
        best = d;
        this.nearbyBox = l.name;
        this.status.prompt = "E  Open";
      }
    }
    if (this.nearbyBox) return;
    best = REACH * REACH;
    for (const item of this.groundItems) {
      const d = (item.x - pos.x) ** 2 + (item.z - pos.z) ** 2;
      if (d < best && Math.abs(item.y - pos.y) < 3) {
        best = d;
        this.nearbyItem = item;
        this.status.prompt = "E  Pick up";
      }
    }
    if (this.nearbyItem) return;
    // Item_OnEnterLocator's other half: a locator that wants something put on it.
    best = REACH * REACH;
    for (const l of this.locators) {
      if (l.groupName.toLowerCase() !== "item" || !l.name.toLowerCase().includes("button")) continue;
      const d = (l.matrix[12] - pos.x) ** 2 + (l.matrix[14] - pos.z) ** 2;
      const index = d < best && Math.abs(l.matrix[13] - pos.y) < 3 ? this.shops!.itemForButton(this.location!.id, l.name) : -1;
      if (index >= 0) {
        best = d;
        this.nearbyButton = { index };
        this.status.prompt = "E  Use";
      }
    }
  }

  /** Some reload labels were never translated from Russian, so those name where the door leads. */
  private doorLabel(link: ReloadLink): string {
    if (/^[\x20-\x7e]*$/.test(link.label)) return link.label;
    if (this.shops?.island(link.go)) return "Sea";
    return this.table.get(link.go.toLowerCase())?.attrs.str("id.label") ?? link.go;
  }

  private worldIslands: MapIsland[] = [];

  /** Before the map on M opens: the islands' names and places. */
  async readyLandMap(): Promise<void> {
    this.worldIslands = (await this.shops?.mapIslands()) ?? [];
  }

  /** Walking about somewhere, where M shows the place's own map. */
  get onFoot(): boolean {
    return !!this.location && !this.helm && !this.mapShip;
  }

  /** The place, the player and the story's next step, for the map on M. Null between two places. */
  landMap(): LandMapState | null {
    if (!this.location || !this.onFoot || this.loading) return null;
    const { pos, viewYaw } = this.player;
    const objective = this.objective();
    const who = objective.who?.toLowerCase();
    const person = who ? this.people.find((p) => !p.dead && p.sheet?.get("id").toLowerCase() === who) : undefined;
    return { id: this.location.id, x: pos.x, z: pos.z, yaw: viewYaw, objective, goal: person ? { x: person.pos.x, z: person.pos.z } : null };
  }

  private objective(): Objective {
    return currentObjective(this.storyState());
  }

  private storyState(): StoryState {
    const { session } = this;
    const sheet = (id: string) => {
      const index = toNumber(session.vm.call("GetCharacterIndex", [id])); // the first of that id, as the scripts find them
      return index >= 0 ? session.characterAt(index) : null;
    };
    return {
      player: session.player,
      here: this.location?.id ?? "",
      locationOf: (id) => sheet(id)?.get("location") ?? "",
      dead: (id) => {
        const hp = sheet(id)?.get("chr_ai.hp");
        return !!hp && Number(hp) <= 0;
      },
      door: (from, to) => this.mapDoors(from).some((d) => d.open && d.go.toLowerCase() === to.toLowerCase()),
    };
  }

  /** The patch's QH_OnRecord: the entry just written in the logbook is what there is to do now. */
  private noteRecord(quest: string, record: string): void {
    this.session.player.set("qh.quest", quest).set("qh.text", record);
    if (!this.loading) this.showObjective();
  }

  /** The newest logbook entry, while its quest is open. */
  private hint(): { title: string; step: string; to: string } | null {
    const { player } = this.session;
    const quest = String(player.get("qh.quest") ?? "");
    const entry = this.shops?.ui.questTexts.get(quest.toLowerCase());
    const info = player.path(`QuestInfo.${quest}`, false);
    if (!quest || !entry || !info || info.has("Complete")) return null;
    const text = entry.texts.get(String(player.get("qh.text"))) ?? "";
    return { title: entry.title, step: nextStep(text), to: destination(entry.title, text, (id) => this.table.get(id.toLowerCase())?.id) };
  }

  /** J: what the newest logbook entry asks for, and the way there. Without one, the main story's next step (the map's). */
  showObjective(): void {
    if (!this.location && !this.helm && !this.mapShip) return;
    const hint = this.hint();
    const story = this.objective();
    if (hint) {
      this.log.add(`Objective: ${hint.title}`);
      if (hint.step && hint.step !== hint.title) this.log.add(hint.step);
    } else this.log.add(`Objective: ${story.text}`);
    this.guide = { to: hint?.to || (hint ? "" : story.to), left: GUIDE_SECONDS, clock: 0 };
    this.guideLine = "";
  }

  private guide: { to: string; left: number; clock: number } | null = null;
  private guideLine = "";

  /** QH_Tick: the next door on the way there, how far it is and which way, twice a second. The patch shows it for good. */
  private updateGuide(dt: number): void {
    const { guide, location } = this;
    if (!guide) return;
    guide.left -= dt;
    if (guide.left <= 0) {
      this.guide = null;
      this.guideLine = "";
      return;
    }
    guide.clock -= dt;
    if (guide.clock > 0) return;
    guide.clock = 0.5;
    this.guideLine = "";
    if (!guide.to || !location || !this.onFoot || this.status.dialog || isDestination(guide.to, location.id)) return;
    const doorsOf = (id: string) => this.mapDoors(id);
    const to = guide.to.startsWith("*") ? nearest(doorsOf, location.id, (id) => (isDestination(guide.to, id) ? id : null)) : guide.to;
    const { pos, viewYaw } = this.player;
    const doors = (to ? nextDoors(doorsOf, location.id, to) : []).flatMap((door) => {
      const spot = this.findLocator("reload", door.name)?.matrix;
      if (!spot) return [];
      const [dx, dz] = [spot[12] - pos.x, spot[14] - pos.z];
      return [{ door, dx, dz, away: Math.hypot(dx, dz) }];
    });
    const next = doors.sort((a, b) => a.away - b.away)[0];
    if (next) this.guideLine = `To ${next.door.label}: ${next.away < 2 ? "here" : `${Math.round(next.away)} m ${bearing(next.dx, next.dz, viewYaw)}`}`;
  }

  /** The map one step out from a map: a room's street, a street's island, the world. Null, there is none. */
  mapParent(id: string): string | null {
    if (id === WORLD) return null;
    if (id.startsWith(islandKey(""))) return WORLD;
    const inside = (at: string) => indoors(this.table.get(at.toLowerCase())?.modelsPath ?? "");
    const outside = inside(id) ? nearest((at) => this.mapDoors(at), id, (at) => (inside(at) ? null : at)) : null;
    if (outside) return outside;
    const coast = landing((at) => this.mapDoors(at), id);
    return coast ? islandKey(coast.island) : WORLD;
  }

  /** What to take on a map to get on with the story: the first doors on the way, or the landing place or island it goes on at. */
  mapRoute(id: string): MapDoor[] {
    const { to } = this.objective();
    const far = id === WORLD || id.startsWith(islandKey(""));
    return far ? this.mapDoors(id).filter((d) => d.name === this.mapSpot(id, to)) : nextDoors((at) => this.mapDoors(at), id, to);
  }

  /** The mark on an island's or the world's map that a place, or `sea|Island`, lies behind. */
  private mapSpot(map: string, place: string): string | null {
    const [sea, waters] = place.split("|");
    const coast = sea === "sea" ? { island: waters, at: "" } : landing((at) => this.mapDoors(at), place);
    if (!coast) return null;
    const island = this.shops?.island(coast.island);
    if (!island) return null;
    if (map === WORLD) return island.id;
    if (map.toLowerCase() !== islandKey(island.id).toLowerCase()) return null;
    return island.reloads.find((r) => r.go.toLowerCase() === coast.at.toLowerCase())?.name ?? null;
  }

  /** Of a map, the door that leads to where someone is, or on an island's or the world's the mark they are behind. */
  mapDoorTo(id: string, place: string): string | null {
    if (id === WORLD || id.startsWith(islandKey(""))) return this.mapSpot(id, place);
    if (id.toLowerCase() === place.toLowerCase()) return null;
    return nextDoors((at) => this.mapDoors(at), id, place)[0]?.name ?? null;
  }

  /** The mark the player is behind, on an island's or the world's map. */
  mapHere(id: string): string | null {
    return this.location && (id === WORLD || id.startsWith(islandKey(""))) ? this.mapSpot(id, this.location.id) : null;
  }

  placeName(id: string): string {
    if (id === WORLD) return "Caribbean";
    if (id.startsWith(islandKey(""))) {
      const island = id.slice(islandKey("").length).toLowerCase();
      return this.worldIslands.find((i) => i.id.toLowerCase() === island)?.label || island;
    }
    return this.table.get(id.toLowerCase())?.attrs.str("id.label")?.replace(/\.$/, "") ?? id.replace(/_/g, " ");
  }

  /** Every way out of a place, as the story has them now. */
  mapDoors(id: string): MapDoor[] {
    if (id === WORLD) return this.worldIslands.map((i) => ({ name: i.id, go: islandKey(i.id), label: i.label, open: true, sea: false, radius: i.radius }));
    if (id.startsWith(islandKey(""))) {
      const island = this.shops?.island(id.slice(islandKey("").length));
      return (island?.reloads ?? [])
        .filter((r) => this.table.has(r.go.toLowerCase()))
        .map((r) => ({ name: r.name, go: r.go, label: r.label, open: true, sea: false }));
    }
    const doors: MapDoor[] = [];
    for (const entry of storyLocation(this.session, id)?.path("reload", false)?.children.values() ?? []) {
      const name = entry.get("name");
      const go = entry.get("go");
      if (!name || !go) continue;
      const sea = !!this.shops?.island(go);
      if (!sea && !this.table.has(go.toLowerCase())) continue;
      const label = this.doorLabel({ name, go, emerge: "", label: entry.get("label") || go, radius: 1 }).replace(/\.$/, "");
      doors.push({ name, go, sea, open: doorOpen(this.session, id, name), label: sea ? "Sea" : label.toLowerCase() === go.toLowerCase() ? this.placeName(go) : label });
    }
    return doors;
  }

  showMessage(text: string, eternal = false): void {
    this.status.message = text;
    this.messageTimer = 3;
    this.log.add(text, eternal);
  }

  /** E: use the door or path the player is standing at. */
  async interact(): Promise<void> {
    if (this.loading || this.respawn > 0) return;
    if (this.coop?.joinOffer(!!(this.nearbyDoor || this.nearbyPerson || this.nearbyBox || this.nearbyItem))) return;
    // On a deck a chest comes first, as its action replaces the Reload one while the player stands at it.
    if (this.boarding && !this.nearbyBox) {
      if (this.boarding.canLeave) await this.leaveDeck();
      return;
    }
    if (this.coop?.fallen) return; // the key is held to help them up
    const person = this.nearbyPerson;
    if (person) {
      if (this.coop && !(await this.coop.takeForTalk())) return this.showMessage("Someone else is being spoken to here.");
      await this.talk(person, true);
      return;
    }
    if (this.mapShip) {
      const friend = this.coop?.chart.near(this.mapShip.x, this.mapShip.z);
      if (friend) await this.coop!.joinFriend(friend);
      else if (this.mapMerchant) await this.engage(this.mapMerchant);
      else await this.leaveMap(this.mapIsland);
      return;
    }
    if (this.helm) {
      if (this.boardable) {
        await this.startBoarding(this.boardable, true);
        return;
      }
      const fort = this.fortToStorm();
      if (fort) {
        await this.startBoarding({ war: fort.battery.owner, model: this.shipModel!, sunk: 0, captain: fort.captain, width: 0, length: 0, hostile: true, group: null, fort: true }, true);
        return;
      }
      if (!this.mayLeaveSea()) return;
      if (this.mooring) {
        this.moorShip(this.mooring.go);
        await this.enter(this.mooring.go, "reload", this.mooring.emerge);
      } else await this.enterMap();
      return;
    }
    if (this.nearbyItem) return this.pickGroundItem(this.nearbyItem);
    if (this.nearbyButton) return this.showMessage(this.shops!.useQuestItem(this.nearbyButton.index));
    if (this.nearbyBox && this.location && this.shops && !this.shopOpening) {
      this.shopOpening = true;
      await this.shops.openBox(this.location.id, this.nearbyBox).finally(() => (this.shopOpening = false));
      return;
    }
    const link = this.nearbyDoor;
    if (!link) {
      if (this.shutDoor) this.sound.play("knock"); // chrCharacterKeys
      return;
    }
    if (this.shops?.island(link.go)) {
      await this.enterSea(link.go, link.emerge);
      return;
    }
    if (!this.table.has(link.go.toLowerCase())) {
      this.showMessage(`${link.label} leads to ${link.go}, which is not a location yet.`);
      return;
    }
    await this.enter(link.go, "reload", link.emerge);
  }

  /** A test of multiplayer's shirts: F6 steps through the colours, and back to white. */
  nextShirt(): ShirtColour | null {
    const names = Object.keys(SHIRT_COLOURS) as ShirtColour[];
    const next = this.shirt ? names[names.indexOf(this.shirt) + 1] ?? null : names[0];
    void this.setShirt(next).catch((error: Error) => this.onError?.(error));
    return next;
  }

  /** Uses the painted image in shirts/ if there is one, fetched fresh so a saved edit shows, and otherwise the dye. */
  async setShirt(colour: ShirtColour | null): Promise<void> {
    this.shirt = colour;
    this.showMessage(`Shirt: ${colour ?? "white"}`);
    if (!colour) return this.character?.setSkin(null);
    const painted = await new THREE.TextureLoader().loadAsync(`/shirts/${colour}.png?${Date.now()}`).catch(() => null);
    if (this.shirt !== colour) return; // pressed on again while it loaded
    if (!painted) return this.character?.setShirt(SHIRT_COLOURS[colour]);
    this.character?.setSkin(this.skinTexture(painted));
  }

  /** A painted shirt as a character wears it. */
  skinTexture(painted: THREE.Texture): THREE.Texture {
    painted.flipY = false; // the game's textures are stored top row first
    painted.wrapS = painted.wrapT = THREE.RepeatWrapping;
    painted.anisotropy = 16;
    painted.colorSpace = THREE.NoColorSpace;
    painted.needsUpdate = true;
    return painted;
  }

  /** The sail and shirt aside, what another player's game asks of this one. */
  get onMapNow(): boolean {
    return !!this.mapShip;
  }

  get pistolOut(): boolean {
    return (this.weapon === 2 && this.player.fighting) || this.gunOut;
  }

  /** In a fight on the water or on a deck, for the others' maps. */
  get inBattle(): boolean {
    return !!this.boarding || (!!this.helm && this.enemies.some((e) => e.hostile && !e.war.sinking));
  }

  /** Where the player stands, or their ship in an island's waters. */
  spotPoint(): { x: number; z: number; yaw: number } | null {
    const at = this.helm ? (this.seaIsland ? this.helm : null) : this.mesh && !this.mapShip && !this.boarding ? { ...this.player.pos, yaw: this.player.viewYaw } : null;
    return at && !this.loading ? { x: round1(at.x), z: round1(at.z), yaw: Math.round(at.yaw * 10) / 10 } : null;
  }

  /** Where the player is on the world map. */
  chartPoint(): { x: number; z: number; yaw: number } | null {
    if (this.mapShip) return { x: round1(this.mapShip.x), z: round1(this.mapShip.z), yaw: Math.round(this.mapShip.yaw * 100) / 100 };
    const { helm, prize, seaOrigin } = this;
    const at = helm ? { ...{ x: helm.x, z: helm.z, yaw: helm.yaw }, originX: seaOrigin.x, originZ: seaOrigin.z } : prize?.from;
    return at ? { x: round1(at.originX + at.x / MAP_TO_SEA_SCALE), z: round1(at.originZ + at.z / MAP_TO_SEA_SCALE), yaw: Math.round(at.yaw * 100) / 100 } : null;
  }

  /** The story has changed in another game: people may have moved, and doors opened. */
  storyChanged(): void {
    if (this.coop?.owner) this.castChanged = true;
  }

  /** Tab at sea: SeaCameras_Switch between the ship camera and the deck camera. */
  toggleCamera(): void {
    if (!this.helm || this.scope) return; // bCanSwitchCameras is off while the glass is up
    this.deckWalk = 0;
    if (this.deckView) {
      this.deckView = null;
      return;
    }
    const ship = this.shipModel;
    if (!ship?.deckPath) return;
    const { x, z } = ship.deckStart ?? { x: 0, z: 0 };
    const floor = this.deckFloor(ship.deckPath, x, z);
    if (floor === null) return;
    const eyeHeight = ship.deckStart ? THREE.MathUtils.clamp(ship.deckStart.y - floor, 0.5, 2) : DECK_EYE_HEIGHT;
    this.deckView = { x, z, floor, eyeHeight, yaw: 0, pitch: 0, jump: 0, velocity: 0 };
  }

  /** The wheel on foot: the camera nearer or further, and all the way in first person. */
  zoomCamera(pixels: number): void {
    if (!this.onFoot) return;
    this.cameraZoom = zoomBy(this.cameraZoom, pixels);
    this.player.firstPerson = this.cameraZoom === 0;
    if (this.player.firstPerson) this.cameraGap = ZOOM_MIN; // where it comes back out from
  }

  /** The mouse buttons, which walk the deck camera forward and back while they are held. */
  mouseButton(button: number, down: boolean): void {
    if (button !== 0 && button !== 2) return;
    const step = button === 0 ? 1 : -1;
    if (down) this.deckWalk = step;
    else if (this.deckWalk === step) this.deckWalk = 0;
  }

  /** SetStartPos traces from above. MultiTrace chooses the nearest level within StepUp during movement. */
  private deckFloor(path: THREE.Mesh, x: number, z: number, previous?: number): number | null {
    this.raycaster.set(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0));
    this.raycaster.far = 1000;
    const hits = this.raycaster.intersectObject(path);
    if (previous === undefined) return hits[0]?.point.y ?? null;
    let nearest: number | null = null;
    let distance = DECK_STEP_UP;
    for (const hit of hits) {
      const gap = Math.abs(hit.point.y - previous);
      if (gap > distance) continue;
      distance = gap;
      nearest = hit.point.y;
    }
    return nearest;
  }

  /** Deck camera motion stays in the ship frame, including the added WASD controls and jump. */
  private placeDeckCamera(view: DeckView, ship: ShipModel, dt: number): void {
    const input = this.input;
    const sensitivity = 0.01 * config.mouseSensitivity;
    view.yaw += input.lookX * sensitivity;
    view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch - input.lookY * sensitivity));
    input.lookX = 0;
    input.lookY = 0;
    const forward = THREE.MathUtils.clamp(Number(input.forward) - Number(input.backward) + this.deckWalk, -1, 1);
    const right = Number(input.right) - Number(input.left);
    if (ship.deckPath && (forward || right)) {
      const step = DECK_WALK_SPEED * dt / Math.hypot(forward, right);
      const sin = Math.sin(view.yaw);
      const cos = Math.cos(view.yaw);
      const nx = view.x + (sin * forward + cos * right) * step;
      const nz = view.z + (cos * forward - sin * right) * step;
      const floor = this.deckFloor(ship.deckPath, nx, nz, view.floor);
      if (floor !== null) {
        view.x = nx;
        view.z = nz;
        view.floor = floor;
      }
    }
    if (input.jumpPressed && view.jump === 0) view.velocity = config.jumpVelocity;
    if (view.velocity || view.jump) {
      view.jump = Math.max(0, view.jump + view.velocity * dt - config.gravity * dt * dt / 2);
      view.velocity = view.jump > 0 ? view.velocity - config.gravity * dt : 0;
    }
    const localEye = new THREE.Vector3(view.x, view.floor + view.eyeHeight + view.jump, view.z);
    const eye = ship.group.localToWorld(localEye.clone());
    const look = new THREE.Vector3(Math.sin(view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(view.yaw) * Math.cos(view.pitch));
    const ahead = ship.group.localToWorld(localEye.add(look));
    this.camera.position.copy(eye);
    this.camera.lookAt(ahead);
  }

  /** Blade away, whatever the hands are at. */
  sheathe(): void {
    if (!this.player.fighting) return;
    this.player.fighting = false;
    this.playOnce("Fight to normal");
  }

  toggleFight(): void {
    const { player, character } = this;
    if (!character || this.oneShot || this.respawn > 0 || this.helm || this.mapShip) return;
    if (!player.fighting && (this.fightLocked || !this.session.player.get("equip.blade"))) return; // LAi_LockFightMode
    player.fighting = !player.fighting;
    this.playOnce(player.fighting ? "Normal to fight" : "Fight to normal");
  }

  private playOnce(name: string): void {
    if (this.character?.animator.play(name, { loop: false, restart: true })) {
      this.oneShot = true;
      this.player.acting = true;
    }
  }

  /** 1 and 2 choose sword or pistol, and draw if needed. */
  selectWeapon(weapon: number): void {
    if (this.respawn > 0) return;
    if (this.helm) return this.changeCharge(weapon - 1);
    if (weapon > 2) return;
    this.weapon = weapon;
    if (!this.player.fighting) this.toggleFight();
  }

  attack(): void {
    if (this.respawn > 0 || this.helm || this.mapShip) return;
    if (!this.player.fighting) {
      this.toggleFight();
      return;
    }
    if (this.blockHeld) return;
    if (this.weapon === 2) this.fire();
    else if (!this.oneShot) this.playOnce(`attack_${1 + Math.floor(Math.random() * 4)}`);
  }

  /** The block button went down or up. updateAnimation holds the stance between the two. */
  block(down = true): void {
    this.blockHeld = down;
  }

  recoil(): void {
    if (this.player.fighting && !this.oneShot && !this.blockHeld) this.playOnce("Recoil");
  }

  /** CheckCharacterAction won't let an uncharged character fire. It reloads by itself, on the gauge. */
  fire(): void {
    if (!this.player.fighting || this.oneShot || this.blockHeld) return;
    if (this.gunReady < 1) this.showMessage(`Reloading, ${Math.ceil((1 - this.gunReady) * gunReloadSeconds(this.fighter))} s`);
    else this.playOnce("ShotFast");
  }

  private updateAnimation(dt: number): void {
    const { player, character } = this;
    if (!character) return;
    const animator = character.animator;
    // The dead stay down until the respawn clears this.
    if (this.oneShot && this.respawn <= 0 && (animator.finished || player.locomotion === "air")) {
      this.oneShot = false;
      player.acting = false;
    }
    if (!this.oneShot) {
      // A clip cut short may never have reached its event, so settle the weapons here.
      this.bladeDrawn = player.fighting;
      this.gunOut = false;
      const pace = player.speed / config.clipRunSpeed;
      const fight = player.fighting;
      const guard = fight && this.blockHeld && player.locomotion !== "air" && player.locomotion !== "swim";
      player.acting = guard; // combat speed, as the patch holds a block to
      const order = this.orders.get(this.session.player);
      if (order?.kind === "animation" && !order.quest && animator.has(order.clip)) animator.play(order.clip);
      else if (guard) animator.play("block");
      else switch (player.locomotion) {
        case "idle":
          // A chosen pistol is held up, as the patch's Aim action does.
          if (fight && this.weapon === 2) animator.play("Aim");
          else animator.rest(fight ? STAND_ARMED : STAND);
          break;
        case "run":
          animator.play(fight ? "fight run" : "run", { speed: Math.max(0.6, pace) });
          break;
        case "walk":
          animator.play("walk");
          break;
        case "back":
          animator.play(fight ? "fight back run" : "back run", { speed: Math.max(0.6, pace) });
          break;
        case "air":
          animator.play("jump", { loop: false });
          break;
        case "swim":
          animator.play("swim");
          break;
      }
    }

    // A chosen pistol stays out; the sword goes back to the belt so one hand holds one weapon.
    const pistol = this.weapon === 2 && player.fighting;
    character.setSlot("blade", this.bladeDrawn && !pistol ? "Saber_hand" : "Saber_belt");
    character.setSlot("gun", pistol || this.gunOut ? "Gun_Hand" : "Gun_Belt");

    this.weaponIdle(dt);
    character.update(dt);
    const g = character.group;
    g.position.set(player.pos.x, player.pos.y, player.pos.z);
    g.rotation.y = player.bodyYaw;
    // Out of sight only for the camera that follows the player: a scene's own stands elsewhere, and has them in the picture.
    const scene = !!(this.cameraSpot ?? this.friendCamera);
    const close = this.cameraGap <= CHARACTER_FADE_DISTANCE;
    character.setVisible(scene || (!player.firstPerson && !close), scene || player.firstPerson || !close);

  }

  /** LAi_type_player_CharacterUpdate: standing about with a weapon out and no alarm on, for five minutes. */
  private weaponIdle(dt: number): void {
    const { player } = this;
    if (!player.fighting || this.oneShot || player.locomotion !== "idle" || player.acting || this.groups.alarmActive) this.weaponTime = 0;
    else if ((this.weaponTime += dt) > WEAPON_IDLE_SECONDS) this.toggleFight();
  }
  private weaponTime = 0;

  /** Keeps the player out of people, pushing along the walk mesh so walls still hold. */
  private separatePlayer(): void {
    const { player, mesh } = this;
    if (!mesh) return;
    for (const person of this.people) {
      if (person.dead) continue;
      const dx = player.pos.x - person.pos.x;
      const dz = player.pos.z - person.pos.z;
      const d = Math.hypot(dx, dz);
      // Someone on their way shares the shove, and it is a small one. A guide setting off from the spot the player came in
      // at (Douwesen_Jungle_02, reload3) must not throw them back into the way out behind it (reload3_back, 2.5 m off).
      const errand = person.sheet && this.orders.get(person.sheet)?.kind;
      const passing = !!person.walker && !person.hostile && (person.walker.walking || errand === "goto" || errand === "follow");
      const gap = person.hostile ? BODY_RADIUS * 2 : PASSING_GAP;
      if (d >= gap || d < 1e-4 || Math.abs(person.pos.y - player.pos.y) > 1.5) continue;
      const push = passing ? (gap - d) / 2 : gap - d;
      if (passing) {
        person.walker!.nudge((-dx / d) * push, (-dz / d) * push);
        person.pos = person.walker!.pos;
      }
      const to = { x: player.pos.x + (dx / d) * push, y: player.pos.y, z: player.pos.z + (dz / d) * push };
      player.node = mesh.move(player.node, to, player.pos);
    }
  }

  /** LAi_Character_Dead_Process: whoever fell is taken out of the place ten seconds later. */
  private clearDead(dt: number): void {
    if (!this.people.some((p) => p.dead)) return;
    this.people = this.people.filter((person) => {
      if (!person.dead) return true;
      person.deadFor = (person.deadFor ?? 0) + dt;
      if (person.deadFor < BODY_SECONDS) return true;
      this.wounds.set(person.def, 0);
      this.crowd.remove(person.character.group);
      return false;
    });
  }

  /** The same between the people themselves, for those on their feet: the seated and the lying are left where they are. */
  private separatePeople(): void {
    const up = this.people.filter((p) => {
      const order = p.sheet ? this.orders.get(p.sheet) : undefined;
      return p.walker && !p.dead && !isLying(p) && !(order?.kind === "animation" && !order.quest);
    });
    for (let i = 0; i < up.length; i++) {
      for (let j = i + 1; j < up.length; j++) {
        if (!partBodies(up[i].walker!, up[j].walker!, PASSING_GAP, i + j)) continue;
        up[i].pos = up[i].walker!.pos;
        up[j].pos = up[j].walker!.pos;
      }
    }
  }

  private updatePeople(dt: number): void {
    const { pos } = this.player;
    this.frameIndex++;
    if (this.coop?.guest) return this.coop.movePeople(dt);
    for (const person of this.people) {
      const { walker, character } = person;
      const distance = Math.hypot(person.pos.x - pos.x, person.pos.z - pos.z);
      if (!person.dead) {
        const { fighter, sheet } = person;
        fighter.hp = Math.min(fighter.maxHp, fighter.hp + REGEN_PER_SECOND * dt + (sheet ? this.physic(sheet, dt) : 0));
        if (sheet && (person.drinkIn = (person.drinkIn ?? 0) - dt) <= 0) {
          person.drinkIn = TICK;
          if (this.isOfficer(person)) this.officerDrinks(person);
        }
      }
      const order = person.sheet ? this.orders.get(person.sheet) : undefined;
      if (order?.kind === "attack" && !person.dead) {
        person.hostile = true;
        person.armed = true;
      }
      // An actor has only the orders a quest gives, and a boarder's fight is updateBoarder's.
      const enemy = person.dead || person.side || order?.kind === "attack" ? null : this.enemyFor(person, dt);
      if (enemy) {
        person.foe = enemy === this.me ? null : (enemy as Person);
        person.hostile = true;
      } else if (person.hostile && !person.dead && !person.side && order?.kind !== "attack") this.calmDown(person);
      const free = !person.dead && !person.side && !enemy && !person.hostile && !order;
      const habit = free ? this.habitOf(person) : null;
      if (!free) person.habit?.interrupt();
      if (person.dead) {
        // Lies where it fell; the clip holds its last frame.
        person.habit = null;
      } else if (person.side) {
        this.updateBoarder(person, dt);
      } else if (enemy) {
        if (person.afraid) {
          const at = this.groupsWorld.pos(enemy);
          if (this.typeOf(person) === "citizen" && person.walker) this.flee(person, enemy, dt);
          else this.cower(person);
        } else this.fightEnemy(person, enemy, dt);
      } else if (person === this.speaker && !person.hostile) {
        if (walker && !isLying(person)) {
          walker.faceToward(this.nearestPlayer(person.pos), dt);
          person.yaw = walker.yaw;
        }
        if (person.acting && character.animator.finished) person.acting = false;
        if (!person.acting) this.rest(person);
      } else if (order && order.kind !== "attack") {
        this.updateOrder(person, order, distance, dt);
        // For the side-by-side test: what someone on a scripted order is doing, every two seconds.
        person.traceAt = (person.traceAt ?? 0) - dt;
        if (person.traceAt <= 0 && person.sheet) {
          person.traceAt = 2;
          sbsTrace(`anim: ${person.sheet.get("id")} ${order.kind}${"sit" in order && order.sit ? " SITTING" : ""} clip "${character.animator.actionName}" idle ${person.idle} walker ${!!walker} hostile ${person.hostile}`);
        }
      } else if (order?.kind === "attack" && order.to && order.to !== this.session.player && this.people.some((p) => p.sheet === order.to && !p.dead)) {
        // LAi_ActorAttack(chr, target): at that character, not the player (Nigel Blythe and Artois Voysey fight each other).
        const foe = this.people.find((p) => p.sheet === order.to && !p.dead)!;
        person.foe = foe;
        person.hostile = true;
        person.armed = true;
        this.fightPlayer(person, Math.hypot(foe.pos.x - person.pos.x, foe.pos.y - person.pos.y, foe.pos.z - person.pos.z), dt, foe.pos);
      } else if (person.hostile) {
        person.foe = null; // LAi_ActorAttack at the player, or at one who is gone
        this.fightPlayer(person, distance, dt);
      } else if (person.acting) {
        if (character.animator.finished) person.acting = false;
      } else if (walker) {
        const ahead =
          Math.sin(walker.yaw) * (pos.x - person.pos.x) + Math.cos(walker.yaw) * (pos.z - person.pos.z) > 0;
        const blocked = ahead && distance < BODY_RADIUS * 2.4;
        habit?.update(dt);
        const strolls = !habit || habit.tmpl === "walk";
        if (strolls || walker.walking) walker.update(dt, blocked, strolls ? (goal) => this.goalTaken(person, goal) : undefined);
        if (habit && !walker.walking && !strolls && habit.facing !== null) walker.faceYaw(habit.facing, dt);
        const moving = walker.walking && !blocked;
        person.yaw = walker.yaw;
        if (person.clip) this.playClip(person);
        else if (moving) character.animator.play(walker.speed > 2 ? "run" : "walk");
        else this.rest(person);
      } else {
        habit?.update(dt);
        if (person.clip) this.playClip(person);
        else this.rest(person);
      }
      character.group.position.set(person.pos.x, person.pos.y, person.pos.z);
      character.group.rotation.y = person.yaw;

      // Skinning is the costly part, so the far crowd animates less often.
      person.owed += dt;
      const fightClose = person.hostile || person.dead;
      const interval = fightClose || distance < 25 ? 1 : distance < 60 ? 3 : 8;
      if ((this.frameIndex + person.phase) % interval === 0) {
        character.update(person.owed);
        person.owed = 0;
      }
    }
  }

  private updateCamera(dt: number): void {
    const { player } = this;
    const { x, y, z } = player.pos;
    const yaw = player.viewYaw;
    const look = new THREE.Vector3(Math.sin(yaw) * Math.cos(player.pitch), -Math.sin(player.pitch), Math.cos(yaw) * Math.cos(player.pitch));

    let eye: THREE.Vector3;
    let target: THREE.Vector3;
    const spot = this.cameraSpot ?? this.friendCamera?.eye;
    if (!spot) this.cameraEye = null;
    if (spot) {
      // The scene's own camera (a locator of the place): held there, and turned to the player.
      const at = (!this.cameraSpot && this.friendCamera?.at) || player.pos;
      target = new THREE.Vector3(at.x, at.y + CHARACTER_HEIGHT * LOOK_HEIGHT, at.z);
      const goal = new THREE.Vector3(spot.x, spot.y, spot.z);
      this.cameraEye = this.cameraEye ? this.cameraEye.lerp(goal, 1 - Math.exp(-4 * dt)) : this.camera ? new THREE.Vector3(this.camera.position.x, this.camera.position.y, -this.camera.position.z).lerp(goal, 1 - Math.exp(-4 * dt)) : goal;
      eye = this.cameraEye;
    } else if (player.firstPerson) {
      eye = new THREE.Vector3(x, y + EYE_HEIGHT, z);
      target = eye.clone().add(look);
    } else {
      target = new THREE.Vector3(x, y + CHARACTER_HEIGHT * LOOK_HEIGHT, z);
      // Without the easing, sloping ground snaps the camera in and out as the mouse moves.
      this.cameraGap = followRadius(this.cameraGap, this.cameraDistance(target, look), dt);
      eye = target.clone().addScaledVector(look, -this.cameraGap);
    }
    // Into display space, where z is mirrored.
    this.camera.position.set(eye.x, eye.y, -eye.z);
    this.camera.lookAt(target.x, target.y, -target.z);
  }

  /** Pulls the camera in front of level geometry between it and the character. */
  private cameraDistance(target: THREE.Vector3, look: THREE.Vector3): number {
    const origin = target.clone();
    const direction = look.clone().multiplyScalar(-1);
    this.raycaster.set(origin, direction);
    this.raycaster.far = this.cameraZoom + CAMERA_CLEARANCE;
    let distance = this.cameraZoom;
    for (const collider of this.colliders) {
      const hit = this.raycaster.intersectObject(collider, false)[0];
      if (hit) distance = Math.min(distance, cameraReach(hit.distance, CAMERA_CLEARANCE));
    }
    return distance;
  }

  private draw(): void {
    const { renderer, scene, camera, target, sea } = this;
    // Walking only: at sea and on the map no character is on show.
    if (this.mesh && !this.helm && !this.mapShip && !this.loading && this.character) {
      this.shadows ??= new ShadowSystem(scene, SHADOW_DENSITY_HEAD, SHADOW_DENSITY_FOOT);
      const casters: ShadowCaster[] = [this.character, ...this.people.map((p) => p.character)];
      const [sx, sy, sz] = shadowSunDirection(this.weather);
      const eye: V3 = [camera.position.x, camera.position.y, -camera.position.z];
      this.shadows.update(renderer, casters, [sx, sy, sz], eye, this.lighting.fogDensity.value, this.frameTime, this.colliders);
    } else this.shadows?.hide();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    let shoreDepth: THREE.DepthTexture | null = null;
    if (sea && this.location?.hasSea && this.hasShoreMeshes && !this.shoreMap) {
      this.shoreTarget ??= new THREE.WebGLRenderTarget(1024, 1024, {
        depthTexture: new THREE.DepthTexture(1024, 1024, THREE.UnsignedIntType),
      });
      const shoreCamera = this.shoreCamera;
      shoreCamera.position.set(Math.round(camera.position.x), 32, Math.round(camera.position.z));
      shoreCamera.rotation.x = -Math.PI / 2;
      shoreCamera.layers.set(1);
      const material = scene.overrideMaterial;
      const clipping = renderer.localClippingEnabled;
      renderer.setRenderTarget(this.shoreTarget);
      renderer.localClippingEnabled = true;
      scene.overrideMaterial = this.shoreDepthMaterial;
      try {
        renderer.render(scene, shoreCamera);
      } finally {
        renderer.localClippingEnabled = clipping;
        scene.overrideMaterial = material;
      }
      shoreDepth = this.shoreTarget.depthTexture;
    }
    renderer.setRenderTarget(null);
    renderer.render(this.postScene, this.postCamera);
    if (this.mapShip && !this.loading) {
      this.mapCompass?.render(renderer, camera);
      this.mapCounter?.render(renderer);
    }
    if (sea && this.location?.hasSea) {
      const eye = camera.position;
      this.mirror ??= new SeaMirror();
      const mirror = this.mirror;
      const below = () => mirror.render(renderer, scene, eye);
      if (this.heavens) this.heavens.mirror(new THREE.Vector3(eye.x, eye.y, -eye.z), below);
      else below();
      this.wakes.render(renderer, eye.x, -eye.z);
      sea.surround(this.wind.angle, mirror.texture, this.wakes);
      sea.update(this.time.value, camera, target, shoreDepth, this.shoreCamera.position, this.shoreMap);
      renderer.autoClear = false;
      renderer.render(sea.scene, camera);
      this.splashes?.useDepth(target);
      this.afterSeaDepth.value = target.depthTexture;
      this.afterSeaViewport.value.set(target.width, target.height);
      if (this.afterSeaWorld.children.length || this.rain?.group.parent === this.afterSea) renderer.render(this.afterSea, camera);
      renderer.autoClear = true;
    } else if (this.particles?.systems.length || this.particles?.others.size) {
      // A place without the sea: its fires and candles, and a quest's smoke, are all there is to add.
      renderer.autoClear = false;
      this.afterSeaDepth.value = target.depthTexture;
      this.afterSeaViewport.value.set(target.width, target.height);
      renderer.render(this.afterSea, camera);
      renderer.autoClear = true;
    }
    if (this.heavens?.hasSun && !this.mapShip) {
      // SunGlow is at the end of the layer, and sunglow_noz and the flares ask nothing of the depth.
      const layers = camera.layers.mask;
      camera.layers.set(LAST_LAYER);
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
      camera.layers.mask = layers;
    }
    const glows = () => this.lights.some((l) => l.corona?.visible) || [...this.bladeTrails.values()].some((t) => t.mesh.visible);
    if (!this.mapShip && (this.coop?.avatars.size || glows())) {
      const layers = camera.layers.mask;
      camera.layers.set(OVER_SEA_LAYER);
      this.afterSeaDepth.value = target.depthTexture;
      this.afterSeaViewport.value.set(target.width, target.height);
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
      camera.layers.mask = layers;
    }
  }

  frame(dt: number): void {
    this.frameTime = dt;
    this.pullDate();
    if (this.godMode) this.applyGodMode();
    const spoken = this.speaker;
    const ui = this.shops?.ui;
    if (spoken && (this.respawn > 0 || spoken.dead || spoken.hostile)) {
      this.status.dialog = null;
      if (ui?.open) ui.close();
    }
    if (ui?.open) {
      try {
        ui.frame(dt);
      } catch (e) {
        console.warn(e);
        ui.close();
      }
    }
    if (!this.status.dialog && !ui?.open && !this.shopOpening && this.talkStarting === 0) {
      this.speaker?.habit?.endTalk();
      this.speaker = null;
      if (this.afterTalk) this.questDone(this.afterTalk);
      this.afterTalk = "";
      for (const [who, order] of this.heldTalks.splice(0)) if (who.get("chr_ai.type").toLowerCase() === "actor") this.stage.order(who, order);
    }
    this.updateRansack();
    this.updateMenus();
    this.updateFade(dt);
    this.time.value += dt;
    if (this.coop) this.time.value = this.coop.clock(this.time.value, dt);
    if (!this.loading) {
      if (!this.mapShip) this.updateWind(dt);
      this.updateGulls(dt);
      this.updateButterflies(dt);
      if (!this.helm) {
        const eye = this.camera.position;
        this.wildlife?.update(dt, this.player.pos, { x: eye.x, y: eye.y, z: -eye.z });
        this.updateBodySplash(dt);
        this.particles?.update(dt);
      }
      this.rain?.update(dt, this.camera.position);
      this.updateLightning(dt);
      const waves = this.sea?.waves;
      if (this.waterRings && waves) this.waterRings.update(dt, (x, z) => waves.sample(x, z).y);
    }
    this.sea?.waves.update(this.time.value, this.camera.position.x, -this.camera.position.z);
    // The scripts mend and hurt the ship through Ship.HP and Ship.SP, as ActivateSpecRepair's events do: they see
    // the ship as she is, and what they change comes back.
    const afloat = this.helm && !this.loading ? this.flagship : null;
    if (afloat) this.saveShip(afloat, this.session.player);
    // So do quests with the other ships: the artefact takes the Black Pearl from 100000 to what the player's ships have
    // together (post_use_artefact), which it reads from the companions' sheets.
    const others = afloat ? this.enemies.filter((e) => !e.war.sinking && !e.fort) : [];
    for (const e of others) if (e.friend) this.saveShip(e.war, e.captain);
    const hulls = others.map((e) => e.captain.get("Ship.HP"));
    if (!this.loading) this.updateEvents(dt);
    others.forEach((e, i) => {
      const hp = e.captain.get("Ship.HP");
      if (hp !== hulls[i] && Number(hp) > 0) e.war.hp = Number(hp);
    });
    if (afloat && afloat === this.flagship) {
      const { player } = this.session;
      afloat.hp = Math.min(afloat.type.hp, Number(player.get("Ship.HP")) || afloat.hp);
      afloat.sp = Math.min(afloat.fit.maxSp || Infinity, Number(player.get("Ship.SP")) || afloat.sp);
    }
    if (this.commands.open && (this.commandsAtSea ? !this.helm : !this.mesh || !!this.helm)) this.commands.close();
    if (this.mesh && !this.loading) {
      this.stayed += dt;
      const guest = !!this.coop?.guest;
      if (!guest) this.groups.update(dt);
      this.bobMooredShip();
      if (this.respawn > 0 || this.status.dialog || ui?.open) Object.assign(this.input, emptyInput());
      else this.updatePlayerOrder(dt);
      this.player.update(this.mesh, this.input, dt);
      this.updateFight(dt);
      this.separatePlayer();
      if (!guest) {
        this.separatePeople();
        this.clearDead(dt);
      }
      const seated = this.seatPlayer() || !!this.coop?.sit();
      this.input.lookX = 0;
      this.input.lookY = 0;
      this.input.jumpPressed = false;
      this.updateNearby();
      this.updateAutoReload();
      this.updateQuests(dt);
      this.updateBoarding(dt);
      this.updateFadingItems(dt);
      this.updateAnimation(dt);
      if (seated && this.character?.animator.has(SIT[0])) this.character.animator.rest(SIT);
      this.updatePeople(dt);
      this.updateBladeTrails(dt);
      this.spreadCrowd(dt);
      this.updateCamera(dt);
      this.updateLights(dt);
      this.updateAlarm();
      this.updateMoveSounds();
      this.followWorld(dt);
    } else if (this.helm && !this.loading && ((!ui?.open && !this.held) || this.coop?.mates)) {
      // A screen stops the sea and the map, as it does everywhere in the original. Only a conversation on land does not.
      this.updateSea(dt);
      this.followWorld(dt);
    } else if (this.mapShip && !this.loading && !ui?.open && !this.held) {
      this.updateMap(dt);
      this.followWorld(dt);
    }
    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.status.message = null;
    }
    this.log.update(dt);
    this.coop?.update(dt);
    this.updateGuide(dt);
    this.draw();
  }

  get debug() {
    return { colliders: this.colliders.length, people: this.people.length };
  }
}

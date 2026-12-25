import type { Approach } from "./approach";
import { Obj, toNumber, toText, type Native, type Vm } from "../script/vm";

/**
 * What quests tell characters to do, from LAi_actor.c. The scripts drive this through the engine's templates, which
 * are the game's business here, so these calls become orders that the game carries out frame by frame. Every order with
 * a quest must finish, whatever happens: the story waits on it.
 */
export type Order =
  /** talk: the seconds a talk with another character lasts (LAi_ActorDialog's last argument); with the player it lasts as long as they like. way: how far their walk up to the other has got; met: they are talking. */
  | { kind: "dialog"; to: Obj | null; quest: string; left: number; sit?: boolean; talk?: number; way?: Approach; met?: boolean }
  | {
      kind: "goto";
      group: string;
      locator: string;
      quest: string;
      left: number;
      run: boolean;
      started?: boolean;
      then?: [string, string, string];
      /** Times the goal was found taken (Location_CharacterBusyPos), and the wait that follows one. */
      busy?: number;
      wait?: number;
      /** Seconds spent turning toward the way before the first step. */
      turned?: number;
    }
  | { kind: "follow"; to: Obj | null; quest: string; left: number; way?: Approach }
  /** With no quest it is a pose, held until something else is asked of them (LAi_type_actor_TemplateComplite resets nothing). */
  | { kind: "animation"; clip: string; quest: string; left: number; started?: boolean }
  | { kind: "attack"; quest: string; to: Obj | null }
  | { kind: "afraid"; of: Obj | null; quest: string; left: number }
  /** with: who a character waiting for a talk (LAi_ActorWaitDialog) will talk to, and no one else. */
  | { kind: "stand"; sit?: boolean; by?: string; with?: Obj | null };

export interface Stage {
  order(who: Obj, order: Order | null): void;
  /** They became an actor: they stop, but keep any order they already have. */
  hold(who: Obj): void;
  /** LAi_ActorSetStayMode: up from a chair; an errand under way goes on. */
  stayMode(who: Obj): void;
  /** LAi_ActorSetLayMode: lying down is how they rest from here on, through a talk too. */
  layMode(who: Obj): void;
  /** Their address changed, by ChangeCharacterAddressGroup. */
  moved(who: Obj): void;
  /** LAi_Fade: to black and back, while its two quests run. */
  fade(): void;
  /** CreateEntity(&artifact, "artifact"), as the artefact is used against the Black Pearl. */
  plasma?(): void;
  /** The world map is up: IsEntity(&worldMap), which the MapEnter condition reads. */
  onMap(): boolean;
  fightMode(on: boolean): void;
  lockFight(locked: boolean): void;
  /** LAi_group_SetRelation. */
  groupRelation(a: string, b: string, relation: string): void;
  /** Someone changed group. */
  groupsChanged(): void;
  /** LAi_ActorTurnToCharacter and its kin: turn to face this character or locator. */
  turn(who: Obj, to: Obj | { group: string; locator: string }): void;
  /** GameOver: the end of this game, by what killed the player. */
  gameOver(kind: string): void;
  /** LaunchMainMenu: a quest puts the main menu up (end_game, after the credits). */
  mainMenu(): void;
  /** StartVideo: a movie, and ievntEndVideo once it is over. */
  video(name: string): void;
  /** Sea_MapLoad: to the world map, from these sea coordinates if given. */
  toMap(at: { x: number; z: number; yaw: number } | null): void;
  /** LAi_SetOfficerType: up from the chair, on their feet and ready to fight beside the player. */
  officer(who: Obj): void;
  /** locCameraToPos and locCameraFollow: the camera held at a spot, looking at the player, and back behind them. */
  cameraToPos(at: { x: number; y: number; z: number } | null): void;
  /** GetCharacterPos: where a character stands in the loaded place, or null when they are not in it. */
  where(who: Obj): { x: number; y: number; z: number } | null;
  /** CheckLocationPosition: whether this point lies on the walk mesh, as a character can stand on it. */
  walkable(x: number, y: number, z: number): boolean;
  /** LAi_SetCitizenType: they take up a citizen's wandering between the place's goto points, wherever they stand. */
  citizen(who: Obj): void;
  /** PlayStereoSound, and Play3DSound at a place. */
  sound(name: string, at: { x: number; y: number; z: number } | null): void;
  /** CreateParticleSystem and CreateParticleSystemX, in a place on land. */
  particles(name: string, at: { x: number; y: number; z: number }, direction?: { x: number; y: number; z: number }): void;
  /** QuestToSeaLogin_Launch: to sea at a spot of a quest's choosing, with the groups it names. */
  toSea(login: Obj): void;
}

/** Past this a quest's walk is over, wherever the walker got to. */
const NO_TIMEOUT = 60;

/** Adds to a script function: the script still runs, and then this does. */
function also(vm: Vm, name: string, hook: Native): void {
  const key = name.toLowerCase();
  const script = vm.functions.get(key);
  if (!script) return;
  const kept = `__script_${key}`;
  vm.functions.set(kept, script);
  vm.native(name, (m, args) => {
    const out = m.call(kept, args);
    hook(m, args);
    return out;
  });
}

/** How far a group sees an enemy, hears one through anything, and passes the word to its own (LAI_GROUP_DEF_* unless set). */
export function groupRadii(vm: Vm, group: string): { look: number; hear: number; say: number } {
  const set = (vm.globals.get("lai_grp_relations") as Obj | undefined)?.path(`radii.${group}`, false);
  const radius = (key: string, usual: number) => (set?.has(key) ? Number(set.get(key)) : usual);
  return { look: radius("look", 15), hear: radius("hear", 2.5), say: radius("say", 15) };
}

export function installActors(vm: Vm, stage: () => Stage | null): void {
  const send = (who: unknown, order: Order | null) => {
    if (who instanceof Obj) stage()?.order(who, order);
  };
  // LAi_type_actor_Error: whoever has another role by now takes no orders. Conceicao's governor is told twice to close
  // Hawk's trial, by the witness and by the guard, and is back at his desk the second time.
  const give = (who: unknown, order: Order | null) => {
    if (who instanceof Obj && who.get("chr_ai.type").toLowerCase() === "actor") send(who, order);
  };
  const seconds = (value: unknown) => {
    const n = toNumber(value as never);
    return n > 0 ? n : NO_TIMEOUT;
  };
  const obj = (value: unknown) => (value instanceof Obj ? value : null);
  const walking = (run: boolean): Native => (_, [who, group, locator, quest, timeout]) =>
    give(who, { kind: "goto", group: toText(group), locator: toText(locator), quest: toText(quest), left: seconds(timeout), run });
  const leaving = (run: boolean): Native => (_, [who, group, locator, where, inGroup, inLocator, quest, timeout]) =>
    give(who, {
      kind: "goto",
      group: toText(group),
      locator: toText(locator),
      quest: toText(quest),
      left: seconds(timeout),
      run,
      then: [toText(where), toText(inGroup), toText(inLocator)],
    });

  vm.native("LAi_ActorDialog", (_, [who, to, quest, timeout, dlgTime]) => give(who, { kind: "dialog", to: obj(to), quest: toText(quest), left: seconds(timeout), talk: Math.max(0, toNumber(dlgTime)) }));
  vm.native("LAi_ActorDialogNow", (_, [who, to, quest]) => give(who, { kind: "dialog", to: obj(to), quest: toText(quest), left: 0 }));
  vm.native("LAi_ActorSelfDialog", (_, [who, quest]) => give(who, { kind: "dialog", to: obj(who), quest: toText(quest), left: 0 }));
  vm.native("LAi_ActorGoToLocator", walking(false));
  vm.native("LAi_ActorRunToLocator", walking(true));
  vm.native("LAi_ActorGoToLocation", leaving(false));
  vm.native("LAi_ActorRunToLocation", leaving(true));
  vm.native("LAi_ActorFollow", (_, [who, to, quest, timeout]) => give(who, { kind: "follow", to: obj(to), quest: toText(quest), left: seconds(timeout) }));
  vm.native("LAi_ActorFollowEverywhere", (_, [who, quest]) => {
    if (who instanceof Obj) who.set("location.follower", "1"); // through every door, until the scripts give them another role
    give(who, { kind: "follow", to: null, quest: toText(quest), left: Infinity });
  });
  vm.native("LAi_ActorAnimation", (_, [who, clip, quest, timeout]) => give(who, { kind: "animation", clip: toText(clip), quest: toText(quest), left: seconds(timeout) }));
  vm.native("LAi_ActorAttack", (_, [who, to, quest]) => give(who, { kind: "attack", quest: toText(quest), to: obj(to) }));
  vm.native("LAi_ActorAfraid", (_, [who, of, quest]) => give(who, { kind: "afraid", of: obj(of), quest: toText(quest), left: NO_TIMEOUT }));
  vm.native("LAi_ActorWaitDialog", (_, [who, by]) => give(who, { kind: "stand", by: "LAi_ActorWaitDialog", with: obj(by) }));
  vm.native("LAi_ActorStay", (_, [who]) => give(who, { kind: "stand", by: "LAi_ActorStay" }));
  // Only the actor's mode and standing animation (LAi_actor.c): a goto in hand goes on. LAi_type_actor_Init calls it
  // on every login, so a stand order here would end the errand a login is meant to carry over.
  vm.native("LAi_ActorSetStayMode", (_, [who]) => {
    if (who instanceof Obj) stage()?.stayMode(who);
  });
  also(vm, "LAi_ActorSetLayMode", (_, [who]) => {
    if (who instanceof Obj) stage()?.layMode(who);
  });
  vm.native("LAi_ActorSetSitMode", (_, [who]) => give(who, { kind: "stand", sit: true }));
  const turning = (who: unknown, to: Obj | { group: string; locator: string }) => {
    if (who instanceof Obj) stage()?.turn(who, to);
  };
  vm.native("LAi_ActorTurnToCharacter", (_, [who, to]) => {
    if (to instanceof Obj) turning(who, to);
  });
  vm.native("LAi_ActorTurnByLocator", (_, [who, group, locator]) => turning(who, { group: toText(group), locator: toText(locator) }));
  vm.native("LAi_ActorTurnToLocator", (_, [who, group, locator]) => turning(who, { group: toText(group), locator: toText(locator) }));
  also(vm, "LAi_group_SetRelation", (_, [a, b, relation]) => stage()?.groupRelation(toText(a), toText(b), toText(relation)));
  // CharactersGroups keeps each group's radii. Kept on the relations object, which LAi_group_Init fills before any stage is up.
  for (const [name, key] of [["LAi_group_SetLookRadius", "look"], ["LAi_group_SetHearRadius", "hear"], ["LAi_group_SetSayRadius", "say"]]) {
    also(vm, name, (m, [group, radius]) => {
      (m.globals.get("lai_grp_relations") as Obj | undefined)?.path(`radii.${toText(group)}`)?.set(key, toNumber(radius));
    });
  }
  also(vm, "LAi_group_MoveCharacter", () => stage()?.groupsChanged());
  vm.native("LAi_SetFightMode", (_, [, on]) => stage()?.fightMode(toNumber(on) !== 0));
  vm.native("LAi_LockFightMode", (_, [, locked]) => stage()?.lockFight(toNumber(locked) !== 0));
  also(vm, "LAi_Fade", () => stage()?.fade());
  // A fantom's body is the game's to make, once the scripts have finished with it.
  vm.native("CreateCharacter", () => 1);
  also(vm, "LAi_SetOfficerType", (_, [who]) => {
    if (who instanceof Obj) stage()?.officer(who);
  });
  vm.native("locCameraToPos", (_, [x, y, z]) => {
    stage()?.cameraToPos({ x: toNumber(x), y: toNumber(y), z: toNumber(z) });
    return 1;
  });
  vm.native("locCameraFollow", () => {
    stage()?.cameraToPos(null);
    return 1;
  });
  // GetCharacterPos(chr, &x, &y, &z): PlaceCharacter and the officers' login choose the goto locator nearest here.
  vm.native("GetCharacterPos", (v, [who]) => {
    const at = who instanceof Obj ? stage()?.where(who) : null;
    if (!at) return 0;
    v.writeRef(1, at.x);
    v.writeRef(2, at.y);
    v.writeRef(3, at.z);
    return 1;
  });
  // A locator under a table or in a wall is no place to put anyone: LAi_FindNearestFreeLocator skips it.
  vm.native("CheckLocationPosition", (_, [, x, y, z]) => (stage()?.walkable(toNumber(x), toNumber(y), toNumber(z)) ?? true ? 1 : 0));
  vm.native("StartVideo", (_, [name]) => stage()?.video(toText(name)));
  vm.native("PlayStereoSound", (_, [name]) => {
    stage()?.sound(toText(name), null);
    return 1;
  });
  vm.native("Play3DSound", (_, [name, x, y, z]) => {
    stage()?.sound(toText(name), { x: toNumber(x), y: toNumber(y), z: toNumber(z) });
    return 1;
  });
  vm.native("CreateParticleSystem", (_, [name, x, y, z]) => {
    stage()?.particles(toText(name), { x: toNumber(x), y: toNumber(y), z: toNumber(z) });
    return 1;
  });
  vm.native("CreateParticleSystemX", (_, [name, x, y, z, ax, ay, az]) => {
    stage()?.particles(toText(name), { x: toNumber(x), y: toNumber(y), z: toNumber(z) }, { x: toNumber(ax), y: toNumber(ay), z: toNumber(az) });
    return 1;
  });
  vm.native("LaunchMainMenu", () => stage()?.mainMenu());
  vm.native("GameOver", (_, [kind]) => stage()?.gameOver(toText(kind)));
  vm.native("Sea_MapLoad", () => {
    vm.globals.set("bskipsealogin", 1);
    stage()?.toMap(null);
  });
  vm.native("Sea_MapLoadXZ_AY", (_, [x, z, ay]) => {
    vm.globals.set("bskipsealogin", 1);
    stage()?.toMap({ x: toNumber(x), z: toNumber(z), yaw: toNumber(ay) });
  });
  vm.native("QuestToSeaLogin_Launch", () => {
    const login = vm.globals.get("questtosealoginer");
    if (login instanceof Obj) stage()?.toSea(login);
  });
  vm.native("CreateEntity", (_, [, type]) => {
    if (toText(type ?? "").toLowerCase() === "artifact") stage()?.plasma?.();
    return 1;
  });
  vm.native("IsEntity", (_, [o]) => {
    if (!(o instanceof Obj)) return 0;
    return o === vm.globals.get("worldmap") ? (stage()?.onMap() ? 1 : 0) : 1;
  });
  also(vm, "ChangeCharacterAddressGroup", (_, [who]) => {
    if (who instanceof Obj) stage()?.moved(who);
  });
  for (const free of ["LAi_SetPlayerType", "LAi_SetWarriorTypeNoGroup", "LAi_SetWarriorType", "LAi_SetCitizenType", "LAi_SetCitizenTypeNoGroup", "LAi_SetPatrolType", "LAi_SetPatrolTypeNoGroup"]) {
    also(vm, free, (_, [who]) => send(who, null));
  }
  for (const wanders of ["LAi_SetCitizenType", "LAi_SetCitizenTypeNoGroup", "LAi_SetPatrolType", "LAi_SetPatrolTypeNoGroup"]) {
    also(vm, wanders, (_, [who]) => {
      if (who instanceof Obj) stage()?.citizen(who);
    });
  }
  for (const held of ["LAi_SetActorType", "LAi_SetActorTypeNoGroup", "LAi_type_actor_Reset"]) {
    also(vm, held, (_, [who]) => {
      if (who instanceof Obj) stage()?.hold(who);
    });
  }
  // The posts: each _Init drops whatever the actor was doing (LAi_tmpl_stay_InitTemplate) and stands them where they are.
  for (const post of ["LAi_SetGuardianType", "LAi_SetGuardianTypeNoGroup", "LAi_SetMerchantType", "LAi_SetMerchantTypeNoGroup", "LAi_SetHuberStayType", "LAi_SetHuberStayTypeNoGroup"]) {
    also(vm, post, (_, [who]) => send(who, { kind: "stand", by: post }));
  }
  for (const seated of ["LAi_SetSitType", "LAi_SetSitTypeNoGroup"]) also(vm, seated, (_, [who]) => send(who, { kind: "stand", sit: true }));
  for (const stood of ["LAi_SetStayType", "LAi_SetStayTypeNoGroup"]) also(vm, stood, (_, [who]) => send(who, { kind: "stand", by: stood }));
}

import { Obj, toNumber, toText, type Native, type Vm } from "../script/vm";

/**
 * What quests tell characters to do, from LAi_actor.c. The scripts drive this through the engine's templates, which
 * are the game's business here, so these calls become orders that the game carries out frame by frame. Every order with
 * a quest must finish, whatever happens: the story waits on it.
 */
export type Order =
  | { kind: "dialog"; to: Obj | null; quest: string; left: number; sit?: boolean }
  | { kind: "goto"; group: string; locator: string; quest: string; left: number; run: boolean; started?: boolean; then?: [string, string, string] }
  | { kind: "follow"; to: Obj | null; quest: string; left: number }
  | { kind: "animation"; clip: string; quest: string; left: number; started?: boolean }
  | { kind: "attack"; quest: string; to: Obj | null }
  | { kind: "afraid"; of: Obj | null; quest: string; left: number }
  | { kind: "stand"; sit?: boolean };

export interface Stage {
  order(who: Obj, order: Order | null): void;
  /** They became an actor: they stop, but keep any order they already have. */
  hold(who: Obj): void;
  /** Their address changed, by ChangeCharacterAddressGroup. */
  moved(who: Obj): void;
  /** LAi_Fade: to black and back, while its two quests run. */
  fade(): void;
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
  /** StartVideo: a movie, and ievntEndVideo once it is over. */
  video(name: string): void;
  /** Sea_MapLoad: to the world map, from these sea coordinates if given. */
  toMap(at: { x: number; z: number; yaw: number } | null): void;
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

export function installActors(vm: Vm, stage: () => Stage | null): void {
  const give = (who: unknown, order: Order | null) => {
    if (who instanceof Obj) stage()?.order(who, order);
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

  vm.native("LAi_ActorDialog", (_, [who, to, quest, timeout]) => give(who, { kind: "dialog", to: obj(to), quest: toText(quest), left: seconds(timeout) }));
  vm.native("LAi_ActorDialogNow", (_, [who, to, quest]) => give(who, { kind: "dialog", to: obj(to), quest: toText(quest), left: 0 }));
  vm.native("LAi_ActorSelfDialog", (_, [who, quest]) => give(who, { kind: "dialog", to: obj(who), quest: toText(quest), left: 0 }));
  vm.native("LAi_ActorGoToLocator", walking(false));
  vm.native("LAi_ActorRunToLocator", walking(true));
  vm.native("LAi_ActorGoToLocation", leaving(false));
  vm.native("LAi_ActorRunToLocation", leaving(true));
  vm.native("LAi_ActorFollow", (_, [who, to, quest, timeout]) => give(who, { kind: "follow", to: obj(to), quest: toText(quest), left: seconds(timeout) }));
  vm.native("LAi_ActorFollowEverywhere", (_, [who, quest]) => give(who, { kind: "follow", to: null, quest: toText(quest), left: Infinity }));
  vm.native("LAi_ActorAnimation", (_, [who, clip, quest, timeout]) => give(who, { kind: "animation", clip: toText(clip), quest: toText(quest), left: seconds(timeout) }));
  vm.native("LAi_ActorAttack", (_, [who, to, quest]) => give(who, { kind: "attack", quest: toText(quest), to: obj(to) }));
  vm.native("LAi_ActorAfraid", (_, [who, of, quest]) => give(who, { kind: "afraid", of: obj(of), quest: toText(quest), left: NO_TIMEOUT }));
  vm.native("LAi_ActorWaitDialog", (_, [who]) => give(who, { kind: "stand" }));
  vm.native("LAi_ActorStay", (_, [who]) => give(who, { kind: "stand" }));
  vm.native("LAi_ActorSetStayMode", (_, [who]) => give(who, { kind: "stand" }));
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
  also(vm, "LAi_group_MoveCharacter", () => stage()?.groupsChanged());
  vm.native("LAi_SetFightMode", (_, [, on]) => stage()?.fightMode(toNumber(on) !== 0));
  vm.native("LAi_LockFightMode", (_, [, locked]) => stage()?.lockFight(toNumber(locked) !== 0));
  also(vm, "LAi_Fade", () => stage()?.fade());
  // A fantom's body is the game's to make, once the scripts have finished with it.
  vm.native("CreateCharacter", () => 1);
  vm.native("CheckLocationPosition", () => 1);
  vm.native("StartVideo", (_, [name]) => stage()?.video(toText(name)));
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
  vm.native("IsEntity", (_, [o]) => {
    if (!(o instanceof Obj)) return 0;
    return o === vm.globals.get("worldmap") ? (stage()?.onMap() ? 1 : 0) : 1;
  });
  also(vm, "ChangeCharacterAddressGroup", (_, [who]) => {
    if (who instanceof Obj) stage()?.moved(who);
  });
  for (const free of ["LAi_SetPlayerType", "LAi_SetWarriorTypeNoGroup", "LAi_SetWarriorType", "LAi_SetCitizenType", "LAi_SetCitizenTypeNoGroup"]) {
    also(vm, free, (_, [who]) => give(who, null));
  }
  for (const held of ["LAi_SetActorType", "LAi_SetActorTypeNoGroup", "LAi_type_actor_Reset"]) {
    also(vm, held, (_, [who]) => {
      if (who instanceof Obj) stage()?.hold(who);
    });
  }
  for (const seated of ["LAi_SetSitType", "LAi_SetSitTypeNoGroup"]) also(vm, seated, (_, [who]) => give(who, { kind: "stand", sit: true }));
  for (const stood of ["LAi_SetStayType", "LAi_SetStayTypeNoGroup"]) also(vm, stood, (_, [who]) => give(who, { kind: "stand" }));
}

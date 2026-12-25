import { parseScript } from "../script/parser";
import { Obj, toNumber, toText, type Value, type Vm } from "../script/vm";
import { installActors } from "./actors";
import type { DialogSession } from "./dialog";
import { WorldEvents, type ScreenEvents } from "./events";

/**
 * The game as seadogs.c boots it, in the order Main and InitGame do. Everything the scripts include is loaded, which
 * gives Locations[], the 1000 entries of Characters[] and the quests. The scripts then own the game's state, and the
 * main character becomes their Blaze. See tools/audit-boot.ts for how far this goes.
 */

/** Main, then InitGame. */
const STAGES = [
  "NationsInit", "EncountersInit", "CannonsInit", "ShipsInit", "IslandsInit", "WeatherInit", "InitPerks", "InitGoods", "InitBaseInterfaces_main", "InitBaseInterfaces", "InitCharactersNames",
  "InitStores", "wdmInitWorldMap", "LocationInit", "DialogsInit", "InitParticles", "InitItems", "CharactersInit", "QuestsInit", "SeaAIGroupsInit", "InitQuestMapEncounters", "InitLandRandomEncounters",
];

/**
 * The port's stand-ins for game state, written for when these scripts were not loaded. Left in, they would hide the
 * real functions, such as a FindLocation that only knows the location the player is in.
 */
const STAND_INS = [
  "FindLocation", "GetCharacter", "GetCharacterIndex", "characterFromID", "LAi_IsDead", "IsCharacterPerkOn", "GetCharacterSkill", "GetSummonSkillFromName",
  "LAi_GetCharacterHP", "LAi_GetCharacterMaxHP", "LAi_SetHP", "LAi_SetCurHP", "Tonnes2CWT", "FindLoadedLocation",
];

/** An index by id in one of the scripts' tables, as NativeFindLocation and NativeFindCharacter search them. */
function findById(table: Value, id: string): number {
  if (!Array.isArray(table)) return -1;
  const wanted = id.toLowerCase();
  return (table as Value[]).findIndex((entry) => (entry as Obj)?.get?.("id")?.toLowerCase() === wanted);
}

/**
 * Two small joins between the game and functions it can't call as they stand. One takes references, which only script
 * can pass. The other is SeaLogin's loop over a map encounter, without the parts that need a sea to exist.
 */
const JOINS = `
void PortLoginFantoms(ref location)
{
	if (!LAi_CreateEncounters(location)) { LAi_CreateMonsters(location); }
}

int iPortEncounter2 = -1;

int PortMapEncounter(int iType, string sIsland)
{
	int i1 = -1;
	int i2 = -1;
	iPortEncounter2 = -1;
	if (!GenerateMapEncounter(iType, sIsland, &i1, &i2)) { return -1; }
	iPortEncounter2 = i2;
	return i1;
}

int PortLoginEncounter(int iSlot, int bFirst)
{
	object oResult;
	ref rEncounter = GetMapEncounterRef(iSlot);
	ref rPlayer = GetMainCharacter();
	string sGName = rEncounter.GroupName;
	if (bFirst) { iNumFantoms = 0; }
	ref rGroup = Group_GetGroupByIndex(Group_CreateGroup(sGName));
	Group_SetType(sGName, rEncounter.Type);
	Group_DeleteAtEnd(sGName);
	if (CheckAttribute(rEncounter, "Task")) { rGroup.Task = rEncounter.Task; }
	if (CheckAttribute(rEncounter, "Task.Target")) { rGroup.Task.Target = rEncounter.Task.Target; }
	if (CheckAttribute(rEncounter, "Task.Pos"))
	{
		rGroup.Task.Target.Pos.x = rEncounter.Task.Pos.x;
		rGroup.Task.Target.Pos.z = rEncounter.Task.Pos.z;
	}
	if (CheckAttribute(rEncounter, "Lock") && sti(rEncounter.Lock)) { Group_LockTask(sGName); }
	int iNumShips = Fantom_GenerateEncounter(sGName, &oResult, sti(rEncounter.RealEncounterType));
	for (int j=0; j<iNumShips; j++)
	{
		int iFantomIndex = FANTOM_CHARACTERS + iNumFantoms - iNumShips + j;
		ref rFantom = &Characters[iFantomIndex];
		rFantom.index = iFantomIndex;
		rFantom.id = "fenc_" + iFantomIndex;
		if (j == 0) { Group_SetGroupCommander(sGName, rFantom.id); }
		rFantom.sex = "man";
		rFantom.Nation = rEncounter.Nation;
		SetRandomNameToCharacter(rFantom);
		SetRandomNameToShip(rFantom);
		SetRandomFaceToCharacter(rFantom);
		Fantom_SetRandomSkills(rFantom, rEncounter.Type);
		Fantom_SetRandomMoney(rFantom, rEncounter.Type);
		Fantom_SetCannons(rFantom, rEncounter.Type);
		Fantom_SetSails(rFantom, rEncounter.Type);
		rFantom.SeaAI.Group.Name = sGName;
		rFantom.Experience = 0;
		rFantom.Skill.FreeSkill = 0;
		rFantom.Features.GeraldSails = false;
		if (CheckAttribute(rEncounter, "GeraldSails")) { rFantom.Features.GeraldSails = sti(rEncounter.GeraldSails); }
		int iSClass = GetCharacterShipClass(rFantom);
		rFantom.Rank = MakeInt(sti(rPlayer.rank) + rand(4) - 2 + (7 - iSClass) / 2);
		if (sti(rFantom.Rank) < 1) { rFantom.Rank = 1; }
		LAi_SetHP(rFantom, LAI_DEFAULT_HP_MAX, 50.0 + stf(rFantom.rank) * 3.0);
		LAi_SetCurHPMax(rFantom);
		Group_AddCharacter(sGName, rFantom.id);
		SetBaseShipData(rFantom);
		Ship_SetFantomData(rFantom);
		Fantom_SetBalls(rFantom, rEncounter.Type);
		Fantom_SetGoods(rFantom, rEncounter.Type);
		CharacterUpdateShipFromBaseShip(iFantomIndex);
	}
	return iNumShips;
}
`;

export const LOCATION_LOAD = "EventLoadLocation";
export const LOCATION_UNLOAD = "EventUnloadLocation";

export async function bootStory(session: DialogSession, screen: ScreenEvents | null = null, install?: (vm: Vm) => void): Promise<void> {
  const { vm } = session;
  // Their "object Dialog" and the like would replace the objects the port's dialogs and screens already hold.
  const held = [...vm.globals].filter(([, value]) => value instanceof Obj);
  await session.loadAll("seadogs.c");
  for (const [name, value] of held) vm.globals.set(name, value);
  vm.add(parseScript(JOINS, "joins.c"));
  vm.native("TestRef", (_, [ref]) => (ref instanceof Obj ? 1 : 0));
  vm.native("LoadSegment", () => 1);
  vm.native("UnloadSegment", () => 1);
  vm.native("NativeFindLocation", (_, [table, id]) => findById(table, toText(id)));
  vm.native("NativeFindCharacter", (_, [table, id]) => findById(table, toText(id)));
  // With no arguments, as FindLoadedLocation calls it, the engine answers with the location that is loaded.
  vm.native("NativeFindLoadCharacter", (_, args) =>
    args.length ? findById(args[0], toText(args[1])) : findById(vm.globals.get("locations") as Value, session.player.get("location")),
  );
  for (const quiet of ["ReloadProgressUpdate", "ReloadProgressStart", "ReloadProgressEnd", "LayerAddObject", "LayerCreate", "CreateEntity", "DeleteClass"]) {
    if (!vm.natives.has(quiet.toLowerCase())) vm.native(quiet, () => 1);
  }
  for (const name of STAND_INS) vm.natives.delete(name.toLowerCase());
  const events = session.events ?? new WorldEvents(vm);
  if (!session.events) {
    events.install(screen);
    session.events = events;
    installActors(vm, () => session.stage);
    install?.(vm);
    // Quests leave for wherever they say from wherever the player is, so these all come to one thing here.
    for (const reload of ["DoReloadCharacterToLocation", "DoReloadFromWorldMapToLocation", "DoReloadFromSeaToLocation"]) {
      vm.native(reload, (_, [where, group, locator]) => {
        // DoReloadCharacterToLocation goes through Reload like any door, and a door may lead to an island's sea.
        const toSea = reload === "DoReloadCharacterToLocation" && toNumber(vm.call("FindIsland", [where])) >= 0;
        if (!toSea && toNumber(vm.call("FindLocation", [where])) < 0) return 0;
        vm.globals.set("idxoldlocation", -1); // there is no fake location to clear up
        events.on(LOCATION_LOAD, "DoDeleteFakeLocation");
        session.onReload(toText(where), toText(group), toText(locator));
        return 1;
      });
    }
  }
  events.clear();
  (vm.globals.get("lai_questdelays") as Obj | undefined)?.children.clear();
  events.inside(() => {
    for (const stage of STAGES) {
      vm.entry(stage);
      if (stage === "CharactersInit") session.adoptScriptCharacters();
    }
  });
}

/** CompleteQuestName: a quest's reaction, in both the files that hold them. */
export function completeQuest(session: DialogSession, quest: string): void {
  session.vm.entry("CompleteQuestName", [quest]);
}

/** The script's main character holds every quest condition. */
export function questNames(session: DialogSession): string[] {
  return [...(session.player.path("quest", false)?.children.keys() ?? [])];
}

/** chrCheckReload: quests shut doors, and some close for the night. A door the scripts don't know stays open. */
export function doorOpen(session: DialogSession, locationId: string, door: string): boolean {
  const loc = location(session, locationId);
  if (!loc || ![...(loc.path("reload", false)?.children.values() ?? [])].some((r) => r.get("name") === door)) return true;
  return toNumber(session.vm.entry("chrCheckReload", [loc, door])) !== 0;
}

export function location(session: DialogSession, id: string): Obj | null {
  const { vm } = session;
  const index = toNumber(vm.call("FindLocation", [id]));
  return index >= 0 ? ((vm.globals.get("locations") as Obj[])[index] ?? null) : null;
}

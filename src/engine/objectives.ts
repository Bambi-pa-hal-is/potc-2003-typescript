import type { Obj } from "../script/vm";

/**
 * The next step of the main story in one short line, for the map on M. The scripts keep no such thing: where the story
 * is shows in quest.main_line, in the quest book's newest records, and in what the quests are waiting for. The steps
 * stand in the order of the story, and the last one whose signs are there is the current one. Checked against
 * quests_reaction.c, the dialogs, and the states the side-by-side run went through (tests/objectives.test.ts).
 */

/** Signs of one moment of the story: every field given must hold. */
interface Sign {
  /** Quest book, `Quest:record`: the newest record of that quest this table knows. */
  book?: string;
  /** This quest is closed in the quest book. */
  closed?: string;
  /** quest.main_line. */
  main?: string;
  /** A quest that is waiting for its condition. */
  waits?: string;
  /** Someone's location, `person@location`. */
  person?: string;
  dead?: string;
  /** A way that is open, `location>location`. */
  door?: string;
  here?: string;
}

export interface Objective {
  text: string;
  /** Where to go: a location's id, or `sea|Island`. */
  to: string;
  /** Who to see there, by id in Characters[]. */
  who?: string;
}

export interface StoryState {
  player: Obj;
  here: string;
  locationOf(person: string): string;
  dead(person: string): boolean;
  door(from: string, to: string): boolean;
}

const book = (...records: string[]): Sign[] => records.map((r) => ({ book: r }));
const main = (...lines: string[]): Sign[] => lines.map((m) => ({ main: m }));

const SILEHARD = "Robert Christopher Silehard";
const RESIDENCE = "Redmond_Residence";
const COMMANDER = "Greenford Prison Commendant";

/** [signs, text, to, who] */
const STEPS: [Sign[], string, string, string?][] = [
  [[{}], "Finish your errands in Oxbay, then set sail from the port", "sea|Oxbay"],
  [[{ here: "Tutorial_Deck" }], "Speak with Malcolm Hatcher on your ship to learn the ropes", "Tutorial_Deck", "Malcolm Hatcher"],

  // The French in Oxbay
  [book("Story_OxbayCaptured:1"), "Speak with Governor Silehard in the Redmond residence to report the French attack", RESIDENCE, SILEHARD],
  [book("Story_1stTaskReceived:1"), "Speak with the keeper, Everard Gordon, in the Oxbay tavern to learn about the French", "Oxbay_Tavern", "Everard Gordon"],
  [book("Story_1stTaskReceived:2", "Story_1stTaskReceived:3"), "Drink with the French officer Massoni in the Oxbay tavern to loosen his tongue", "Oxbay_Tavern", "Valentin Massoni"],
  [[{ waits: "Story_Walk_Away_with_Massoni" }, { book: "Story_1stTaskReceived:2", person: "Valentin Massoni@Oxbay_town_exit" }], "Follow Massoni out of the Oxbay town gate to question him", "Oxbay_town_exit", "Valentin Massoni"],
  [book("Story_1stTaskReceived:4", "Story_1stTaskReceived:13"), "Speak with Governor Silehard in the Redmond residence to report what Massoni said", RESIDENCE, SILEHARD],
  [[...book("Story_1stTaskReceived:5"), ...main("GetAGramotaFromBerangere")], "Speak with the keeper, Antoine Lebretton, in the Falaise de Fleur tavern to rent a room", "Falaise_de_fleur_tavern", "Antoine Lebretton"],
  [[{ main: "GetAGramotaFromBerangere", door: "Falaise_de_fleur_tavern>Falaise_de_fleur_tavern_upstairs" }], "Speak with Captain Berangere upstairs in the Falaise de Fleur tavern to get his letter", "Falaise_de_fleur_tavern_upstairs", "Amiel Berangere"],
  [book("Story_1stTaskReceived:8", "Story_1stTaskReceived:9", "Story_1stTaskReceived:10", "Story_1stTaskReceived:11"), "Sink the barque Oiseau off Falaise de Fleur to keep her powder from the French", "sea|FalaiseDeFleur"],
  [book("Story_1stTaskReceived:12"), "Speak with Governor Silehard in the Redmond residence to report the Oiseau sunk", RESIDENCE, SILEHARD],

  // The agent and the chest
  [book("Story_2ndTask:1"), "Speak with Captain Ewan Glover in the Redmond port to escort his troops", "REDMOND_PORT", "Ewan Glover"],
  [book("Story_2ndTask:2"), "Escort Glover's sloop to Greenford on Oxbay to meet the guide Wilfred", "Greenford_port", "Wilfred"],
  [book("Story_2ndTask:5"), "Speak with Wilfred in the Greenford port to find the landing place", "Greenford_port", "Wilfred"],
  [book("Story_2ndTask:6"), "Sail to Gray Rock Bay on Oxbay at night to land the troops", "sea|Oxbay"],
  [book("Story_2ndTask:4", "Story_2ndTask:7", "Story_2ndTask:8"), "Speak with the agent Tobias in the Oxbay tavern to hear his plan", "Oxbay_Tavern", "Counterspy"],
  [book("Story_2ndTask:9"), "Go to the Oxbay shipyard to hide from the French", "Oxbay_shipyard", "Oweyn MCDorey"],
  [book("Story_2ndTask:10"), "Speak with Captain Rabel in the Oxbay tavern to arrange the escape", "Oxbay_Tavern", "Rabel Iverneau"],
  [[{ book: "Story_2ndTask:10", person: "Counterspy@Oxbay_town" }], "Speak with the agent Tobias in Oxbay town to get away", "Oxbay_town", "Counterspy"],
  [book("Story_2ndTask:11"), "Go to the Oxbay port to escape with Rabel and Tobias", "Oxbay_port"],
  [[{ waits: "Story_BlazeEscapedFromOxbay" }], "Sail to Redmond to report to Governor Silehard", "sea|Redmond"],
  [[...book("Story_2ndTask:12", "Blaze_out_from_silehard:1"), ...main("talk_in_tavern_begin")], "Go to the Redmond tavern to wait for orders", "Quest_redmond_tavern", "Danielle"],
  [[...book("Blaze_out_from_silehard:2"), ...main("after_soldier_kick", "fawn_death")], "Stay in the Redmond tavern and deal with the soldiers", "Quest_redmond_tavern"],
  [[...book("Blaze_in_prison:1", "Blaze_in_prison:3"), ...main("prison", "inside_redmond_prison")], "Speak with the jailer Edgar Attwood in the Redmond prison to get out", "Redmond_prison", "Edgar Attwood"],
  [[...book("Blaze_in_prison:2", "Blaze_in_prison:4", "Blaze_in_prison:5"), ...main("escape_from_redmond_prison")], "Beat the guards in the Redmond prison to get out", "Redmond_prison"],
  [[...book("Blaze_in_prison:6"), ...main("blaze_talk_with_silehard")], "Speak with Governor Silehard in the Redmond residence to get a new task", RESIDENCE, SILEHARD],

  // Raoul Rheims
  [[...book("Blaze_search_Rheims:1", "Blaze_search_Rheims:12"), ...main("blaze_talk_with_silehard_complete")], "Speak with the keeper, Ines Diaz, in the Quebradas Costillas tavern to find Rheims", "QC_Tavern", "Ines Diaz"],
  [[...book("Blaze_search_Rheims:3", "Blaze_search_Rheims:5"), ...main("ines_info_denied")], "Speak with the pirate in Quebradas Costillas town to buy news of Rheims", "QC_town", "quest_pirate_01"],
  [[...book("Blaze_search_Rheims:2", "Blaze_search_Rheims:4", "Blaze_search_Rheims:13"), ...main("blaze_talk_with_innes_diaz_complete", "blaze_talk_with_innes_diaz_complete_21")], "Speak with the keeper, Duarte Correja, in the Conceicao tavern to find Rheims", "Conceicao_Tavern", "Duarte Correja"],
  [[...book("Blaze_search_Rheims:6"), ...main("blaze_talk_with_duarte")], "Leave the Conceicao tavern to meet the smugglers' messenger", "Conceicao_town", "quest_smuggler_01"],
  [main("blaze_talk_with_machado"), "Speak with Camilo Machado in his house in Smugglers Lair on Conceicao to ask about Rheims", "Smugglers_residence", "Camilo Machado"],
  [[...book("Blaze_search_Rheims:7", "Blaze_search_Rheims:8"), ...main("blaze_talk_with_machado_complete", "night_for_rheims_house", "night_for_rheims_house_complete")], "Climb into Rheims's house in Smugglers Lair on Conceicao at night to find his journal", "Rheims_house_in_smugglers"],
  [[...book("Blaze_search_Rheims:10"), ...main("blaze_found_book_in_rheims_house")], "Beat the guards in Rheims's house in Smugglers Lair on Conceicao", "Rheims_house_in_smugglers"],
  [[...book("Blaze_search_Rheims:9"), ...main("blaze_return_to_silehard")], "Speak with Governor Silehard in the Redmond residence to report on Rheims", RESIDENCE, SILEHARD],
  [[...book("Blaze_search_Rheims:11", "blaze_to_Isenbrandt:1"), ...main("letter_to_Isenbrandt")], "Speak with Isenbrandt Jurcksen in his house on Quebradas Costillas to deliver the letter", "QC_residence", "Isenbrandt Jurcksen"],
  [[...book("blaze_to_Isenbrandt:2"), ...main("letter_to_Isenbrandt_complete")], "Speak with Governor Silehard in the Redmond residence to report the letter delivered", RESIDENCE, SILEHARD],

  // The Inca collection
  [[...book("blaze_to_incas_collection:1"), ...main("blaze_to_incas_collection_begin")], "Speak with the keeper, Friedrich Corleis, in the Douwesen tavern to find the pirates' den", "Douwesen_Tavern", "Friedrich Corleis"],
  [main("to_douwesen_pirates", "blaze_to_incas_collection_begin_1"), "Speak with the guide in the Douwesen tavern to find the pirates' den", "Douwesen_Tavern", "quest_pirate_01"],
  [[...book("blaze_to_incas_collection:2", "blaze_to_incas_collection:3"), ...main("blaze_to_incas_collection_begin_2", "blaze_to_incas_collection_begin_3")], "Go through the jungle to Pirate Fort on Douwesen to find the pirates' chief", "Pirate_Fort"],
  [[...book("blaze_to_incas_collection:4", "blaze_to_incas_collection:5", "blaze_to_incas_collection:6"), ...main("blaze_to_incas_collection_begin_4", "blaze_to_incas_collection_begin_5")], "Speak with Alistair Garcilaso in his house in Pirate Fort on Douwesen to retrieve the Inca collection", "Douwesen_Pirate_Residence", "Alistair Garcilaso"],
  [[...book("blaze_to_incas_collection:7", "blaze_to_incas_collection:10", "blaze_to_incas_collection:15", "blaze_to_incas_collection:16"), ...main("kill_pirate_06")], "Go to the pirates' ship at Palm Beach on Douwesen to retrieve the Inca collection", "Douwesen_shore_01"],
  [
    [...book("blaze_to_incas_collection:8", "blaze_to_incas_collection:9", "blaze_to_incas_collection:11", "blaze_to_incas_collection:13", "blaze_to_incas_collection:14"), ...main("blaze_to_incas_collection_begin_7", "blaze_to_incas_collection_begin_8")],
    "Speak with Governor Silehard in the Redmond residence to hand over the Inca collection", RESIDENCE, SILEHARD,
  ],
  [[...book("blaze_to_incas_collection:12", "move_prisoner_from_greenford:1"), ...main("to_oxbay_by_prisoner")], "Speak with the commander in the Greenford prison on Oxbay to fetch the prisoner", "Greenford_prison", COMMANDER],
  [[...book("move_prisoner_from_greenford:2"), ...main("to_oxbay_by_prisoner_escape")], "Speak with the woman outside the Greenford prison on Oxbay to hear her plea", "Greenford_town", "greenford_citizen_01"],
  [[...book("resque_researcher:1", "resque_researcher:2", "resque_researcher:3"), ...main("resque_researcher_good", "resque_researcher_bad", "resque_researcher_bad_kick")], "Stop the mob in Greenford on Oxbay to save the old man", "Greenford_town", "murderer_in_greenford_04"],
  [[...book("resque_researcher:4", "resque_researcher:5", "resque_researcher:6", "resque_researcher:7"), ...main("resque_researcher_complete")], "Speak with the old man in Greenford on Oxbay to see him home", "Greenford_town", "researcher"],

  // Rheims again, with Danielle
  [[...book("resque_researcher:8"), ...main("meet_in_lighthouse", "meet_danielle_in_lighthouse", "speak_danielle_in_lighthouse_prepare_to_search_rheims")], "Speak with Danielle at the Oxbay lighthouse to find Rheims", "Oxbay_Lighthouse", "Danielle"],
  [main("meet_Vincent_in_lighthouse"), "Speak with Vincent at the Oxbay lighthouse to find Rheims", "Oxbay_Lighthouse", "Vincent Bethune"],
  [[...book("again_find_rheims:1"), ...main("blaze_again_find_rheims")], "Speak with Governor Silehard in the Redmond residence to report on Rheims", RESIDENCE, SILEHARD],
  [[...book("again_find_rheims:2"), ...main("blaze_search_rheims_with_danielle", "danielle_wait_for_remove_companion")], "Speak with Danielle at the Oxbay lighthouse to sail together", "Oxbay_Lighthouse", "Danielle"],
  [[...book("again_find_rheims:3"), ...main("blaze_goto_douwesen_with_danielle")], "Sail with Danielle to the Douwesen port to look for Rheims", "Douwesen_port", "Danielle"],
  [main("blaze_goto_douwesen_with_danielle_2", "blaze_goto_douwesen_with_danielle_3", "talk_with_rheims_in_douwesen_tavern", "vincent_away_from_douwesen_tavern"), "Speak with Raoul Rheims in the Douwesen tavern to hear his story", "Douwesen_Tavern", "Raoul Rheims"],
  [[...book("again_find_rheims:4", "again_find_rheims:5", "again_find_rheims:6"), ...main("from_tavern_to_rheims_house", "to_rheims_house", "danielle_speak_with_almost_dead_rheims")], "Follow Danielle to Rheims's house in the jungle of Douwesen", "Rheims_house_inside", "Danielle"],

  // Looking for Danielle
  [[...book("again_find_rheims:7", "search_danielle:1"), ...main("danielle_speak_with_almost_dead_rheims_complete")], "Speak with Padre Domingues in the Isla Muelle church to get into the library", "Muelle_church", "Padre Domingues"],
  [[...book("search_danielle:2", "search_danielle:3"), ...main("search_for_Ferro_Cerezo", "search_for_Ferro_Cerezo_find")], "Speak with Ferro Cerezo in the Isla Muelle tavern to retrieve the priest's papers", "Muelle_Tavern", "Ferro Cerezo"],
  [[{ book: "search_danielle:2", person: "Ferro Cerezo@Conceicao_Tavern" }, { book: "search_danielle:3", person: "Ferro Cerezo@Conceicao_Tavern" }], "Speak with Ferro Cerezo in the Conceicao tavern to retrieve the priest's papers", "Conceicao_Tavern", "Ferro Cerezo"],
  [[...book("search_danielle:6"), ...main("killing_ferro_cerezo")], "Put to sea and take Ferro Cerezo's ship to retrieve the priest's papers", "sea|"],
  [[...book("search_danielle:4", "search_danielle:5", "search_danielle:7", "search_danielle:8"), ...main("compramat_done", "compramat_bul_bul")], "Speak with Padre Domingues in the Isla Muelle church to read in the library", "Muelle_church", "Padre Domingues"],
  [[...book("search_danielle:9"), ...main("after_library")], "Go to the mine beyond Greenford on Oxbay to find the clay tablets", "Oxbay_mine"],
  [[...book("search_danielle:10", "search_danielle:11", "search_danielle:12", "search_danielle:13", "search_danielle:14"), ...main("slave_in_oxbay_mine_begin", "slave_in_oxbay_mine_begin_1", "blaze_in_mine", "talk_with_Liborio", "talk_with_Liborio_2", "kick_on_mine_not_exist")], "Speak with Leborio Drago in the mine on Oxbay to learn about the tablets", "Oxbay_mine", "Leborio Drago"],
  [[...book("search_danielle:15"), ...main("lets_go_mines", "lets_go")], "Break out of the mine to the Oxbay lighthouse to reach your ship", "Oxbay_Lighthouse", "Leborio Drago"],
  [[...book("search_danielle:16", "search_danielle:17", "search_danielle:18", "search_danielle:19", "search_danielle:20"), ...main("after_speak_with_leborio", "to_isla_muelle")], "Speak with the keeper, Claudio Burrieza, in the Isla Muelle tavern to find Danielle", "Muelle_Tavern", "Claudio Burrieza"],
  [[...book("search_danielle:21", "search_danielle:22"), ...main("resque_danielle")], "Leave the Isla Muelle tavern to follow Danielle", "Muelle_town_01", "Danielle"],

  // Silehard and the idol
  [[...book("search_danielle:23", "Revenge_for_Silehard:1"), ...main("to_secret_redmond_shore")], "Sail with Danielle to Redmond to confront Silehard", "sea|Redmond"],
  [[...book("Revenge_for_Silehard:2"), ...main("after_wait_for_night_in_shore", "both_to_redmond_residence")], "Go with Danielle to the Redmond residence to confront Silehard", RESIDENCE, "Danielle"],
  [[...book("Revenge_for_Silehard:3"), ...main("both_talk_with_Silehard")], "Escape from the residence to the shore of Redmond", "Redmond_shore_01", "Danielle"],
  [[...book("Revenge_for_Silehard:4"), ...main("both_escape_from_redmond", "return_idol_from_greenford_soldier")], "Speak with the guards in the Greenford prison on Oxbay to find the Inca idol", "Greenford_prison", "Eng_soldier_38"],
  [[...book("Revenge_for_Silehard:5", "Revenge_for_Silehard:6"), ...main("return_idol_from_greenford")], "Speak with the commander in the Greenford prison on Oxbay to retrieve the idol", "Greenford_prison", COMMANDER],
  [[...book("Revenge_for_Silehard:7"), ...main("return_idol_from_greenford_1")], "Take the English frigate off Oxbay to retrieve the idol", "sea|Oxbay"],
  [[...book("Revenge_for_Silehard:8"), ...main("blaze_search_danielle_again")], "Ask the old man at the Oxbay lighthouse about Danielle, then put to sea", "Oxbay_Lighthouse", "researcher"],
  // the old man's answer, before the storm; the quest is closed when it breaks
  [book("Where_are_i:11", "Where_are_i:12"), "Put to sea to look for Danielle", "sea|"],

  // A new ship
  [[...book("Where_are_i:1"), ...main("speak_with_peasant")], "Speak with the peasant on the shore of Douwesen to find out where you are", "Douwesen_shore_01", "peasant"],
  [[...book("Where_are_i:2", "Where_are_i:3", "Where_are_i:4"), ...main("after_speak_with_peasant", "after_talk_with_douwesen_pirate")], "Speak with Anacleto Rui Sa Pinto in the tavern in Pirate Fort on Douwesen to win a ship", "Pirate_Tavern", "Anacleto Rui Sa Pinto"],
  [[...book("Where_are_i:5"), ...main("after_defeat_Serrao", "defeat_serrao")], "Fight Anacleto Rui Sa Pinto in the tavern in Pirate Fort on Douwesen to take his ship", "Pirate_Tavern", "Anacleto Rui Sa Pinto"],
  [
    [...book("Where_are_i:6", "Where_are_i:7", "Where_are_i:8", "Where_are_i:9", "Where_are_i:10", "Kill_Ogario:1", "Meet_Danielle_on_Muelle:1", "Meet_Danielle_on_Muelle:2"), ...main("blaze_search_danielle_again_10"), { main: "defeat_serrao", dead: "Anacleto Rui Sa Pinto" }],
    "Sail to the Isla Muelle port to find your crew and Danielle", "Muelle_port",
  ],
  [book("Meet_Danielle_on_Muelle:3"), "Speak with Danielle in the Isla Muelle tavern to hear about the tablets", "Muelle_Tavern", "Danielle"],
  [book("Meet_Danielle_on_Muelle:4"), "Go into the Oxbay lighthouse to have the tablets translated", "Lighthouse_Inside"],
  [book("Meet_Danielle_on_Muelle:5"), "Speak with Danielle outside the Oxbay lighthouse to plan the attack", "Oxbay_Lighthouse", "Danielle"],

  // Greenford
  [book("Capture_greenford:1", "Capture_greenford:2"), "Silence the Greenford fort on Oxbay from the sea, then land in the port", "sea|Oxbay"],
  [[{ waits: "Story_FightingInGreenfordTown" }, { here: "Fake_Greenford_port" }, { here: "Fake_Greenford_town" }], "Fight your way from the port into Greenford on Oxbay", "Fake_Greenford_town", "Danielle"],
  [[{ waits: "Story_AppearedInGreenfordPrison" }, { here: "Fake_Greenford_prison" }], "Free the old man from the Greenford prison on Oxbay", "Fake_Greenford_prison", "researcher"],
  [book("Repel_English_Attack:1"), "Sink the English squadron off Greenford on Oxbay", "sea|Oxbay"],

  // Khael Roa
  [[{ closed: "Repel_English_Attack" }, ...book("Sail_to_KhaelRoa:1")], "Sail to Khael Roa and sink Silehard and the pirates", "sea|KhaelRoa"],
  [book("Into_the_temple:1", "Into_the_temple:2"), "Go into the Inca temple on Khael Roa to find the treasure", "Labirint_1"],
  [[{ waits: "Story_DanielleAndResearcherAppear" }], "Place the idol on the button in the maze on Khael Roa to open the stone door", "Labirint_3"],
  [[{ waits: "first_portal" }], "Climb to the statue in the treasure alcove on Khael Roa", "Treasure_Alcove"],
];

/** Everyone the story has something with now, by id: a step of theirs is the newest of a quest still open. */
export function peopleAwaited(story: StoryState): Set<string> {
  const out = new Set<string>();
  const next = currentObjective(story).who;
  if (next) out.add(next.toLowerCase());
  const known = new Set(STEPS.flatMap(([signs]) => signs.map((s) => (s.book ?? "").toLowerCase())));
  const newest = new Set<string>();
  for (const [name, quest] of story.player.path("QuestInfo", false)?.children ?? []) {
    if (quest.get("Complete") === "1") continue;
    const record = (quest.get("Text") ?? "").split(",").map((r) => `${name.toLowerCase()}:${r.trim()}`).find((r) => known.has(r));
    if (record) newest.add(record);
  }
  const line = (story.player.get("quest.main_line") ?? "").toLowerCase();
  for (const [signs, , , who] of STEPS) if (who && signs.some((s) => (s.book && newest.has(s.book.toLowerCase())) || (s.main && s.main.toLowerCase() === line))) out.add(who.toLowerCase());
  return out;
}

export function currentObjective(story: StoryState): Objective {
  const lower = (s: string) => s.toLowerCase();
  const quests = story.player.path("quest", false);
  const mainLine = lower(quests?.path("main_line", false)?.value ?? "");
  // The newest record of each quest that says something about the way on. Records are listed newest first.
  const known = new Set(STEPS.flatMap(([signs]) => signs.map((s) => lower(s.book ?? ""))));
  const newest = new Set<string>();
  const closed = new Set<string>();
  for (const [name, quest] of story.player.path("QuestInfo", false)?.children ?? []) {
    const records = (quest.get("Text") ?? "").split(",").map((r) => `${lower(name)}:${r.trim()}`);
    const record = records.find((r) => known.has(r));
    if (record) newest.add(record);
    if (quest.get("Complete") === "1") closed.add(lower(name));
  }
  const holds = (s: Sign): boolean => {
    if (s.book && !newest.has(lower(s.book))) return false;
    if (s.closed && !closed.has(lower(s.closed))) return false;
    if (s.main && lower(s.main) !== mainLine) return false;
    if (s.waits && !quests?.path(`${s.waits}.win_condition`, false)) return false;
    if (s.person) {
      const [who, where] = s.person.split("@");
      if (lower(story.locationOf(who)) !== lower(where)) return false;
    }
    if (s.dead && !story.dead(s.dead)) return false;
    if (s.door) {
      const [from, to] = s.door.split(">");
      if (!story.door(from, to)) return false;
    }
    return !s.here || lower(s.here) === lower(story.here);
  };
  for (let i = STEPS.length - 1; i > 0; i--) {
    const [signs, text, to, who] = STEPS[i];
    if (signs.some(holds)) return { text, to, who };
  }
  const [, text, to] = STEPS[0];
  return { text, to };
}

/** For the tests: every place and person the steps name. */
export const OBJECTIVE_TARGETS = STEPS.map(([, text, to, who]) => ({ text, to, who }));

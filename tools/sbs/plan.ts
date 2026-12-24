import { WALK_STOPS } from "../../src/dev/walkthrough-data";

/** One thing both games are asked to do, in order, to play the main quest through. */
export interface Step {
  id: string;
  title: string;
  /** What a person would do here (shown on the panel). */
  say: string;
  /** Where the step happens: the games walk there through the doors. */
  location: string;
  /** Who to talk to there, by id in Characters[]. */
  npc?: string;
  /** Answers to prefer, in order: the first pattern that matches one of the offered answers wins. */
  picks?: RegExp[];
  /**
   * After the talk the person walks off and the scene goes on (more talks on the way) while it keeps the place's doors
   * shut: stay by them, as a player walking after them would, until the scene lets the player go.
   */
  follow?: boolean;
  /** A sea battle here: the captain whose death ends it, or several of them (id;id). */
  sink?: string;
  /** A battle against a fort here: its commander. The guns are silenced in both games. */
  fort?: string;
  /** Go here first, then to `location`: the ship must be at the place (a quest checks Ship_location), so the way is by sea. */
  via?: string;
  /** The hour both games are set to for this step (default noon): the landing happens only at night. */
  hour?: number;
  /** Fights here are left to the two games to play out (an officer of the player's fights beside them), not won by the test. */
  natural?: boolean;
  /** Soldiers that turn on the player here are not fought or killed by the test: the way on is past them (the player cannot be hurt). */
  noFight?: boolean;
  /** Attackers the story needs alive: their fight is not won by killing them. */
  spare?: string[];
  /** Everyone here whose id starts with one of these falls in both games the moment they appear, so the step does not wait out their fight. */
  killAtOnce?: RegExp;
  /** The person comes to the player by themselves when the story is ready: the test never teleports the player to them, it waits for their talk. */
  comesToYou?: boolean;
  /** The story goes on by itself here (talks, fights, reloads): play out whatever it does until it is quiet. */
  settle?: boolean;
  /** After the talk, stand on this reload locator of the place without using the door: a quest's "locator" condition waits there. */
  stand?: string;
  /**
   * Then stand on these spots in turn (group/locator), where quests' "locator" conditions wait. `a>b`: the spot is a
   * portal that takes the player to b.
   */
  spots?: string[];
  /** After the spots: use the item the button there waits for. */
  useItem?: boolean;
  /** At sea, before anything sinks: use this item from the command menu; the ship whose hull it changes. */
  seaItem?: { item: string; ship: string };
  /** With `settle`: the story takes the player here by itself, and the step is not over before it has. */
  until?: string;
  /** The last step: the films and the credits run, and the main menu comes up. */
  ends?: boolean;
  /** With `settle`: these people walk off as part of the scene, and the story needs them gone before the player goes on. */
  awaitGone?: string[];
  /** pchar.quest.main_line after the step. Both games can agree and still have missed the story (a wrong answer picked). */
  expect?: string;
}

/** Steps whose talk goes on into a scene by itself (more talks, fights, a reload by the story). */
const SETTLE = new Set(["oxbay-shipyard", "redmond-tavern", "qc-tavern", "smugglers-residence", "douwesen-tavern", "douwesen-pirate-residence", "greenford-prison-researcher", "lighthouse", "douwesen-rheims", "oxbay-mine", "redmond-residence-3", "pirate-tavern"]);

/** Steps whose person leads the player on after the talk. */
const FOLLOW = new Set(["oxbay-jungle"]);

/**
 * Steps that are a sea battle: where (an island's sea) and whose ship. The battle is not played: there the captain is
 * killed in both games, which is how it ends for the story (NPC_Death).
 */
const SEA_BATTLES: Record<string, { at: string; captain: string }> = {
  "falaise-oiseau": { at: "sea|falaisedefleur", captain: "Virgile Boon" },
};

/**
 * Answer preferences per step, from the walkthrough and the dialog files. Without a preference the first answer is
 * taken; a conversation that goes round in circles is left by the last answer. Add to this as the quest is walked.
 */
const PICKS: Record<string, RegExp[]> = {
  "redmond-residence-1": [/invasion|french|oxbay|report/i],
  // the specific answers first: "I'd like to talk to you." is offered again inside the quest menu and would go round
  "oxbay-tavern-keeper": [/french soldiers|citizens feel/i, /silehard will gladly repay/i, /talk to you, if you have a moment|let's talk/i],
  "oxbay-tavern": [/drink|rum|sit|join|first mate/i],
  // the cursed pirates at the tavern door: hand over the chest (Story_CursedCoinsGiveOutChest) and they leave; fighting them repeats the scene
  "redmond-tavern": [/take your chest/i, /you got what you wanted/i],
  "redmond-residence-report": [/just returned from oxbay/i],
  "redmond-residence-oiseau": [/task has been carried out/i],
  "falaise-tavern": [/free room|room/i, /wine/i],
  "greenford-idol": [/going on in the town/i],
  "pirate-tavern": [/make me a captain/i, /someone shows up who can do the job/i, /test me!/i, /squash him/i, /what do you want\?/i, /so what do you want/i, /don't need your services/i, /see you around/i],
  "falaise-upstairs": [/3000|bribe|pay|document/i],
};

/** pchar.quest.main_line once the step is played, for the walkthrough's own steps (quests_reaction.c). */
const EXPECT: Record<string, string> = {
  "smugglers-residence": "blaze_talk_with_machado_complete", // DialogExit runs machado_back_to_hovernor_type (which opens the window) first, then the node sets this
  "qc-residence": "letter_to_isenbrandt_complete",
  "douwesen-tavern": "blaze_to_incas_collection_begin_3", // the guide is paid (go_with_blaze_2) and leads to the pirates' fort
  "douwesen-pirate-residence": "blaze_to_incas_collection_begin_8", // the collection is bought (alistar_garcilaso_money)
  "greenford-prison-researcher": "blaze_again_find_rheims", // the rescue runs on through the lighthouse talks
  lighthouse: "blaze_again_find_rheims", // the researcher, Danielle, Vincent and Danielle again have all spoken
  "douwesen-rheims": "from_tavern_to_rheims_house",
  "muelle-church": "search_for_Ferro_Cerezo",
  "redmond-residence-3": "return_idol_from_greenford_soldier", // away from the guards to the shore, where Danielle sends the player after the idol
  "pirate-tavern": "defeat_serrao",
  "greenford-idol": "return_idol_from_greenford", // the guard who found it tells what became of it
  "oxbay-mine": "lets_go", // struck down in the canyon (fencing below 8), not believed by the guard (leadership below 6): they break out
};

/** Who the step talks to when the walkthrough's own person has already spoken in the scene at the door. */
const NPCS: Record<string, string> = {
  // greenford_citizen_01 begs for help as the player leaves the prison; the step goes on with the men at the pyre
  "greenford-prison-researcher": "murderer_in_greenford_04",
  // the captain with a ship to win: Gervasio Serrao is the trial set for it, and speaks when beaten
  "pirate-tavern": "Anacleto Rui Sa Pinto",
};

/** Walkthrough stops the lists below have step by step instead. */
const REPLACED = new Set(["greenford-battle", "labyrinth-idol", "alcove"]);

const FROM_WALKTHROUGH: Step[] = WALK_STOPS.filter((s) => !REPLACED.has(s.id))
  .map((s) => ({
  id: s.id,
  title: s.title,
  say: s.say,
  location: s.id === "redmond-residence-3" ? "Redmond_shore_01" : SEA_BATTLES[s.id]?.at ?? s.location, // Silehard's talk is part of the night's scene
  npc: s.id === "oxbay-mine" || s.id === "redmond-residence-3" ? undefined : NPCS[s.id] ?? s.npc, // in the mine Leborio Drago speaks first, and the rest follows
  picks: PICKS[s.id],
  // the way into the quest tavern is a door the story opens in the town (Story_BlazeEscapedFromOxbay): the planner learns it only by standing there
  // into the canyon from the town's side (reload1): only there do the slave traders wait (to_oxbay_mine_complete)
  via: s.id === "redmond-tavern" ? "Redmond_Town_01" : s.id === "oxbay-mine" ? "Greenford_town" : undefined,
  follow: FOLLOW.has(s.id),
  sink: SEA_BATTLES[s.id]?.captain,
  // the shipyard scene: the soldiers who followed the player are fought before Oweyn gives the chest
  // the Redmond tavern: Danielle's talk ends in the soldiers' arrest (kick, talk, fight) which goes on by itself
  settle: SETTLE.has(s.id) ? true : undefined,
  // Danielle runs ahead with Rheims (up to 40 s): they are put in his house only when they are away from here, and a
  // player who leaves first finds it empty for good, in both games
  awaitGone: s.id === "douwesen-rheims" ? ["Danielle", "Raoul Rheims"] : undefined,
  // the smuggler outside Duarte's tavern leads to Machado, whose talk opens the window of Rheims's house only when it ends at night
  hour: s.id === "smugglers-residence" ? 23 : undefined,
  expect: EXPECT[s.id],
  // the shipyard owner walks up to the player when the soldiers are gone: the player hides in the loft until then
  comesToYou: s.id === "oxbay-shipyard" ? true : undefined,
}));

/**
 * What the walkthrough list steps over but the scripts need (quests_reaction.c): the troops are landed at night at Gray
 * Rock Bay (Story_Blaze_and_Glover_Land_troops: only from 23:00 to 06:00), Wilfred's talk, the French patrol, his
 * "Victory" talk and the reload to the Greenford tavern for Ewan's goodbye (Wilfred_exit_complete, Story_ReturnedTo...);
 * then the counterspy in the Oxbay tavern and the French arresters (Counterspy_Exit_fight), which arm the shipyard scene.
 */
const BETWEEN: Step[] = [
  {
    id: "oxbay-gray-rock-bay",
    title: "Gray Rock Bay: land the troops at night",
    say: "Land the soldiers at night. Wilfred warns of the French patrol; fight it, hear Wilfred out, and go back to Greenford.",
    location: "Oxbay_shore_02",
    // Story_Blaze_and_Glover_Land_troops wants the player and the ship both at the bay: sail there, do not walk
    via: "sea|oxbay",
    hour: 23,
    settle: true,
    picks: [/ready|land|ashore|go ahead|yes/i],
  },
  {
    id: "oxbay-tavern-counterspy",
    title: "Oxbay tavern: the counterspy and the French arresters",
    say: "The counterspy waits in the tavern. Talk to him; the French arresters come: fight them, and he leads on to the shipyard.",
    location: "Oxbay_tavern",
    npc: "CounterSpy",
    settle: true,
    // the counterspy gets up and fights the arresters (LAi_SetOfficerType): both games play the fight
    natural: true,
    // the arresters are killed the moment they stand in the tavern: their fight is not what this step tests
    killAtOnce: /^fra_arrester/i,
  },
];

/**
 * What the story needs after the shipyard before the Redmond tavern opens (quests_reaction.c): evening falls in the
 * shipyard and Tobias gives the bribe talk (Story_WaitingForEveningInTheShipyard, Ready_for_meeting), the meeting with
 * Rabel in the Oxbay tavern, the way out of Oxbay with Rabel and Tobias, the sea to Redmond and the report to Silehard.
 * Each is added as it is walked and found out; the walkthrough list steps over them with a shortcut. (Tobias's "Officer_Money" and "Ready_for_meeting" talks and the evening in the shipyard come inside the shipyard step.)
 */
const AFTER_SHIPYARD: Step[] = [
  {
    id: "oxbay-tavern-rabel",
    title: "Oxbay tavern: Rabel Iverneau waits",
    say: "Tobias has sent you on: Rabel Iverneau sits in the Oxbay tavern. Talk to him; the two of you set out with Tobias.",
    location: "Oxbay_Tavern",
    npc: "Rabel Iverneau",
    settle: true,
  },
  {
    // Rabel's talk leaves the counterspy waiting in the town (Talk_AfterTavern); his talk's exit arms the scene at the port
    id: "oxbay-counterspy-after-tavern",
    title: "Oxbay town: the counterspy after the tavern",
    say: "The counterspy waits in the street. Talk to him; then the way to the port is open.",
    location: "Oxbay_town",
    npc: "Counterspy",
    settle: true,
  },
  {
    // Story_LeaveOxbayWithRabelAndCounterspy: at the port a French soldier leads the player out of Oxbay (a talk), Rabel and
    // the counterspy join, and the way is open to Redmond (Story_BlazeEscapedFromOxbay puts the player in the residence)
    id: "oxbay-leave-with-rabel",
    title: "Oxbay port: out of Oxbay with Rabel and the counterspy",
    say: "Walk to the port: a French soldier lets you through. Rabel and the counterspy join and the ship sails for Redmond.",
    location: "Oxbay_port",
    settle: true,
    // "Fine. Goodbye!" is leaving_oxbay_exit_no_run: Rabel and the counterspy run to the boat by themselves and the hot pursuit
    // turns the soldiers on the player; the way on is to the boat, not through them
    noFight: true,
  },
  {
    // Story_Follow_Rabel_And_Counterspy opens the port's boat doors; reaching Redmond's sea is Story_BlazeEscapedFromOxbay, which
    // puts the player in the residence with Silehard (Story_BlazeWithRabelAndCounterspyReturn)
    id: "oxbay-sail-to-redmond",
    title: "Sail from Oxbay to Redmond with Rabel and the counterspy",
    say: "Take the boat out. The French squadron follows; sail to Redmond and report to Silehard.",
    // no "via": the sail on the map ends in the residence by the story (Story_BlazeEscapedFromOxbay), not at sea
    location: "Redmond_Residence",
    settle: true,
    noFight: true,
  },
];

/**
 * What the search for Rheims needs between the walkthrough's stops (quests_reaction.c, the dialogs that set main_line).
 * The Muelle keeper of the walkthrough knows nothing; the story goes on with Duarte Correja in Conceicao's tavern.
 */
const AFTER_MUELLE: Step[] = [
  {
    // Duarte: main_line blaze_talk_with_innes_diaz_complete(_21) -> blaze_talk_with_duarte; exit_from_duarte waits in the town
    id: "conceicao-tavern",
    title: "Conceicao tavern: Duarte Correja",
    say: "Ask the keeper, Duarte Correja, about Rheims. A smuggler will be waiting outside.",
    location: "Conceicao_tavern",
    npc: "Duarte Correja",
    // the question about Rheims is behind "I just need some information" (node "rumours")
    picks: [/rheims/i, /information/i],
    settle: true,
    expect: "blaze_talk_with_duarte",
  },
];
const AFTER_SMUGGLERS: Step[] = [
  {
    // Machado's talk ended after 22:00 opens the window (Smugglers_Lair reload.l6); inside the player finds the book by
    // himself, and two guards after another two come in (blaze_fight_in_rheims_house_complete...)
    id: "rheims-house",
    title: "Smuggler lair: Rheims's house by night",
    say: "At night, climb in at the window. The journal is found; fight the guards who come.",
    location: "Rheims_house_in_smugglers",
    hour: 23,
    settle: true,
    expect: "blaze_return_to_silehard",
  },
  {
    id: "redmond-residence-book",
    expect: "letter_to_isenbrandt",
    title: "Redmond residence: Silehard hears about the journal",
    say: "Give Silehard the news of Rheims's journal. He gives you a letter for Isenbrandt Jurcksen.",
    location: "Redmond_Residence",
    npc: "Robert Christopher Silehard",
  },
];
const AFTER_LETTER: Step[] = [
  {
    id: "redmond-residence-letter",
    expect: "blaze_to_incas_collection_begin",
    title: "Redmond residence: the letter is delivered",
    say: "Report the letter delivered. Silehard sends you to Douwesen after the Incas' collection.",
    location: "Redmond_Residence",
    npc: "Robert Christopher Silehard",
  },
];
const AFTER_COLLECTION: Step[] = [
  {
    // incas_collection_complete_node, the scene with the statuettes, then incas_collection_complete_node_2 -> to_oxbay_by_prisoner
    id: "redmond-residence-collection",
    expect: "to_oxbay_by_prisoner",
    title: "Redmond residence: the Incas' collection",
    say: "Hand the collection over. Silehard looks at it, pays, and sends you for the prisoner in Greenford.",
    location: "Redmond_Residence",
    npc: "Robert Christopher Silehard",
    settle: true,
  },
  {
    // prepare_for_first_meeting_with_researcher: main_line to_oxbay_by_prisoner_escape, the murderers in the town
    id: "greenford-prison-commander",
    expect: "to_oxbay_by_prisoner_escape",
    title: "Greenford prison: the commander",
    say: "Ask the commander for the prisoner: he has escaped.",
    location: "Greenford_prison",
    npc: "Greenford Prison Commendant",
  },
];

/**
 * The lighthouse sends the player back to Silehard (main_line blaze_again_find_rheims), whose talk puts Danielle at the
 * lighthouse with her ship; with her in the squadron the story goes on in Douwesen's port.
 */
const AFTER_LIGHTHOUSE: Step[] = [
  {
    id: "redmond-residence-rheims",
    expect: "blaze_search_rheims_with_danielle",
    title: "Redmond residence: Rheims again",
    say: "Tell Silehard where Rheims may be. He lets you go on with the search.",
    location: "Redmond_Residence",
    npc: "Robert Christopher Silehard",
    // "I'd like to talk to you" leads to the quest lines; the talk about Rheims is one of them
    picks: [/rheims/i, /business|talk/i],
  },
  {
    id: "lighthouse-danielle",
    expect: "blaze_goto_douwesen_with_danielle",
    title: "Lighthouse: Danielle joins",
    say: "Danielle waits at the lighthouse. Talk to her: her ship sails with yours to Douwesen.",
    location: "Oxbay_Lighthouse",
    npc: "Danielle",
    settle: true,
  },
  {
    // to_douwesen_port_search_blaze_complete: Danielle walks up in the port and becomes an officer (not removable)
    id: "douwesen-port-danielle",
    expect: "blaze_goto_douwesen_with_danielle_3",
    title: "Douwesen port: Danielle walks with you",
    say: "Land at Douwesen. Danielle comes up; go to the tavern with her.",
    location: "Douwesen_port",
    settle: true,
  },
];
const AFTER_RHEIMS: Step[] = [
  {
    // prepare_dagger, dagger...: Danielle strikes the player down, plays Rheims's last talk herself, and is gone
    id: "rheims-house-douwesen",
    expect: "danielle_speak_with_almost_dead_rheims_complete",
    title: "Rheims's house on Douwesen: Danielle's dagger",
    say: "Follow them to Rheims's house. Danielle learns whom you serve.",
    location: "Rheims_house_inside",
    settle: true,
    spare: ["Danielle"], // strikes the player down (dagger, dagger_2, dagger_3); dead, the story ends there
  },
];

/** The idol goes from the prison to a frigate, which is taken; then the researcher, and the storm on the way to sea. */
const AFTER_IDOL: Step[] = [
  {
    // Greenford_commander_fight_exit: he sets the guards on the player and has the idol sent off by sea
    id: "greenford-idol-commander",
    expect: "return_idol_from_greenford_1",
    title: "Greenford prison: the commander and the idol",
    say: "Ask the prison commander for the idol. He calls the guards: fight your way out.",
    location: "Greenford_prison",
    npc: "Greenford Prison Commendant",
    picks: [/sacred incan idol/i],
    settle: true,
  },
  {
    // return_idol_from_frigate_complete, by her captain's death
    id: "idol-frigate",
    expect: "blaze_search_danielle_again",
    title: "Off Oxbay: the frigate with the idol",
    say: "Take the frigate that carries the idol.",
    location: "sea|oxbay",
    sink: "Eng Captain Idol",
  },
  {
    // to_lighthouse_to_meet_danielle_before_storm: his talk opens the world map again (prepare_for_storm)
    id: "lighthouse-before-storm",
    title: "Lighthouse: Danielle is not back",
    say: "Ask the old man at the lighthouse whether Danielle has come.",
    location: "Oxbay_Lighthouse",
    settle: true,
  },
  {
    // before_storm (MapEnter): the storm takes ship and crew, and a peasant finds the player on Douwesen's shore
    id: "storm-shore",
    expect: "after_speak_with_peasant",
    title: "The storm: washed up on Douwesen",
    say: "Put to sea. The storm wrecks the ship; a peasant finds you on the shore.",
    location: "Douwesen_shore_01",
    settle: true,
  },
];

/** Serrao beaten, Anacleto Rui Sa Pinto falls for his ship; then Isla Muelle, where the crew and Danielle are found. */
const AFTER_SERRAO: Step[] = [
  {
    // anacleto_rui_sa_pinto_fight_exit, kill_anacleto_complete: the ship is the player's, and the world map opens
    id: "pirate-tavern-ship",
    title: "Pirate tavern: Anacleto's ship",
    say: "Anacleto will not give up his ship after all: fight him for it.",
    location: "Pirate_tavern",
    npc: "Anacleto Rui Sa Pinto",
    picks: [/kill you and take your ship/i],
    settle: true,
  },
  {
    // Story_AppearOnIslaMuelleonAnacletoShip: the officers in the port, the tavern, Danielle, her room, the port again
    id: "muelle-port-crew",
    title: "Isla Muelle: the crew and Danielle",
    say: "Sail to Isla Muelle. The crew is in the port; they take you to the tavern, where Danielle finds you.",
    location: "Muelle_port",
    settle: true,
  },
  {
    // Speak_with_lighthouse_guards, Story_KillSoldiersAtLighthouse
    id: "lighthouse-guards",
    title: "Lighthouse: the soldiers inside",
    say: "The old man is gone from the lighthouse, and soldiers wait inside: beat them.",
    location: "Lighthouse_Inside",
    settle: true,
  },
  {
    // Story_TalkAfterKillingSoldiersatLighthouse: Danielle's plan to take Greenford
    id: "lighthouse-plan",
    title: "Lighthouse: Danielle's plan",
    say: "Outside the lighthouse Danielle has a plan: take Greenford.",
    location: "sea|oxbay", // the talk outside ends with everyone at sea (DoReloadCharactertoLocation "Oxbay")
    picks: [/attack now/i, /plenty of manpower/i],
    settle: true,
  },
  {
    // Story_GreenfordAssaultStarted: at sea off Greenford, no way ashore before the fort is beaten
    id: "greenford-fort",
    title: "Off Greenford: the fort",
    say: "Silence the guns of Greenford's fort.",
    location: "sea|oxbay",
    fort: "Greenford Commander",
  },
  {
    id: "greenford-assault-port",
    title: "Greenford's port: the assault",
    say: "Land in the port and beat the soldiers there.",
    location: "Fake_Greenford_port",
    settle: true,
  },
  {
    // Story_GreenfordCapturedByBlazeAndDanielle
    id: "greenford-assault-town",
    title: "Greenford's square: the assault",
    say: "Danielle and the crew fight in the town: beat the soldiers with them.",
    location: "Fake_Greenford_town",
    settle: true,
  },
  {
    // Story_AppearedInGreenfordPrison and on by itself: the lighthouse, the tavern, Danielle takes the fort
    id: "greenford-assault-prison",
    title: "Greenford prison: free the old man",
    say: "Free the old man from the prison. He translates the legend, and the English come to take the town back.",
    location: "Fake_Greenford_prison",
    npc: "Researcher",
    settle: true,
  },
  {
    // Story_RepelEnglishAssaultOnGreenford
    id: "greenford-squadron",
    title: "Off Greenford: the English squadron",
    say: "Sink the English squadron.",
    location: "sea|oxbay",
    sink: "Waulter Tomlison;Malcolm Hart;Henry Banfield",
    settle: true,
  },
  {
    // Story_AppearAtKhaelRoa, Story_SinkPiratesAtKhaelRoa
    id: "khael-roa-sea",
    title: "Off Khael Roa: Silehard and the pirates",
    say: "Sail to Khael Roa and sink the pirates and Silehard, who got there first.",
    location: "sea|khaelroa",
    sink: "Isenbrandt Jurcksen;Brian The Slaver;Femensy Strijdom;Robert Christopher Silehard",
    settle: true,
  },
];

/** Through the temple to the artefact, off the island, and the Black Pearl (Story_SplitInLabyrinth to end_game). */
const AFTER_TEMPLE: Step[] = [
  {
    id: "labyrinth-split",
    title: "Labyrinth: the three passages",
    say: "Walk on from the entrance. Danielle takes the left passage and the researcher the right one.",
    location: "Labirint_1",
    spots: ["goto/goto1"],
    settle: true,
  },
  {
    // OnUse_Idol, OnUse_Idol_2: the stone door goes and reload30_back opens
    id: "labyrinth-idol",
    title: "Labyrinth: place the idol",
    say: "Find the button on the floor and place the idol on it. The stone door opens.",
    location: "Labirint_3",
    spots: ["item/button01"],
    useItem: true,
    settle: true,
  },
  {
    // first_portal .. teleport_5_treasure, Story_DanielleAndResearcherComeCloser .. Story_FaceTheBoss
    id: "alcove",
    title: "The treasure alcove, and off the island",
    say: "Take the portals up to the statue. Danielle takes the stone, the temple falls, and the ship puts to sea.",
    location: "Treasure_Alcove",
    spots: ["teleport/teleport1>teleport/teleport2", "teleport/teleport3>teleport/teleport4", "teleport/teleport5>teleport/teleport6", "goto/goto3"],
    settle: true,
    until: "sea|khaelroa",
  },
  {
    // onUseArtefact, post_use_artefact, Story_KillTheFinalBoss .. end_game
    id: "black-pearl",
    title: "The Black Pearl",
    say: "Use the artefact from the command menu, then sink the Black Pearl.",
    location: "sea|khaelroa",
    seaItem: { item: "artefact", ship: "Barbossa" },
    sink: "Barbossa",
    ends: true,
  },
];

/** Out of the mine with the slaves, and back to Isla Muelle on the trail of Danielle. */
const AFTER_MINE: Step[] = [
  {
    // to_canyon_complete: the soldiers in the canyon are the last between the slaves and the shore
    id: "oxbay-canyon-escape",
    title: "Oxbay canyon: out of the mine",
    say: "Break out through the canyon with Leborio Drago and the slaves.",
    location: "Oxbay_Canyon",
    settle: true,
    awaitGone: ["Leborio Drago"], // canyon_soldiers_dead_complete: he runs on to the shore, and speaks there
  },
  {
    id: "oxbay-lighthouse-escape",
    expect: "after_speak_with_leborio",
    title: "Oxbay lighthouse: away from the island",
    say: "The ship waits at the lighthouse. Leborio Drago comes along.",
    location: "Oxbay_Lighthouse",
    settle: true,
  },
  {
    // the innkeeper has just seen Danielle leave: movie_with_fight waits at the tavern's door (reload1), and from there it
    // is one scene: the pirates in the night street (Quest_Muelle_town_01) and Danielle, who comes along
    id: "muelle-tavern-claudio",
    expect: "to_secret_redmond_shore",
    stand: "reload1",
    settle: true,
    title: "Isla Muelle tavern: ask after Danielle",
    say: "Ask Claudio Burrieza about the man with the parchment, and about Danielle.",
    location: "Muelle_tavern",
    npc: "Claudio Burrieza",
    picks: [/talk business/i, /looking for a gentleman/i],
  },
  {
    // blaze_to_map_complete puts the player ashore as soon as the ship is off Redmond; Danielle waits for the night with
    // them (wait_for_night_in_shore), and the story goes on into Silehard's rooms
    id: "redmond-shore-night",
    expect: "both_talk_with_Silehard",
    title: "Redmond's shore: wait for the night",
    say: "Land on Redmond's shore with Danielle, wait for the dark, and go to Silehard's residence.",
    location: "Redmond_shore_01",
    settle: true,
  },
];

/**
 * The priest of Isla Muelle opens his library for the papers Ferro Cerezo stole (prepare_for_meet_ferro puts Ferro in
 * the tavern there for six days, then on Conceicao). A day in the library points to the mine on Oxbay, where the
 * smugglers wait in the canyon.
 */
const AFTER_CHURCH: Step[] = [
  {
    // with commerce below 5 he will not sell (money -> "I'm not interested in that"): prepare_ferro_to_Sea
    id: "muelle-tavern-ferro",
    expect: "killing_ferro_cerezo",
    title: "Isla Muelle tavern: Ferro Cerezo",
    say: "Ferro Cerezo has the priest's papers and will not sell them. Threaten him: he puts to sea.",
    location: "Muelle_tavern",
    npc: "Ferro Cerezo",
    picks: [/buy the papers/i, /you'll regret this/i],
  },
  {
    // to_sea_for_capture_cerezo: his ship waits off the island; sunk (not boarded) the papers go down with him
    id: "muelle-sea-ferro",
    expect: "compramat_bul_bul",
    title: "Off Isla Muelle: Ferro Cerezo's ship",
    say: "Sink Ferro Cerezo.",
    location: "sea|islamuelle",
    sink: "Ferro Cerezo",
  },
  {
    // come_to_library: a film, a day passes
    id: "muelle-church-library",
    expect: "after_library",
    title: "Isla Muelle church: the library",
    say: "Tell the priest the papers are at the bottom of the sea, and read in the library.",
    location: "Muelle_church",
    npc: "Padre Domingues",
    settle: true,
  },
];

const insertAfter = (list: Step[], id: string, more: Step[]): Step[] => {
  const at = list.findIndex((s) => s.id === id);
  return at < 0 ? list : [...list.slice(0, at + 1), ...more, ...list.slice(at + 1)];
};

export const STEPS: Step[] = (
  [
    ["greenford-port", BETWEEN],
    ["oxbay-shipyard", AFTER_SHIPYARD],
    ["muelle-tavern", AFTER_MUELLE],
    ["smugglers-residence", AFTER_SMUGGLERS],
    ["qc-residence", AFTER_LETTER],
    ["douwesen-pirate-residence", AFTER_COLLECTION],
    ["lighthouse", AFTER_LIGHTHOUSE],
    ["douwesen-rheims", AFTER_RHEIMS],
    ["muelle-church", AFTER_CHURCH],
    ["oxbay-mine", AFTER_MINE],
    ["greenford-idol", AFTER_IDOL],
    ["pirate-tavern", AFTER_SERRAO],
    ["temple", AFTER_TEMPLE],
  ] as [string, Step[]][]
).reduce((list, [id, more]) => insertAfter(list, id, more), FROM_WALKTHROUGH);

export interface DoorEdge {
  name: string;
  go: string;
  emerge: string;
}
export type Graph = Record<string, DoorEdge[]>;

export type Hop =
  | { kind: "door"; locator: string; to: string }
  | { kind: "sail"; port: string; emerge: string }
  | { kind: "seamap" }
  | { kind: "mapto"; island: string; to: string };

const lc = (s: string) => s.toLowerCase();

/** An island's landing point (Islands[].reload in the original): from its sea, ashore at location `go`, locator `emerge`. */
export interface Landing {
  go: string;
  emerge: string;
}
/** Landing points by island (lower case). */
export type Landings = Map<string, Landing[]>;

/** Reads the original's `landings` answer (isle:go:emerge:open;...): the open landing points, by island. */
export function parseLandings(text: string): Landings {
  const out: Landings = new Map();
  for (const part of text.split(";")) {
    const [isle, go, emerge, open] = part.split(":");
    if (!isle || !go || open !== "1") continue;
    const list = out.get(lc(isle)) ?? [];
    list.push({ go, emerge: emerge ?? "" });
    out.set(lc(isle), list);
  }
  return out;
}

/** The key under which a landing point the game refuses is put in `blocked`. */
export const landingKey = (island: string, go: string) => `sea|${lc(island)}|${lc(go)}`;

/**
 * The next hop from one place towards another. A place is a location, or `sea|island` for the sea around an island.
 * Doors cost 1, and the way from an island's sea door goes through that sea (a real load). From an island's sea the
 * ship lands at one of the island's landing points (`landings`, from the original), as "Moor" does - the town's port,
 * or a beach when the port may not be used (a hostile fort): those the game refuses are in `blocked`. Without
 * landings the way ashore is the port's own sea door, taken backwards.
 */
export function route(
  graph: Graph,
  islands: Set<string>,
  from: string,
  to: string,
  blocked: Set<string> = new Set(),
  landings?: Landings,
  /** Where the ship is moored: a door out to sea works only there (the game's chrCheckReloadLink). */
  shipAt?: string,
): Hop[] | null {
  const byLc = new Map(Object.keys(graph).map((k) => [lc(k), k]));
  const isSea = (n: string) => n.startsWith("sea|") || n === "map";
  const start = isSea(from) ? from : byLc.get(lc(from));
  const goal = isSea(to) ? to : byLc.get(lc(to));
  if (!start || !goal) return null;
  // A port is a location with a door that goes to an island's sea.
  const docks = new Map<string, DoorEdge>();
  for (const [loc, doors] of Object.entries(graph)) {
    const d = doors.find((e) => islands.has(e.go));
    if (d) docks.set(loc, d);
  }
  const dist = new Map<string, number>([[start, 0]]);
  const prev = new Map<string, { from: string; hop: Hop }>();
  const todo = new Set<string>([start]);
  while (todo.size) {
    let cur = "";
    for (const n of todo) if (!cur || dist.get(n)! < dist.get(cur)!) cur = n;
    todo.delete(cur);
    if (cur === goal) break;
    const edges: { to: string; cost: number; hop: Hop }[] = [];
    if (cur === "map") {
      // On the map the ship is put at the island and goes into its sea.
      for (const isl of islands) edges.push({ to: `sea|${lc(isl)}`, cost: 3, hop: { kind: "mapto", island: isl, to: `sea|${lc(isl)}` } });
    } else if (isSea(cur)) {
      // From the sea: the map (and from there any island), or in to this island's own port, the mooring.
      edges.push({ to: "map", cost: 2, hop: { kind: "seamap" } });
      const island = cur.slice(4);
      const ashore = landings?.get(island);
      if (ashore) {
        for (const l of ashore) {
          const loc = byLc.get(lc(l.go));
          if (!loc || blocked.has(landingKey(island, l.go))) continue;
          edges.push({ to: loc, cost: 5, hop: { kind: "sail", port: loc, emerge: l.emerge } });
        }
      } else {
        for (const [port, d] of docks) if (lc(d.go) === island) edges.push({ to: port, cost: 5, hop: { kind: "sail", port, emerge: d.name } });
      }
    } else {
      for (const e of graph[cur] ?? []) {
        if (blocked.has(`${lc(cur)}|${lc(e.name)}`)) continue;
        if (islands.has(e.go)) {
          if (shipAt && lc(cur) !== lc(shipAt)) continue; // the ship is not moored here
          const sea = `sea|${lc(e.go)}`;
          edges.push({ to: sea, cost: 1, hop: { kind: "door", locator: e.name, to: sea } });
          continue;
        }
        const next = byLc.get(lc(e.go));
        if (next) edges.push({ to: next, cost: 1, hop: { kind: "door", locator: e.name, to: next } });
      }
    }
    for (const e of edges) {
      const nd = dist.get(cur)! + e.cost;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, { from: cur, hop: e.hop });
        todo.add(e.to);
      }
    }
  }
  if (!dist.has(goal)) return null;
  const hops: Hop[] = [];
  for (let n = goal; n !== start; ) {
    const p = prev.get(n)!;
    hops.unshift(p.hop);
    n = p.from;
  }
  return hops;
}

/** Picks which answer to give: the index (1 based) among the offered ones. */
export function pickAnswer(links: string[], picks: RegExp[] | undefined, visits: number): number {
  for (const re of picks ?? []) {
    const i = links.findIndex((l) => re.test(l));
    if (i >= 0 && visits < 3) return i + 1;
  }
  // Going round in circles: take the last answer, which is nearly always the way out.
  return visits >= 3 ? links.length : 1;
}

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
  /** A sea battle here: the captain whose death ends it. */
  sink?: string;
  /** Go here first, then to `location`: the ship must be at the place (a quest checks Ship_location), so the way is by sea. */
  via?: string;
  /** The hour both games are set to for this step (default noon): the landing happens only at night. */
  hour?: number;
  /** Fights here are left to the two games to play out (an officer of the player's fights beside them), not won by the test. */
  natural?: boolean;
  /** Soldiers that turn on the player here are not fought or killed by the test: the way on is past them (the player cannot be hurt). */
  noFight?: boolean;
  /** Everyone here whose id starts with one of these falls in both games the moment they appear, so the step does not wait out their fight. */
  killAtOnce?: RegExp;
  /** The person comes to the player by themselves when the story is ready: the test never teleports the player to them, it waits for their talk. */
  comesToYou?: boolean;
  /** The story goes on by itself here (talks, fights, reloads): play out whatever it does until it is quiet. */
  settle?: boolean;
}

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
  "falaise-upstairs": [/3000|bribe|pay|document/i],
};

const FROM_WALKTHROUGH: Step[] = WALK_STOPS.map((s) => ({
  id: s.id,
  title: s.title,
  say: s.say,
  location: SEA_BATTLES[s.id]?.at ?? s.location,
  npc: s.npc,
  picks: PICKS[s.id],
  // the way into the quest tavern is a door the story opens in the town (Story_BlazeEscapedFromOxbay): the planner learns it only by standing there
  via: s.id === "redmond-tavern" ? "Redmond_Town_01" : undefined,
  follow: FOLLOW.has(s.id),
  sink: SEA_BATTLES[s.id]?.captain,
  // the shipyard scene: the soldiers who followed the player are fought before Oweyn gives the chest
  // the Redmond tavern: Danielle's talk ends in the soldiers' arrest (kick, talk, fight) which goes on by itself
  settle: s.id === "oxbay-shipyard" || s.id === "redmond-tavern" ? true : undefined,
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

const insertAfter = (list: Step[], id: string, more: Step[]): Step[] => {
  const at = list.findIndex((s) => s.id === id);
  return at < 0 ? list : [...list.slice(0, at + 1), ...more, ...list.slice(at + 1)];
};

export const STEPS: Step[] = insertAfter(insertAfter(FROM_WALKTHROUGH, "greenford-port", BETWEEN), "oxbay-shipyard", AFTER_SHIPYARD);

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

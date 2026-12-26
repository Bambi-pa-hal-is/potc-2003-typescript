import type { Rules } from "./rules";

/** What the game and the lobby server say to each other, as JSON, one message a frame. */

export type Colour = "red" | "blue" | "green" | "purple";
export const COLOURS: Colour[] = ["red", "blue", "green", "purple"];
/** As the page writes them. */
export const COLOUR_CODES: Record<Colour, string> = { red: "#cd2d2d", blue: "#3255d7", green: "#32a54b", purple: "#913cc3" };

/** The shared story: every attribute quests turn on, as path and value. */
export type StoryMap = Record<string, string>;

export interface LobbyInfo {
  id: string;
  name: string;
  players: number;
  max: number;
}

/** A player as the others know them. */
export interface PlayerInfo {
  id: number;
  name: string;
  colour: Colour;
  /** Where they are: a location's id, "sea:..." or "map". Empty while they are between places. */
  place: string;
  /** Their point on the world map, wherever they are. */
  chart: { x: number; z: number; yaw: number } | null;
  /** Where they stand in their place, or lie in an island's waters: for the map on M. */
  spot: { x: number; z: number; yaw: number } | null;
  /** In a talk or a scene, which must not be broken into. */
  busy: boolean;
  /** Fighting at sea or on a deck, for the others' maps. */
  battle: boolean;
  /** Lying, and waiting for help. */
  down: boolean;
}

/** The weather of a place: which of the game's, whether it is a storm, and the seed for what its script draws. */
export interface Skies {
  num: number;
  storm: boolean;
  seed: number;
  /** The hour of the day it was picked for. */
  hour: number;
  /** Before it wavers. */
  wind: { angle: number; speed: number } | null;
}

export type FromClient =
  | { t: "list" }
  | { t: "create"; name: string; player: string; rules: unknown }
  | { t: "join"; lobby: string; player: string }
  | { t: "leave" }
  | { t: "rules"; rules: unknown }
  /** What changed in the story here. `whole` from the host as the lobby opens: everything there is. */
  | { t: "story"; set: StoryMap; del: string[]; whole?: boolean }
  | { t: "here"; place?: string; chart?: PlayerInfo["chart"]; spot?: PlayerInfo["spot"]; busy?: boolean; battle?: boolean; down?: boolean }
  /** May I run this place? Granted unless who runs it is busy. */
  | { t: "take"; place: string }
  /** May I be the one to finish this? The first to ask is, for a few seconds. */
  | { t: "claim"; key: string }
  /** What time is it in the lobby? `at` comes back as it was sent. */
  | { t: "clock"; at: number }
  /** This would be the weather of a place, if nobody has brought any yet. */
  | { t: "skies"; place: string; skies: Skies }
  /** For the others: in the same place, everywhere, or one of them. */
  | { t: "tell"; to: "place" | "all" | number; kind: string; data: unknown };

export type FromServer =
  | { t: "hello"; id: number }
  /** `addresses`: where the others at home open the game. None if only this computer can reach the server. */
  | { t: "lobbies"; lobbies: LobbyInfo[]; rules: Rules; addresses: string[] }
  | { t: "joined"; lobby: string; name: string; rules: Rules; host: number; players: PlayerInfo[]; owners: Record<string, number>; story: StoryMap; by: Record<string, number>; ready: boolean }
  | { t: "refused"; why: string }
  | { t: "left" }
  | { t: "players"; players: PlayerInfo[]; host: number; owners: Record<string, number> }
  | { t: "rules"; rules: Rules }
  | { t: "story"; from: number; set: StoryMap; del: string[]; by: Record<string, number>; whole?: boolean }
  | { t: "taken"; place: string; ok: boolean }
  | { t: "claimed"; key: string; ok: boolean }
  /** `now`: milliseconds since the lobby was made. */
  | { t: "clock"; at: number; now: number }
  | { t: "skies"; place: string; skies: Skies }
  | { t: "told"; from: number; kind: string; data: unknown };

/** The quest a path belongs to, if it is a condition someone's game has set: "player.quest.X.win_condition...". */
export function questOf(path: string): string | null {
  return /^player\.quest\.([^.]+)\.(?:win|fail)_condition/i.exec(path)?.[1].toLowerCase() ?? null;
}

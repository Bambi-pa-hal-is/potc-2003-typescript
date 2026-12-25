/**
 * What a game with other players is played by. The server has a set of its own (server/rules.json), the host changes them
 * for a lobby, and a game alone is played by ALONE, where nothing differs from the original.
 */
export interface Rules {
  /** Players in a lobby, the host among them. */
  maxPlayers: number;
  /** Enemies on foot run as fast as the players do, sprint and all. */
  fastEnemies: boolean;
  /** And swing at whoever they are running after without stopping first. */
  attackOnTheMove: boolean;
  /** How long the others have to say yes when a scene of the story begins without them, in seconds. */
  gatherSeconds: number;
  /** How long a player lies before they wake at the last safe place, in seconds. */
  downSeconds: number;
  /** How long a friend has to kneel by them to help them up, in seconds. */
  reviveSeconds: number;
  /** What they get up with, as a share of their health. */
  reviveHealth: number;
  /** Players hurt each other. */
  friendlyFire: boolean;
  /** Everyone gets a quest's money, things and experience in full. Off, only the one who did it does. */
  sharedRewards: boolean;
  /** Officers can be hired. The other players stand in for them, so they cannot. */
  officers: boolean;
}

export const ALONE: Rules = {
  maxPlayers: 1, fastEnemies: false, attackOnTheMove: false, gatherSeconds: 0, downSeconds: 0, reviveSeconds: 0, reviveHealth: 1,
  friendlyFire: false, sharedRewards: true, officers: true,
};

export const TOGETHER: Rules = {
  maxPlayers: 4, fastEnemies: true, attackOnTheMove: true, gatherSeconds: 15, downSeconds: 30, reviveSeconds: 3, reviveHealth: 0.4,
  friendlyFire: false, sharedRewards: true, officers: false,
};

type Field = { key: keyof Rules; label: string; help: string } & ({ kind: "yes" } | { kind: "number"; min: number; max: number; step: number; unit: string });

/** The host's form, in order, and the bounds a rule is held to wherever it comes from. */
export const FIELDS: Field[] = [
  { key: "maxPlayers", label: "Players", help: "At most this many in the lobby, you among them.", kind: "number", min: 1, max: 4, step: 1, unit: "" },
  { key: "fastEnemies", label: "Enemies run as fast as you", help: "Players are faster here than in the original. This lets the enemies keep up.", kind: "yes" },
  { key: "attackOnTheMove", label: "Enemies strike while running", help: "They no longer stop before a blow.", kind: "yes" },
  { key: "gatherSeconds", label: "Time to join a story scene", help: "How long the others have to answer when a scene begins without them.", kind: "number", min: 5, max: 60, step: 5, unit: "s" },
  { key: "downSeconds", label: "Time to be helped up", help: "After this a fallen player wakes at the last safe place.", kind: "number", min: 5, max: 120, step: 5, unit: "s" },
  { key: "reviveSeconds", label: "Helping someone up takes", help: "Stand by them and hold the action key.", kind: "number", min: 1, max: 10, step: 1, unit: "s" },
  { key: "reviveHealth", label: "Health when helped up", help: "As a share of full health.", kind: "number", min: 0.1, max: 1, step: 0.1, unit: "" },
  { key: "friendlyFire", label: "Players can hurt each other", help: "Blades and shots.", kind: "yes" },
  { key: "sharedRewards", label: "Everyone gets the full reward", help: "Money, things and experience from quests.", kind: "yes" },
  { key: "officers", label: "Officers can be hired", help: "The other players stand in for them by default.", kind: "yes" },
];

/** Rules from a file or another machine: what is missing or makes no sense is as in `base`, and numbers keep to their bounds. */
export function readRules(raw: unknown, base: Rules = TOGETHER): Rules {
  const given = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rules: Record<string, unknown> = { ...base };
  for (const field of FIELDS) {
    const value = given[field.key];
    if (field.kind === "yes") {
      if (typeof value === "boolean") rules[field.key] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      const steps = Math.round((Math.min(field.max, Math.max(field.min, value)) - field.min) / field.step);
      rules[field.key] = Math.round((field.min + steps * field.step) * 1000) / 1000;
    }
  }
  return rules as unknown as Rules;
}

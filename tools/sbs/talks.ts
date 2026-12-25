/**
 * How each talk begins in the two games: how far the person stands from the player, on which floor, and how long it took
 * them from the last thing that happened (the place's load, the talk before). The port once let people talk through a
 * floor, and ran up where the original walks: both show here.
 */
export interface TalkState {
  loc: string;
  dlg: boolean;
  speaker?: string;
  pos: [number, number, number] | null;
  /** Where the speaker stands, exactly. */
  spos?: [number, number, number] | null;
}

export interface TalkStart {
  speaker: string;
  /** Metres apart over the ground, and in height. */
  flat: number;
  height: number;
  /** Seconds since the place was loaded or the last talk ended. */
  after: number;
}

/** A talk may begin this much farther off, on another height by this much, or this much sooner, before it is a difference. */
export const FARTHER = 1;
export const ANOTHER_FLOOR = 1.2;
export const SOONER = 2.5;

export class TalkTracker {
  /** The start of the talk that is on, or of the last one. */
  start: TalkStart | null = null;
  private loc = "";
  private open = false;
  private since = 0;

  /** Every state read of the game goes through here. */
  see(s: TalkState, now = Date.now()): void {
    if (s.loc !== this.loc) {
      this.loc = s.loc;
      this.since = now;
    }
    if (s.dlg && !this.open) {
      this.start =
        s.pos && s.spos
          ? { speaker: s.speaker ?? "", flat: Math.hypot(s.spos[0] - s.pos[0], s.spos[2] - s.pos[2]), height: Math.abs(s.spos[1] - s.pos[1]), after: (now - this.since) / 1000 }
          : null;
    }
    if (this.open || s.dlg) this.since = now;
    this.open = s.dlg;
  }
}

const say = (t: TalkStart) => `${t.flat.toFixed(1)} m off${t.height >= 0.5 ? ` and ${t.height.toFixed(1)} m up or down` : ""}, after ${t.after.toFixed(1)} s`;

/** What the test's log says of a talk that began in both games, and what is wrong with the port's, if anything. */
export function compareTalks(port: TalkStart, original: TalkStart): { line: string; wrong: string | null } {
  const wrong: string[] = [];
  if (port.height - original.height > ANOTHER_FLOOR) wrong.push("from another floor");
  if (port.flat - original.flat > FARTHER) wrong.push("from farther away");
  if (original.after - port.after > SOONER) wrong.push("too soon");
  return { line: `port ${say(port)}; original ${say(original)}`, wrong: wrong.length ? wrong.join(", ") : null };
}

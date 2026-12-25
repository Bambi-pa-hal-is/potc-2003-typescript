/**
 * How someone walks up to someone else: Location.dll's follow task (0x10027010), which LAi_ActorDialog,
 * LAi_ActorFollow and LAi_ActorFollowEverywhere all run on.
 *
 * Within 2.5 m when they are asked, they stay where they are and that is it. Farther off they come all the way to
 * 1.5 m: at a walk, but at a run from beyond 10 m, and then down to a walk within 4 m.
 */
export const APPROACH_NEAR = 2.5;
export const APPROACH_ARRIVE = 1.5;
export const APPROACH_RUN = 10;
export const APPROACH_WALK = 4;
/** They have to be on the same floor to have arrived: the character's height in the walk step (0x10001b00). */
const SAME_FLOOR = 1.8;

/** Where one approach has got to; it lives on the order it belongs to. */
export interface Approach {
  coming?: boolean;
  running?: boolean;
}

type At = { x: number; y: number; z: number };

export function approach(state: Approach, from: At, to: At): "there" | "walk" | "run" {
  const flat = Math.hypot(to.x - from.x, to.z - from.z);
  const height = Math.abs(to.y - from.y);
  const distance = Math.hypot(flat, height);
  if (!state.coming) {
    if (distance <= APPROACH_NEAR) return "there";
    state.coming = true;
    state.running = false;
  }
  if (flat < APPROACH_ARRIVE && height < SAME_FLOOR) {
    state.coming = false;
    return "there";
  }
  if (distance > APPROACH_RUN) state.running = true;
  else if (distance < APPROACH_WALK) state.running = false;
  return state.running ? "run" : "walk";
}

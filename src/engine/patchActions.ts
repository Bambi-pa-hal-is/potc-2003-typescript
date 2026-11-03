import type { AniAction, AniFile } from "../formats/an";

/**
 * The clip changes POTC_PATCH makes to the .ani files, from tools/make_overlay.py. They are worked out
 * from each file's own Shot and jump actions rather than stored.
 */

const JUMP_SPEED: Record<string, number> = { man: 1.85, woman: 2.1, towngirl: 2.1 };

export function applyPatchActions(ani: AniFile, name: string): void {
  const jump = ani.actions.get("jump");
  const speed = JUMP_SPEED[name.toLowerCase()];
  // Air time is about 0.85s and the stock clip runs 1.2s, which held the character still on landing.
  if (jump && speed) jump.rate = speed;

  const shot = ani.actions.get("shot");
  if (!shot) return;
  const frame = (event: string) => shot.events.find((e) => e.name === event)?.frame;
  const fire = frame("Fire");
  const belt = frame("To belt");
  if (fire === undefined || belt === undefined) return;

  const base = { type: "normal", events: [] } as Pick<AniAction, "type" | "events">;
  const pose = fire - 1;
  // Held up at almost no speed: a normal-speed loop over one frame reads as the arm shaking.
  ani.actions.set("aim", {
    ...base,
    name: "Aim",
    start: pose - 1,
    end: pose,
    rate: 0.01,
    loop: true,
    data: { "blend time": "0.15" },
  });
  // Shot spends about 13 frames raising the arm before it fires, which is only delay when aiming.
  ani.actions.set("shotfast", {
    ...base,
    name: "ShotFast",
    start: fire - 1,
    end: shot.end,
    rate: 1,
    loop: false,
    data: { "blend time": "0.05" },
    events: [
      { name: "To hand", frame: fire - 1 },
      { name: "Fire", frame: fire },
      { name: "To belt", frame: belt },
    ],
  });
}

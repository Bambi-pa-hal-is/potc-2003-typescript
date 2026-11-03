/** Defaults from potc_patch.ini, so the port plays like the patched game. */
export const config = {
  mouseSensitivity: 0.35,
  pitchSensitivity: 1.0,
  turnRate: 40.0,
  runSpeed: 3.8,
  sprintMultiplier: 1.7,
  combatMoveSpeed: 2.2,
  swimSpeed: 0.75,
  jumpVelocity: 4.2,
  /** The run clip's own "Walk speed"; air control scales from it, as the patch does. */
  clipRunSpeed: 3.3,
  gravity: 9.8,
};

export type Config = typeof config;

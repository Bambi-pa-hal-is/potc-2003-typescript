/** The player's standing with the law, from CharactersGroups: one level for the whole game, not per location. */

const ALARM_DOWN = 0.02; // CGS_ALARMDOWN, per second
const ALARM_MIN = 0.3; // CGS_ALARMMIN: at or below this the alarm is over
const ALARM_MAX = 0.7; // CGS_ALARMMAX: at or above this it is on

export class PlayerAlarm {
  level = 0;
  active = false;

  /** MsgAttack and AddEnemyTarget both set the level to 1. */
  raise(): void {
    this.level = 1;
    this.active = true;
  }

  clear(): void {
    this.level = 0;
    this.active = false;
  }

  update(dt: number): void {
    this.level = Math.max(0, this.level - dt * ALARM_DOWN);
    if (this.level <= ALARM_MIN) this.active = false;
    if (this.level >= ALARM_MAX) this.active = true;
  }
}

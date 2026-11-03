/**
 * battle_interface.dll's ILogAndActions log (Execute at 0x10011fd0), with LogInterface.c's CreateLogEnvironment:
 * strings stack down from the top left, offsetString (24) apart. Each fades by color_speed (0.02 of 255 a
 * millisecond, so about 13 seconds from full) and goes at nothing; an eternal one (Log_SetEternalString) is kept
 * above 255 and never fades. When one goes, those below slide up to their places at speed (0.05 px a millisecond).
 */

export const LOG_OFFSET = 24; // offsetString
const LOG_SPEED = 0.05 * 1000; // px a second
const COLOR_SPEED = 0.02 * 1000; // alpha a second
const FULL = 255;

export interface LogLine {
  text: string;
  /** Pixels down from the log's top, on the 640 by 480 screen. */
  y: number;
  /** 0 to 255. */
  alpha: number;
  /** Log_SetEternalString: kept above 255 in the original, so it never fades. */
  eternal: boolean;
}

export class GameLog {
  readonly lines: LogLine[] = [];

  /** LOG_ADD_STRING: the new string goes in under the others. */
  add(text: string, eternal = false): void {
    if (!text) return;
    const y = this.lines.length ? Math.max(this.lines.length * LOG_OFFSET, this.lines[this.lines.length - 1].y + LOG_OFFSET) : 0;
    this.lines.push({ text, y, alpha: FULL, eternal });
  }

  update(dt: number): void {
    if (!(dt > 0)) return;
    const fade = dt * COLOR_SPEED;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i];
      if (line.eternal) continue;
      line.alpha -= fade;
      if (line.alpha <= 0) this.lines.splice(i, 1);
    }
    const slide = dt * LOG_SPEED;
    this.lines.forEach((line, i) => {
      const target = i * LOG_OFFSET;
      if (line.y > target) line.y = Math.max(target, line.y - slide);
    });
  }

  /** What to draw: each line's place and how strong it shows. */
  view(): { text: string; y: number; alpha: number }[] {
    return this.lines.map((l) => ({ text: l.text, y: l.y, alpha: l.alpha / FULL }));
  }

  clear(): void {
    this.lines.length = 0;
  }
}

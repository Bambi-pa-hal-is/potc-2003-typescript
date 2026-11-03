/**
 * When the page may ask for the mouse. Chrome refuses pointer lock for a while after the player leaves it with Esc,
 * even from a real click, and an Esc still on its way can take back a lock granted as it comes up. A request made
 * in that window fails and costs the player another click, so requests wait it out instead.
 */

/** kEffectiveUserEscapeDuration in Chromium is 1250 ms. */
export const ESC_COOLDOWN_MS = 1300;
/** How long after Esc comes up the browser can still act on that press. */
export const ESC_SETTLE_MS = 250;

export class MouseLock {
  private notBefore = 0;
  private waiting: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly request: () => void,
    private readonly now: () => number,
    private readonly later: (run: () => void, ms: number) => ReturnType<typeof setTimeout> = (run, ms) => setTimeout(run, ms),
    private readonly cancelLater: (timer: ReturnType<typeof setTimeout>) => void = (timer) => clearTimeout(timer),
  ) {}

  /** Asks now, or as soon as the browser will listen. Only the latest ask stands. */
  ask(): void {
    this.cancel();
    const wait = this.notBefore - this.now();
    if (wait <= 0) return this.request();
    this.waiting = this.later(() => {
      this.waiting = null;
      this.request();
    }, wait);
  }

  /** The screen wants the mouse free after all. */
  cancel(): void {
    if (this.waiting !== null) this.cancelLater(this.waiting);
    this.waiting = null;
  }

  /** Esc has just come up. */
  escUp(): void {
    this.hold(ESC_SETTLE_MS);
  }

  /** The player took the lock back. A plain refusal, for want of a click, is no reason to wait. */
  refused(): void {
    this.hold(ESC_COOLDOWN_MS);
  }

  private hold(ms: number): void {
    this.notBefore = Math.max(this.notBefore, this.now() + ms);
  }
}

/**
 * Sail holes, from the scripts' side of sail.dll: ProcessSailDamage and ProcessRandomSailDmg keep each sail's own
 * damage (chref.ship.sails.<node>.<group>.dmg), at most the ship's SP times the sail's share of it, and give it
 * GetNeedHoleFromDmg's holes: makeint(dmg / dmgMax * maxHoleCount). Mending (OneSailDmgRepair) takes holes away
 * again. The port keeps one SP for the ship, so the sails' damage follows it: what the ship has lost and the sails
 * do not yet show goes to the sail a ball last passed through, or else to one at random as RandomSailsDmg picks;
 * what has been mended comes off every sail alike. The holes sit on a 4 by 3 grid over the canvas, as the
 * port's own choice; each sail tears its cells in an order of its own.
 */

export const HOLE_COLUMNS = 4;
export const HOLE_ROWS = 3;
export const MAX_HOLES = HOLE_COLUMNS * HOLE_ROWS;

/** GetNeedHoleFromDmg. */
export function holesFromDamage(damage: number, damageMax: number, maxHoles = MAX_HOLES): number {
  if (damageMax <= 0) return 0;
  return Math.min(maxHoles, Math.floor((damage / damageMax) * maxHoles));
}

export class SailDamage {
  readonly damage: number[];
  private readonly order: number[][];
  /** The ship's SP when full, which each sail's limit is a share of. */
  private maxSp = 1;

  constructor(
    /** Each sail's share of the ship's SP, summing to 1: its area over the whole canvas. */
    readonly shares: number[],
    private readonly random: () => number = Math.random,
  ) {
    this.damage = shares.map(() => 0);
    this.order = shares.map(() => {
      const cells = Array.from({ length: MAX_HOLES }, (_, i) => i);
      for (let i = cells.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [cells[i], cells[j]] = [cells[j], cells[i]];
      }
      return cells;
    });
  }

  get total(): number {
    return this.damage.reduce((a, b) => a + b, 0);
  }

  /**
   * Brings the sails' damage to what the ship has lost: maxSp - sp. hint is the sail a ball last went through.
   * Returns whether any sail's holes changed.
   */
  sync(sp: number, maxSp: number, hint = -1): boolean {
    if (!this.shares.length || maxSp <= 0) return false;
    const before = this.masks();
    this.maxSp = maxSp;
    const missing = Math.max(0, Math.min(maxSp, maxSp - sp));
    let extra = missing - this.total;
    if (extra > 1e-6) {
      const room = (i: number) => maxSp * this.shares[i] - this.damage[i];
      // Damage goes where a ball dealt it; the rest, and what that sail cannot hold, in small pieces to sails at random.
      if (hint >= 0 && hint < this.shares.length) {
        const add = Math.max(0, Math.min(room(hint), extra));
        this.damage[hint] += add;
        extra -= add;
      }
      const piece = maxSp * 0.02;
      while (extra > 1e-6) {
        const open = [...this.shares.keys()].filter((i) => room(i) > 1e-6);
        if (!open.length) break;
        const i = open[Math.floor(this.random() * open.length)];
        const add = Math.min(room(i), extra, piece);
        this.damage[i] += add;
        extra -= add;
      }
    } else if (extra < -1e-6) {
      const k = this.total > 0 ? missing / this.total : 0;
      for (let i = 0; i < this.damage.length; i++) this.damage[i] *= k;
    }
    const after = this.masks();
    return after.some((m, i) => m !== before[i]);
  }

  /** Each sail's holes as bits, cell i at bit i, the cell row by row from the top left. */
  masks(): number[] {
    return this.damage.map((d, i) => {
      const n = holesFromDamage(d, this.maxSp * this.shares[i]);
      let mask = 0;
      for (let k = 0; k < n; k++) mask |= 1 << this.order[i][k];
      return mask;
    });
  }

}

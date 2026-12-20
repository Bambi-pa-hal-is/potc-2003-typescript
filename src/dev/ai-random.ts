/** The original game's non-cryptographic MSVC gameplay PRNG. Test use only. */
export class GameplayRandom {
  state: number;
  draws = 0;
  constructor(seed: number) { this.state = seed >>> 0; }
  next15 = (): number => {
    this.state = (Math.imul(this.state, 214013) + 2531011) >>> 0;
    this.draws++;
    return (this.state >>> 16) & 32767;
  };
  unit = (): number => this.next15() / 32768;
  integer = (max: number): number => Math.min(max, Math.trunc(Math.imul(this.next15(), Math.trunc(max) + 1) / 32767));
}

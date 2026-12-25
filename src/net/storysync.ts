import type { StoryMap } from "./protocol";

/** Where the story lives in this game: read as paths and values, and written back the same way. */
export interface StorySource {
  read(): Map<string, string>;
  write(set: StoryMap, del: string[]): void;
}

export interface Patch {
  set: StoryMap;
  del: string[];
  whole?: boolean;
}

/**
 * Keeps one story in several games. Each now and then looks at what has changed in its own since the last time and sends
 * that; the server passes it on in one order. A change sent and not yet back from the server wins over what others say
 * meanwhile, as theirs came first in that order: so all end with the same.
 */
export class StorySync {
  private known = new Map<string, string>();
  /** Paths sent that the server has not answered for, patch by patch, and how often each is among them. */
  private readonly sent: string[][] = [];
  private readonly pending = new Map<string, number>();

  constructor(private readonly source: StorySource, private readonly send: (patch: Patch) => void) {}

  /** The host's story as it stands: everything. */
  open(): void {
    this.known = this.source.read();
    this.post({ set: Object.fromEntries(this.known), del: [], whole: true });
  }

  /**
   * Takes over the story of a lobby already playing: what this game has and it has not, goes, even changes not sent yet.
   * What is sent and not answered for comes after it in the server's order, and stays.
   */
  adopt(story: StoryMap): void {
    const mine = this.source.read();
    this.put(this.settled(story), [...mine.keys()].filter((path) => !(path in story) && !this.pending.has(path)));
  }

  private settled(set: StoryMap): StoryMap {
    return this.pending.size ? Object.fromEntries(Object.entries(set).filter(([path]) => !this.pending.has(path))) : set;
  }

  /** Sends what has changed here. True if anything had. */
  flush(): boolean {
    const now = this.source.read();
    const patch: Patch = { set: {}, del: [] };
    for (const [path, value] of now) if (this.known.get(path) !== value) patch.set[path] = value;
    for (const path of this.known.keys()) if (!now.has(path)) patch.del.push(path);
    this.known = now;
    if (!patch.del.length && !Object.keys(patch.set).length) return false;
    this.post(patch);
    return true;
  }

  private post(patch: Patch): void {
    const paths = [...Object.keys(patch.set), ...patch.del];
    this.sent.push(paths);
    for (const path of paths) this.pending.set(path, (this.pending.get(path) ?? 0) + 1);
    this.send(patch);
  }

  /** The server has put our oldest patch in its order. */
  acknowledged(): void {
    for (const path of this.sent.shift() ?? []) {
      const left = (this.pending.get(path) ?? 1) - 1;
      if (left > 0) this.pending.set(path, left);
      else this.pending.delete(path);
    }
  }

  /** What another game has changed. What has changed here since the last look goes out first, or it would be lost. */
  receive(patch: Patch): void {
    if (patch.whole) return this.adopt(patch.set);
    this.flush();
    this.put(this.settled(patch.set), patch.del.filter((path) => !this.pending.has(path)));
  }

  private put(set: StoryMap, del: string[]): void {
    this.source.write(set, del);
    // As it reads back: what a sheet cannot hold must not look like a change of ours.
    this.known = this.source.read();
  }
}

import { describe, expect, it } from "vitest";
import { GameLog, LOG_OFFSET } from "../src/ui/gamelog";

describe("ILogAndActions' log", () => {
  it("stacks strings 24 apart and fades each in about 13 seconds", () => {
    const log = new GameLog();
    log.add("one");
    log.add("two");
    expect(log.view().map((l) => l.y)).toEqual([0, LOG_OFFSET]);
    log.update(6);
    expect(log.view()[0].alpha).toBeCloseTo((255 - 120) / 255);
    log.update(7);
    expect(log.lines).toHaveLength(0);
  });

  it("keeps an eternal string, and slides the rest up when one goes", () => {
    const log = new GameLog();
    log.add("old");
    log.update(10);
    log.add("kept", true);
    log.add("new");
    log.update(3); // "old" is gone
    expect(log.lines.map((l) => l.text)).toEqual(["kept", "new"]);
    // They move up at 50 px a second towards 0 and 24.
    expect(log.lines[0].y).toBe(0);
    log.update(1);
    expect(log.lines[1].y).toBe(LOG_OFFSET);
    log.update(30);
    expect(log.lines.map((l) => l.text)).toEqual(["kept"]);
    expect(log.view()[0].alpha).toBe(1);
  });
});

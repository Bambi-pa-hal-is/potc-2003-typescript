import { describe, expect, it } from "vitest";
import { ESC_COOLDOWN_MS, ESC_SETTLE_MS, MouseLock } from "../src/engine/mouseLock";

function rig() {
  let time = 1000;
  let requests = 0;
  const timers: { at: number; run: () => void }[] = [];
  const lock = new MouseLock(
    () => requests++,
    () => time,
    (run, ms) => (timers.push({ at: time + ms, run }), timers.length as unknown as ReturnType<typeof setTimeout>),
    (timer) => void timers.splice((timer as unknown as number) - 1, 1),
  );
  const pass = (ms: number) => {
    time += ms;
    for (const t of timers.filter((x) => x.at <= time)) {
      timers.splice(timers.indexOf(t), 1);
      t.run();
    }
  };
  return { lock, pass, requests: () => requests, pending: () => timers.length };
}

describe("asking for the mouse", () => {
  it("asks at once when nothing is in the way", () => {
    const r = rig();
    r.lock.ask();
    expect(r.requests()).toBe(1);
  });

  it("waits for the Esc that closed a screen to finish", () => {
    const r = rig();
    r.lock.escUp();
    r.lock.ask();
    expect(r.requests()).toBe(0);
    r.pass(ESC_SETTLE_MS);
    expect(r.requests()).toBe(1);
  });

  it("makes a click during Chrome's refusal count, by waiting for the end of it", () => {
    const r = rig();
    r.lock.refused();
    r.pass(100);
    r.lock.ask(); // the player clicks on Click to play at once
    r.pass(ESC_COOLDOWN_MS - 200);
    expect(r.requests()).toBe(0);
    r.pass(100);
    expect(r.requests()).toBe(1);
  });

  it("sends only the latest of several asks", () => {
    const r = rig();
    r.lock.refused();
    r.lock.ask();
    r.lock.ask();
    r.lock.ask();
    r.pass(ESC_COOLDOWN_MS);
    expect(r.requests()).toBe(1);
  });

  it("drops a waiting ask when a screen takes the mouse again", () => {
    const r = rig();
    r.lock.refused();
    r.lock.ask();
    r.lock.cancel();
    r.pass(ESC_COOLDOWN_MS);
    expect(r.requests()).toBe(0);
  });

  it("does not shorten a refusal already running", () => {
    const r = rig();
    r.lock.refused();
    r.lock.escUp();
    r.lock.ask();
    r.pass(ESC_SETTLE_MS);
    expect(r.requests()).toBe(0);
  });
});

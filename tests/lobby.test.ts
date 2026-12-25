import { describe, expect, it } from "vitest";
import { Hall } from "../server/lobby";
import type { FromServer } from "../src/net/protocol";
import { StorySync } from "../src/net/storysync";

type Said = Extract<FromServer, { t: string }>;

function hall() {
  let time = 0;
  const h = new Hall(undefined, () => time);
  const guest = () => {
    const said: Said[] = [];
    const line = h.connect((m) => said.push(JSON.parse(JSON.stringify(m))));
    const last = <T extends FromServer["t"]>(t: T) => said.filter((m) => m.t === t).pop() as Extract<FromServer, { t: T }>;
    return { ...line, said, last };
  };
  return { h, guest, wait: (ms: number) => (time += ms) };
}

describe("the lobby server", () => {
  it("shows an open list that everyone can join, four to a lobby", () => {
    const { h, guest } = hall();
    const [a, watcher] = [guest(), guest()];
    a.receive({ t: "create", name: "  The <b>Pearl</b> ", player: "Ann", rules: {} });
    expect(watcher.last("lobbies").lobbies).toEqual([{ id: "1", name: "The bPearl/b", players: 1, max: 4 }]);
    const others = [guest(), guest(), guest(), guest()];
    others.forEach((g, i) => g.receive({ t: "join", lobby: "1", player: `P${i}` }));
    expect(others[3].last("refused").why).toMatch(/full/);
    expect(a.last("players").players.map((p) => p.colour)).toEqual(["red", "blue", "green", "purple"]);
    others[0].close();
    expect(h.list()[0].players).toBe(3);
    others[3].receive({ t: "join", lobby: "1", player: "Late" });
    expect(a.last("players").players.find((p) => p.name === "Late")?.colour).toBe("blue");
  });

  it("tells everyone the same time and the same weather", () => {
    const { guest, wait } = hall();
    const [a, b] = [guest(), guest()];
    wait(5000);
    a.receive({ t: "create", name: "x", player: "A", rules: {} });
    b.receive({ t: "join", lobby: "1", player: "B" });
    wait(1500);
    b.receive({ t: "clock", at: 7 });
    expect(b.last("clock")).toMatchObject({ at: 7, now: 1500 });
    const mine = { num: 3, storm: false, seed: 11, hour: 23, wind: { angle: 1, speed: 9 } };
    const other = { num: 5, storm: true, seed: 22, hour: 0, wind: null };
    a.receive({ t: "skies", place: "oxbay_town", skies: mine });
    b.receive({ t: "skies", place: "oxbay_town", skies: other }); // both on their way in
    expect(b.last("skies").skies).toEqual(mine);
    a.receive({ t: "here", place: "oxbay_town" });
    wait(600000);
    b.receive({ t: "skies", place: "oxbay_town", skies: { ...other, hour: 12 } }); // someone is there
    expect(b.last("skies").skies).toEqual(mine);
    a.receive({ t: "here", place: "" });
    wait(61000);
    b.receive({ t: "skies", place: "oxbay_town", skies: other }); // left long ago
    expect(b.last("skies").skies).toEqual(other);
  });

  it("gives the lobby to the next when the host goes, and closes an empty one", () => {
    const { h, guest } = hall();
    const [a, b] = [guest(), guest()];
    a.receive({ t: "create", name: "x", player: "A", rules: { maxPlayers: 2 } });
    b.receive({ t: "join", lobby: "1", player: "B" });
    b.receive({ t: "rules", rules: { fastEnemies: false } });
    expect(b.last("rules")).toBeUndefined();
    a.receive({ t: "rules", rules: { fastEnemies: false, maxPlayers: 1 } });
    expect(b.last("rules").rules).toMatchObject({ fastEnemies: false, maxPlayers: 2 });
    a.close();
    expect(b.last("players").host).toBe(b.id);
    b.receive({ t: "leave" });
    expect(h.list()).toEqual([]);
  });

  it("has the first in a place run it, and passes it on unless they are busy", () => {
    const { guest } = hall();
    const [a, b] = [guest(), guest()];
    a.receive({ t: "create", name: "x", player: "A", rules: {} });
    b.receive({ t: "join", lobby: "1", player: "B" });
    a.receive({ t: "here", place: "Oxbay_town" });
    b.receive({ t: "here", place: "Oxbay_town" });
    expect(b.last("players").owners).toEqual({ Oxbay_town: a.id });
    a.receive({ t: "here", busy: true });
    b.receive({ t: "take", place: "Oxbay_town" });
    expect(b.last("taken").ok).toBe(false);
    a.receive({ t: "here", busy: false });
    b.receive({ t: "take", place: "Oxbay_town" });
    expect(b.last("taken").ok).toBe(true);
    expect(a.last("players").owners).toEqual({ Oxbay_town: b.id });
    b.receive({ t: "here", place: "map" });
    expect(a.last("players").owners).toEqual({ Oxbay_town: a.id, map: b.id });
    b.receive({ t: "take", place: "Oxbay_town" });
    expect(b.last("taken").ok).toBe(false); // not there
  });

  it("lets one of them finish a thing", () => {
    const { guest, wait } = hall();
    const [a, b] = [guest(), guest()];
    a.receive({ t: "create", name: "x", player: "A", rules: {} });
    b.receive({ t: "join", lobby: "1", player: "B" });
    a.receive({ t: "claim", key: "Quest" });
    b.receive({ t: "claim", key: "quest" });
    expect([a.last("claimed").ok, b.last("claimed").ok]).toEqual([true, false]);
    wait(6000);
    b.receive({ t: "claim", key: "quest" });
    expect(b.last("claimed").ok).toBe(true);
  });

  it("passes words on to those they are for", () => {
    const { guest } = hall();
    const [a, b, c, stranger] = [guest(), guest(), guest(), guest()];
    a.receive({ t: "create", name: "x", player: "A", rules: {} });
    b.receive({ t: "join", lobby: "1", player: "B" });
    c.receive({ t: "join", lobby: "1", player: "C" });
    a.receive({ t: "here", place: "p" });
    b.receive({ t: "here", place: "p" });
    a.receive({ t: "tell", to: "place", kind: "wave", data: 1 });
    a.receive({ t: "tell", to: c.id, kind: "psst", data: 2 });
    expect(b.last("told")).toMatchObject({ kind: "wave", from: a.id });
    expect(c.last("told")).toMatchObject({ kind: "psst", data: 2 });
    expect(stranger.last("told")).toBeUndefined();
    a.receive("nonsense");
    a.receive({ t: 5 });
    a.receive({ t: "story", set: { a: 5 }, del: "x" });
    expect(b.last("story").set).toEqual({});
  });
});

/** A game whose story is a plain table, with its messages held back until they are let through. */
function games(count: number) {
  const { guest } = hall();
  const list = Array.from({ length: count }, (_, i) => {
    const story = new Map<string, string>();
    const line = guest();
    const out: unknown[] = [];
    const sync = new StorySync({
      read: () => new Map(story),
      write: (set, del) => (del.forEach((p) => story.delete(p)), Object.entries(set).forEach(([p, v]) => story.set(p, v))),
    }, (patch) => out.push({ t: "story", ...patch }));
    let read = 0;
    /** Takes in one message from the server. */
    const hear = () => {
      const m = line.said[read];
      if (m) read++;
      if (m?.t === "story") m.from === line.id ? sync.acknowledged() : sync.receive(m);
      return !!m;
    };
    const say = () => {
      const m = out.shift();
      if (m) line.receive(m);
      return !!m;
    };
    line.receive(i ? { t: "join", lobby: "1", player: `${i}` } : { t: "create", name: "x", player: "0", rules: {} });
    return { story, line, sync, hear, say };
  });
  return list;
}

describe("one story in several games", () => {
  it("reaches the others, and a latecomer", () => {
    const [a, b] = games(2);
    a.story.set("player.quest.x", "1").set("c5.location", "Oxbay_town");
    a.sync.open();
    a.say();
    while (b.hear());
    expect(b.story).toEqual(a.story);
    b.story.delete("c5.location");
    b.story.set("player.quest.x", "2");
    expect(b.sync.flush()).toBe(true);
    expect(b.sync.flush()).toBe(false);
    b.say();
    while (a.hear());
    expect(Object.fromEntries(a.story)).toEqual({ "player.quest.x": "2" });
  });

  it("ends the same everywhere, whatever is changed at once and however late it comes", () => {
    let seed = 7;
    const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 40; round++) {
      const all = games(3);
      all[0].sync.open();
      all[0].say();
      for (let step = 0; step < 300; step++) {
        const g = all[roll(3)];
        const path = `p${roll(6)}`;
        const what = roll(6);
        if (what === 0) g.story.set(path, `${roll(50)}`);
        else if (what === 1) g.story.delete(path);
        else if (what === 2) g.sync.flush();
        else if (what === 3) g.say();
        else g.hear();
      }
      for (let quiet = 0; quiet < 3; quiet++) for (const g of all) {
        g.sync.flush();
        while (g.say());
        for (const h of all) while (h.hear());
      }
      expect(all[1].story).toEqual(all[0].story);
      expect(all[2].story).toEqual(all[0].story);
    }
  });
});

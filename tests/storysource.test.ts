import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DialogSession } from "../src/engine/dialog";
import { bootStory, completeQuest } from "../src/engine/story";
import { storySource } from "../src/net/storysource";
import { StorySync, type Patch } from "../src/net/storysync";
import { Shops } from "../src/ui/shop";

const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function find(root: string, file: string): string | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

async function game() {
  const session = new DialogSession(async (p) => find(path.join(GAME, "PROGRAM"), p));
  await session.init();
  await new Shops(session, async (p) => find(GAME, p)).init();
  await bootStory(session);
  return { session, source: storySource(session) };
}

describe.runIf(existsSync(GAME))("the story of two running games", () => {
  it("goes over whole, and then change by change as quests run in either", async () => {
    const [a, b] = await Promise.all([game(), game()]);
    const over: Patch[] = [];
    const back: Patch[] = [];
    const [here, there] = [new StorySync(a.source, (p) => over.push(p)), new StorySync(b.source, (p) => back.push(p))];
    const same = () => {
      const [x, y] = [a.source.read(), b.source.read()];
      return [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k)).map((k) => `${k}: ${x.get(k)} | ${y.get(k)}`).slice(0, 12);
    };
    const pass = (from: Patch[], ack: StorySync, to: StorySync) => {
      for (const p of from.splice(0)) (ack.acknowledged(), to.receive(p));
    };
    a.session.player.set("Money", 777);
    here.open();
    const size = JSON.stringify(over[0]).length;
    pass(over, here, there);
    expect(same()).toEqual([]);
    expect(b.session.player.get("Money")).not.toBe("777"); // each keeps their own purse
    expect(size).toBeLessThan(6_000_000);

    let most = 0;
    for (const quest of ["Story_leavingOxbay", "to_redmond_shore_01", "Greenford_commander_fight_exit", "prepare_escape_from_greenford"]) {
      try {
        completeQuest(a.session, quest);
      } catch {
        /* what the engine would have done is not here; what the script changed is */
      }
      here.flush();
      most = Math.max(most, JSON.stringify(over).length);
      pass(over, here, there);
      expect(same()).toEqual([]);
    }
    b.session.vm.call("SetQuestHeader", ["Revenge_for_Silehard"]);
    b.session.vm.call("AddQuestRecord", ["Revenge_for_Silehard", "3"]);
    b.session.player.path("quest", false)!.children.delete("main_line");
    b.session.characterAt(40).set("chr_ai.hp", 0);
    there.flush();
    expect(JSON.stringify(back).length).toBeLessThan(2000);
    pass(back, there, here);
    expect(same()).toEqual([]);
    expect(Number(a.session.characterAt(40).get("chr_ai.hp"))).toBe(0);
    expect([...a.session.player.path("QuestInfo")!.children.keys()][0]).toBe("revenge_for_silehard");
    expect(most).toBeLessThan(100_000);
    expect(there.flush() || here.flush()).toBe(false);
  }, 60000);

  it("leaves each player's own sheet alone while one of them is Danielle", async () => {
    const [a, b] = await Promise.all([game(), game()]);
    const over: Patch[] = [];
    const [here, there] = [new StorySync(a.source, (p) => over.push(p)), new StorySync(b.source, () => {})];
    const send = () => { for (const p of over.splice(0)) (here.acknowledged(), there.receive(p)); };
    a.session.player.set("Money", 111);
    b.session.player.set("Money", 5432).set("Items.blade1", 1);
    here.open();
    send();
    const quests = b.session.player.path("quest")!.children.size;
    const blaze = a.session.mainIndex;
    for (const who of [a.session.indexOf("Danielle"), blaze]) {
      a.session.setMain(who);
      here.flush();
      send();
      const mine = b.session.player;
      expect([mine.get("id"), mine.get("Money"), mine.get("Items.blade1")]).toEqual(["Blaze", "5432", "1"]);
      expect(mine.path("quest")!.children.size).toBe(quests);
      expect(b.session.characterAt(b.session.indexOf("Danielle")).get("id").toLowerCase()).toBe("danielle");
    }
  }, 60000);

  it("keeps a player's own way to a scene to themselves, and Muelle's officers for all", async () => {
    const { session, source } = await game();
    session.vm.globals.set("squestnameafterreload", "somewhere");
    session.player.set("Temp.Officer.idx1", 7).set("Temp.Companion.idx1", 8);
    const story = source.read();
    expect([...story.keys()].filter((k) => /squestnameafterreload|companion/i.test(k) && k.startsWith("f:") || /player\.temp\.companion/i.test(k))).toEqual([]);
    expect([...story].find(([k]) => /player\.temp\.officer\.idx1/i.test(k))?.[1]).toBe("7");
  }, 60000);
});

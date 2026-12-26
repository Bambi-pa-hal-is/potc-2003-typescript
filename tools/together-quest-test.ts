import { WALK_STOPS } from "../src/dev/walkthrough-data";
import type { Page } from "playwright-core";
import { args, check, crew, errors, finish, out, playOut, unlike } from "./together-pair";

/**
 * The main quest with two players: every stop of the walk (src/dev/walkthrough-data.ts) set up in Ann's game, with Ben
 * coming in after her. Both must be told the same story, find the same person there, and either can do the talking.
 * --part=1/4 to 4/4 shares the stops between runs, ids of stops run only those, --show to watch.
 */
const ids = args.filter((a) => !a.startsWith("--"));
const [part, parts] = (args.find((a) => a.startsWith("--part="))?.slice(7) ?? "1/1").split("/").map(Number);
// The first stop is the tutorial's end, where every lobby begins: together-test.ts has that.
const all = WALK_STOPS.filter((s) => s.id !== "oxbay-port" && (!ids.length || ids.includes(s.id)));
const stops = all.slice(Math.floor(((part - 1) * all.length) / parts), Math.floor((part * all.length) / parts));

try {
  const [ann, ben] = await crew();
  const both = [ann, ben];

  /** Opens a talk with the stop's person in this player's game, and reads on through it; what the friend reads of it. */
  const talk = async (page: Page, friend: Page, npc: string, node: string) => {
    const opened = await page.evaluate(async ([npc, node]) => {
      const { G, until } = window as any;
      const same = (a: unknown) => String(a ?? "").toLowerCase() === npc.toLowerCase();
      const find = () => G.people.find((p: any) => same(p.def.id) || same(p.sheet?.get("id")));
      await until(() => !G.loading && !G.fade && !G.status.dialog && !G.coop.theirs && find(), 5000); // the friend's talk is over here too
      const person = find();
      if (!person) return { missing: true, people: G.people.length };
      const { guest } = G.coop;
      person.sheet.set("Dialog.CurrentNode", node || "First time");
      if (G.canTalkTo(person)) {
        G.nearbyPerson = person;
        await G.interact();
      }
      const byHand = await until(() => G.status.dialog, 1500);
      if (!byHand) { // sitting, or held by a scene: the story opens these talks itself
        await G.coop.take();
        await G.talk(find());
        await until(() => G.status.dialog, 4000);
      }
      return { byHand, guest, runs: !G.coop.guest, speaker: G.speaker?.def.id, text: G.status.dialog?.text ?? "", links: G.status.dialog?.links.length };
    }, [npc, node]);
    const heard = await friend.evaluate(async (text) => {
      const { until } = window as any;
      const line = () => (window as any).G.coop.heard;
      await until(() => text && line().includes(text), 2500);
      return line();
    }, (opened as any).text ?? "");
    await page.evaluate(() => (window as any).G.closeDialog());
    return { ...opened, heard } as { missing?: boolean; byHand?: boolean; guest?: boolean; runs?: boolean; speaker?: string; text?: string; heard: string };
  };

  for (const stop of stops) {
    const tag = `[${stop.id}]`;
    errors.length = 0;
    try {
      await ben.evaluate(() => (window as any).G.closeDialog());
      const set = await ann.evaluate((id) => (window as any).setup(id), stop.id);
      await ben.evaluate(async ([place, group, locator]) => {
        const { G, until, wait } = window as any;
        await until(() => !G.loading && !G.fade, 20000);
        await wait(700); // the story is sent twice a second
        G.orders.clear();
        G.travel = null;
        if (G.location?.id.toLowerCase() !== place.toLowerCase()) await G.enter(place, group, locator);
        await until(() => !G.loading && G.coop.avatars.size === 1, 15000);
      }, [stop.location, stop.at?.[0] ?? "reload", stop.at?.[1] ?? ""]);
      await ann.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.avatars.size === 1, 8000); });
      const seen = await Promise.all(both.map((p) => p.evaluate((npc) => {
        const { G } = window as any;
        const same = (a: unknown) => String(a ?? "").toLowerCase() === npc.toLowerCase();
        const who = G.people.find((p: any) => same(p.def.id) || same(p.sheet?.get("id")));
        return { at: G.location?.id, friends: G.coop.avatars.size, line: G.session.player.get("quest.main_line"), npc: who ? [who.pos.x, who.pos.z].map((n) => +n.toFixed(1)) : null };
      }, stop.npc ?? "")));
      check(`${tag} both are at ${stop.location}, and see each other`, seen.every((s) => s.at?.toLowerCase() === stop.location.toLowerCase() && s.friends === 1), { set, seen });
      let differ = await unlike(ann, ben);
      check(`${tag} both games hold the same story`, !differ.length && seen[0].line === seen[1].line, { count: differ.length, differ: differ.slice(0, 6), line: seen[0].line });
      if (stop.npc) {
        let [a, b] = seen.map((s) => s.npc);
        // Someone on the move is seen a step apart: they have to come together once they stand.
        for (let i = 0; i < 12 && a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) >= 1.5; i++) {
          await ann.waitForTimeout(500);
          [a, b] = await Promise.all(both.map((p) => p.evaluate((npc) => {
            const same = (x: unknown) => String(x ?? "").toLowerCase() === npc.toLowerCase();
            const who = (window as any).G.people.find((p: any) => same(p.def.id) || same(p.sheet?.get("id")));
            return who ? [who.pos.x, who.pos.z] as number[] : null;
          }, stop.npc!)));
        }
        check(`${tag} ${stop.npc} is there for both or for neither`, a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5 : !a && !b, { a, b });
        if (a && b) {
          const scene = await playOut(ann); // someone may have come up to her: until that is over nobody else is spoken to
          if (scene.trail.length || !scene.over) check(`${tag} the scene there plays to its end`, scene.over, scene);
          for (const [name, page, friend] of [["Ben", ben, ann], ["Ann", ann, ben]] as const) {
            const said = await talk(page, friend, stop.npc, stop.node ?? "");
            check(`${tag} ${name} can speak to ${stop.npc}, and the other reads it`, !!said.text && !/nothing to say/i.test(said.text) && !!said.runs && said.heard.includes(said.text), said);
          }
          differ = await unlike(ann, ben);
          check(`${tag} and the story is still the same for both`, !differ.length, { count: differ.length, differ: differ.slice(0, 6) });
        }
      }
      await Promise.all(both.map((p, i) => p.screenshot({ path: `${out}/together-quest-${stop.id}-${i}.png` })));
    } catch (e) {
      check(`${tag} runs to its end`, false, e instanceof Error ? e.message : String(e));
    }
    if (errors.length) check(`${tag} no errors`, false, [...new Set(errors)].slice(0, 4));
  }
  console.log(`${stops.length} stops`);
} catch (e) {
  check("the test runs to its end", false, e instanceof Error ? e.message : String(e));
}
await finish();

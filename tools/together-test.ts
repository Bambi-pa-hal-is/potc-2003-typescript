import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Two players in one lobby, each in a browser of their own, on a lobby server of the test's own that only this computer
 * can reach. Pass --show to watch, and names of parts to run only those.
 */
const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));
const out = "shots";
mkdirSync(out, { recursive: true });
const PORT = 5200 + Math.floor(Math.random() * 300);
const server = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "server/main.ts", "--local", "--port", String(PORT)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
await new Promise<void>((ready, fail) => {
  server.stdout.on("data", (text) => /Ready/.test(String(text)) && ready());
  server.on("exit", () => fail(new Error("the server did not start")));
});

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)?.slice(0, 700)}`);
};
const errors: string[] = [];
const browsers = await Promise.all([0, 1].map((i) => chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !args.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=820,560", `--window-position=${i * 830},40`],
})));

async function player(i: number, name: string): Promise<Page> {
  const page = await browsers[i].newPage({ viewport: { width: 800, height: 450 } });
  await fakePointerLock(page);
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => (m.type() === "error" || /script error/i.test(m.text())) && !/Failed to load resource/.test(m.text()) && errors.push(`${name}: ${m.text().slice(0, 300)}`));
  await page.addInitScript((n) => localStorage.setItem("potc.player", n), name);
  await page.goto(`http://localhost:${PORT}/?together`);
  await page.waitForFunction(() => (window as any).potcTogether?.link.open, undefined, { timeout: 180000 });
  await page.evaluate("globalThis.__name = (f) => f; globalThis.G = potc; globalThis.T = potcTogether; globalThis.wait = (ms) => new Promise((r) => setTimeout(r, ms)); globalThis.until = async (test, ms = 8000) => { const t = performance.now(); while (performance.now() - t < ms) { if (test()) return true; await wait(40); } return false; }");
  return page;
}

const finish = async () => {
  await Promise.all(browsers.map((b) => b.close()));
  server.kill();
  console.log(failures ? `${failures} failed` : "all passed");
  process.exit(failures ? 1 : 0);
};

try {
  const [ann, ben] = await Promise.all([player(0, "Ann"), player(1, "Ben")]);
  const part = async (name: string, work: () => Promise<void>) => {
    if (only.length && !only.includes(name) && name !== "lobby") return;
    try {
      await work();
    } catch (e) {
      check(`${name} runs to its end`, false, e instanceof Error ? e.message : String(e));
    }
  };
  const inTown = (page: Page, place: string, door: string) => page.evaluate(async ([p, d]) => {
    const { G } = window as any;
    G.orders.clear();
    G.travel = null;
    await G.enter(p, "reload", d);
  }, [place, door]);

  await part("lobby", async () => {
    await ann.screenshot({ path: `${out}/together-list.png` });
    await ann.evaluate(async () => {
      const { G, T, until } = window as any;
      await G.newGame(false);
      G.shops.outfitPlayer(true);
      T.page.begun();
      G.session.player.path("quest", false)?.children.delete("story_leavingoxbay");
      await G.enter("Oxbay_town", "reload", "reload1");
      T.create("Test crew");
      await until(() => G.coop && !T.busy);
    });
    await ann.screenshot({ path: `${out}/together-lobby.png` });
    const seen = await ben.evaluate(async () => {
      const { G, T, until } = window as any;
      const listed = await until(() => T.link.lobbies.length === 1);
      const lobby = T.link.lobbies[0];
      T.joinLobby(lobby.id);
      const joined = await until(() => G.coop && !T.busy && !G.loading, 60000);
      return { listed, lobby, joined, at: G.location?.id, guest: G.coop?.guest, colour: T.link.me?.colour, word: T.word };
    });
    check("a second player sees the lobby and joins where the host is", seen.joined && seen.at === "Oxbay_town" && seen.lobby.name === "Test crew", seen);
    check("the host's game runs the place", seen.guest === true && seen.colour === "blue", seen);
    await Promise.all([ann, ben].map((p) => p.evaluate(() => (window as any).T.hide())));
    const avatars = await Promise.all([ann, ben].map((p) => p.evaluate(async () => {
      const { G, until } = window as any;
      const ok = await until(() => G.coop.avatars.size === 1, 15000);
      const [a] = G.coop.avatars.values();
      return { ok, name: a?.def.name, pos: a && [a.pos.x, a.pos.z].map((v: number) => +v.toFixed(1)), mine: [G.player.pos.x, G.player.pos.z].map((v: number) => +v.toFixed(1)) };
    })));
    check("each sees the other", avatars[0].name === "Ben" && avatars[1].name === "Ann", avatars);
  });

  await part("people", async () => {
    const compare = async () => {
      const list = await Promise.all([ann, ben].map((p) => p.evaluate(() => {
        const { G } = window as any;
        return Object.fromEntries(G.people.map((x: any) => [G.coop.keyOf(x), [x.pos.x, x.pos.z, x.character.animator.actionName, x.def.model]]));
      })));
      const [a, b] = list as Record<string, [number, number, string, string]>[];
      const keys = Object.keys(a);
      return { all: keys.length, there: Object.keys(b).length, missing: keys.filter((k) => !b[k]), models: keys.filter((k) => b[k] && b[k][3] !== a[k][3]).length,
        far: keys.filter((k) => b[k] && Math.hypot(b[k][0] - a[k][0], b[k][1] - a[k][1]) > 1.2).map((k) => [k, ...a[k], ...b[k]]), clips: keys.filter((k) => b[k] && b[k][2] !== a[k][2]).length };
    };
    await ben.waitForTimeout(4000);
    const now = await compare();
    check("the same people stand in the same places in both games", now.all > 5 && now.all === now.there && !now.missing.length && !now.far.length && !now.models, now);
    check("and do the same", now.clips <= Math.ceil(now.all * 0.2), now);
    // Ann walks, and Ben sees it.
    const walked = await ann.evaluate(async () => {
      const { G, wait } = window as any;
      const from = { ...G.player.pos };
      const goto = G.gotoPoints()[3];
      G.player.place(G.mesh, goto, 1);
      await wait(300);
      G.input.forward = true;
      await wait(1200);
      G.input.forward = false;
      return { from, to: { ...G.player.pos } };
    });
    await ben.waitForTimeout(700);
    const shown = await ben.evaluate((to) => {
      const [a] = (window as any).G.coop.avatars.values();
      return Math.hypot(a.pos.x - to.x, a.pos.z - to.z);
    }, walked.to);
    check("one walks and the other sees where to", shown < 0.6, shown);
    await ben.evaluate(async () => {
      const { G, wait } = window as any;
      const [a] = G.coop.avatars.values();
      G.player.place(G.mesh, { x: a.pos.x + 2.5, y: a.pos.y, z: a.pos.z }, -Math.PI / 2);
      await wait(1500);
    });
    await ben.screenshot({ path: `${out}/together-friend.png` });
  });

  await part("fight", async () => {
    const start = await ann.evaluate(async () => {
      const { G, wait, until } = window as any;
      const s = G.people.find((p: any) => p.armed && !p.dead && G.typeOf(p) !== "citizen" && p.walker);
      (window as any).soldier = s;
      return { key: G.coop.keyOf(s), id: s.def.id, hp: s.fighter.hp, pos: s.pos };
    });
    const hit = await ben.evaluate(async (s) => {
      const { G, wait, until } = window as any;
      const p = G.people.find((x: any) => G.coop.keyOf(x) === s.key);
      G.player.place(G.mesh, { x: p.pos.x + 1.2, y: p.pos.y, z: p.pos.z }, -Math.PI / 2);
      await wait(200);
      p.fighter.blocking = false;
      G.toggleFight();
      await until(() => !G.oneShot, 3000);
      G.player.bodyYaw = Math.atan2(p.pos.x - G.player.pos.x, p.pos.z - G.player.pos.z);
      const before = p.fighter.hp;
      G.fighter.hp = G.fighter.maxHp;
      G.playerStrike();
      const fell = await until(() => p.fighter.hp < before, 3000);
      const angry = await until(() => p.hostile, 5000);
      const hp = G.fighter.hp;
      const hurt = await until(() => G.fighter.hp < hp - 0.5, 25000);
      return { before, after: p.fighter.hp, fell, angry, hurt, mine: G.fighter.hp };
    }, start);
    const owner = await ann.evaluate(() => {
      const { G, soldier } = window as any;
      return { hp: soldier.fighter.hp, foe: soldier.foe?.def.name, hostile: soldier.hostile, alarm: G.groups.alarmActive };
    });
    check("a guest's blow lands in the game that runs the place", hit.fell && owner.hp < start.hp, { start, hit, owner });
    check("the soldier goes for the guest, and hurts them", hit.angry && hit.hurt && owner.foe === "Ben", { hit, owner });
    await ben.screenshot({ path: `${out}/together-fight.png` });
    // Down, and helped up.
    const down = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      G.fighter.hp = 0.01;
      G.session.player.set("chr_ai.hp", 0.01);
      G.playerHp = 0.01;
      G.fighter.hp = 0;
      G.playerHit(false, true);
      await wait(400);
      return { down: G.coop.downFor, over: G.over, notice: G.coop.notice };
    });
    const saw = await ann.evaluate(async () => {
      const { G, until } = window as any;
      for (const p of G.people) if (p.hostile) G.killPerson(p);
      const [a] = G.coop.avatars.values();
      const seen = await until(() => a.down, 3000);
      G.player.place(G.mesh, { x: a.pos.x + 1, y: a.pos.y, z: a.pos.z }, -Math.PI / 2);
      const notice = G.coop.notice;
      G.actionHeld = true;
      const up = await until(() => !a.down, 8000);
      G.actionHeld = false;
      return { seen, notice, up };
    });
    const up = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const ok = await until(() => G.coop.downFor === 0 && G.fighter.hp > 0, 3000);
      return { ok, hp: G.fighter.hp, max: G.fighter.maxHp, respawn: G.respawn, over: G.over };
    });
    check("a fallen player lies, and the game goes on", down.down > 20 && !down.over && /down/.test(down.notice), down);
    check("a friend helps them up", saw.seen && /help Ben/.test(saw.notice) && saw.up && up.ok && up.respawn === 0 && up.hp > 1, { saw, up });
  });

  await part("story", async () => {
    const wrote = await ann.evaluate(async () => {
      const { G } = window as any;
      const { vm, player } = G.session;
      const before = Number(player.get("Money"));
      vm.call("SetQuestHeader", ["Revenge_for_Silehard"]);
      vm.call("AddQuestRecord", ["Revenge_for_Silehard", "3"]);
      player.set("quest.main_line", "both_escape_from_redmond");
      return before;
    });
    const read = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const { player } = G.session;
      return { line: await until(() => player.get("quest.main_line") === "both_escape_from_redmond", 4000), book: player.path("QuestInfo")?.children.keys().next().value, money: Number(player.get("Money")) };
    });
    check("what quests change in one game changes in the other", read.line && read.book === "revenge_for_silehard", { wrote, read });
    // A quest that is waiting for someone to come somewhere: Ben does, and both are paid.
    const paid = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const { vm, player } = G.session;
      vm.natives.set("questcomplete", ((inner: any) => (m: any, args: any[]) => {
        if (String(args[0]?.value ?? args[0]) !== "test_quest") return inner(m, args);
        (window as any).ran = ((window as any).ran ?? 0) + 1;
        G.coop.inStory(() => vm.call("AddMoneyToCharacter", [player, 500]));
      })(vm.natives.get("questcomplete")));
      return Number(player.get("Money"));
    });
    const annBefore = await ann.evaluate(() => {
      const { G } = window as any;
      const { vm, player } = G.session;
      vm.natives.set("questcomplete", ((inner: any) => (m: any, args: any[]) => {
        if (String(args[0]?.value ?? args[0]) !== "test_quest") return inner(m, args);
        (window as any).ran = ((window as any).ran ?? 0) + 1;
        G.coop.inStory(() => vm.call("AddMoneyToCharacter", [player, 500]));
      })(vm.natives.get("questcomplete")));
      player.set("quest.test.win_condition", "test_quest").set("quest.test.win_condition.l1", "location").set("quest.test.win_condition.l1.location", "Oxbay_tavern");
      return Number(player.get("Money"));
    });
    await ben.waitForTimeout(1500);
    await inTown(ben, "Oxbay_tavern", "reload1");
    await ben.waitForTimeout(2500);
    const after = await Promise.all([ann, ben].map((p) => p.evaluate(() => {
      const { G } = window as any;
      return { ran: (window as any).ran ?? 0, money: Number(G.session.player.get("Money")), left: G.session.player.has("quest.test") };
    })));
    check("a quest one of them finishes runs once, and pays both", after[0].ran + after[1].ran === 1 && after[0].money === annBefore + 500 && after[1].money === paid + 500 && !after[0].left && !after[1].left, { after, annBefore, paid });
    const apart = await ann.evaluate(() => {
      const { G } = window as any;
      return { avatars: G.coop.avatars.size, guest: G.coop.guest };
    });
    check("one who has left the place is gone from it", apart.avatars === 0 && !apart.guest, apart);
  });

  await part("scene", async () => {
    await Promise.all([inTown(ann, "Oxbay_town", "reload1"), inTown(ben, "Oxbay_tavern", "reload1")]);
    await ann.evaluate(() => {
      const { G } = window as any;
      G.session.vm.call("DoQuestReloadToLocation", ["Oxbay_shipyard", "reload", "reload1", ""]);
    });
    const asked = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const ok = await until(() => G.coop.invitation, 5000);
      const notice = G.coop.notice;
      const still = G.location.id;
      G.coop.join();
      const came = await until(() => !G.loading && G.location.id.toLowerCase() === "oxbay_shipyard", 20000);
      return { ok, notice, still, came };
    });
    check("a story scene elsewhere asks before it takes anyone along", asked.ok && /Y: join/.test(asked.notice) && asked.still.toLowerCase() === "oxbay_tavern" && asked.came, asked);
    const talk = await Promise.all([ann, ben].map((p) => p.evaluate(async () => {
      const { G, until, wait } = window as any;
      await until(() => !G.loading && G.location.id.toLowerCase() === "oxbay_shipyard" && G.coop.avatars.size === 1, 20000);
      return { guest: G.coop.guest, people: G.people.map((x: any) => x.def.id), at: G.location.id };
    })));
    const [guest, owner] = talk[0].guest ? [ann, ben] : [ben, ann];
    const spoke = await guest.evaluate(async () => {
      const { G, until } = window as any;
      const p = G.people.find((x: any) => G.canTalkTo(x));
      if (!p) return { nobody: true };
      G.nearbyPerson = p;
      void G.interact();
      const ok = await until(() => G.status.dialog, 6000);
      return { ok, guest: G.coop.guest, text: G.status.dialog?.text.slice(0, 60) };
    });
    await owner.waitForTimeout(600);
    const refused = await owner.evaluate(async () => {
      const { G, until, wait } = window as any;
      const was = G.coop.guest;
      const p = G.people.find((x: any) => G.canTalkTo(x));
      G.nearbyPerson = p;
      await G.interact();
      return { was, dialog: !!G.status.dialog, message: G.status.message };
    });
    check("a guest who talks to someone takes the place over", !!(spoke as any).ok && spoke.guest === false, { talk, spoke });
    check("and nobody else is spoken to meanwhile", refused.was === true && !refused.dialog, refused);
    await guest.evaluate(() => (window as any).G.closeDialog());
  });

  await part("leave", async () => {
    await ben.evaluate(() => (window as any).T.leave());
    const alone = await ann.evaluate(async () => {
      const { G, until } = window as any;
      const ok = await until(() => !G.coop.company && !G.coop.guest && G.coop.avatars.size === 0, 4000);
      return { ok, people: G.people.length };
    });
    check("when the other leaves, the game goes on alone", alone.ok, alone);
  });
  check("no errors", errors.length === 0, errors.slice(0, 6));
} catch (e) {
  check("the test runs to its end", false, e instanceof Error ? e.message : String(e));
}
await finish();

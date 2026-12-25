import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Two players in one lobby, each in a browser of their own, on a lobby server of the test's own that only this computer
 * can reach. Pass --show to watch, and names of parts to run only those. --stay leaves the two windows open afterwards,
 * to play on in: `npm run test:together -- storm --stay` puts both in a storm.
 */
const args = process.argv.slice(2);
const stay = args.includes("--stay");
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
  headless: !stay && !args.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=820,560", `--window-position=${i * 830},40`],
})));

async function player(i: number, name: string): Promise<Page> {
  const page = await browsers[i].newPage({ viewport: { width: 800, height: 450 } });
  if (stay) await page.addInitScript("window.__name = (f) => f"); // the real mouse, for whoever plays on
  else await fakePointerLock(page);
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => (m.type() === "error" || /script error/i.test(m.text())) && !/Failed to load resource/.test(m.text()) && errors.push(`${name}: ${m.text().slice(0, 300)}`));
  await page.addInitScript((n) => localStorage.setItem("potc.player", n), name);
  await page.goto(`http://localhost:${PORT}/?together`);
  await page.waitForFunction(() => (window as any).potcTogether?.link.open, undefined, { timeout: 180000 });
  await page.evaluate("globalThis.__name = (f) => f; globalThis.G = potc; globalThis.T = potcTogether; globalThis.wait = (ms) => new Promise((r) => setTimeout(r, ms)); globalThis.until = async (test, ms = 8000) => { const t = performance.now(); while (performance.now() - t < ms) { if (test()) return true; await wait(40); } return false; }");
  return page;
}

const finish = async () => {
  if (stay) {
    console.log(failures ? `${failures} failed` : "all passed", "- close both windows to end");
    await Promise.all(browsers.map((b) => new Promise<void>((gone) => (b.isConnected() ? b.on("disconnected", () => gone()) : gone()))));
  }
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
    const start = await ann.evaluate(async () => {
      const { G, T, until, wait } = window as any;
      T.create("Test crew"); // from the main menu: a new game
      await until(() => G.coop && !T.busy && !G.loading, 60000);
      await wait(1500);
      const { player } = G.session;
      const open = G.location.reloads.map((r: any) => r.name);
      return { at: G.location.id, dialog: !!G.status.dialog, blade: player.get("equip.blade"), gun: player.get("equip.gun"), glass: player.get("Items.Spyglass1"), money: player.get("money"), hull: player.get("Ship.HP"), errands: ["Tut_BuySpyGlass", "Tut_RepairShip"].map((q) => !!player.path(`quest.${q}`, false)), start: !!player.path("quest.Tut_start", false), open };
    });
    check("a new lobby begins on Oxbay's dock, past the tutorial", start.at.toLowerCase() === "oxbay_port" && !start.dialog && !start.start && start.blade === "blade1" && !!start.gun && String(start.money) === "2000" && start.errands.every(Boolean), start);
    await ann.screenshot({ path: `${out}/together-dock.png` });
    await ann.evaluate(async () => {
      const { G } = window as any;
      G.shops.outfitPlayer(true);
      G.session.player.path("quest", false)?.children.delete("story_leavingoxbay");
      await G.enter("Oxbay_town", "reload", "reload1");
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

  await part("mouse", async () => {
    const seen = await ann.evaluate(async () => {
      const { G, wait, until } = window as any;
      const overlay = document.querySelector<HTMLElement>("#overlay")!;
      const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
      const esc = () => dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", cancelable: true }));
      const menu = () => !!G.shops.ui.open;
      canvas.requestPointerLock();
      await until(() => document.pointerLockElement === canvas);
      await wait(600);
      document.exitPointerLock(); // as the browser does for Esc or another window
      const freed = await until(() => !overlay.hidden, 2000);
      await wait(400);
      const quiet = !menu();
      overlay.click();
      const back = await until(() => document.pointerLockElement === canvas, 4000);
      await wait(600);
      document.exitPointerLock();
      await until(() => !overlay.hidden, 2000);
      await wait(400);
      esc();
      const opened = await until(menu, 4000);
      const uncovered = await until(() => overlay.hidden, 2000);
      G.shopCommand(G.shops.ui.current, "deactivate");
      const closed = await until(() => !menu(), 4000);
      return { freed, quiet, back, opened, uncovered, closed };
    });
    check("losing the mouse in a lobby opens no menu, a click takes it back, a second Esc is the menu", Object.values(seen).every(Boolean), seen);
  });

  /** What each game shows of the sky and the sea at the same moment. */
  const skies = () => Promise.all([ann, ben].map((p) => p.evaluate(() => {
    const { G } = window as any;
    const at = [0, 40, 90].map((x) => G.sea.waves.sample(x, x * 2).y);
    return { behind: G.coop.link.clock - G.time.value, clock: performance.timeOrigin + performance.now() - G.time.value * 1000, id: G.skies.num, minutes: G.minutes, storm: G.stormy, fog: G.weather.fogColor, base: G.windBase, light: G.lightingName, harmonics: G.sea.waves.harmonics.length, waves: at };
  })));
  const sameSkies = async (name: string) => {
    await ann.waitForTimeout(1500);
    const [a, b] = await skies();
    const same = a.id === b.id && Math.abs(a.minutes - b.minutes) <= 30 && a.storm === b.storm && a.light === b.light && JSON.stringify([a.fog, a.base]) === JSON.stringify([b.fog, b.base]);
    check(name, same && Math.abs(a.clock - b.clock) < 60, { apartMs: Math.round(a.clock - b.clock), a, b });
  };

  await part("weather", async () => {
    await sameSkies("the same weather, wind and waves for both in town");
    // Each comes with a sky of their own in mind: whoever is first brings it.
    for (const [p, w] of [[ann, 2], [ben, 5]] as const) await p.evaluate((n) => (window as any).G.session.vm.globals.set("inextweathernum", n), w);
    await Promise.all([ann, ben].map((p) => inTown(p, "Oxbay_port", "reload1")));
    await sameSkies("the same for two who come in together with different weather");
    await Promise.all([ann, ben].map((p, i) => p.screenshot({ path: `${out}/together-skies-${i}.png` })));
    await Promise.all([ann, ben].map((p) => inTown(p, "Oxbay_town", "reload1")));
    await ann.waitForTimeout(1500);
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
    await ann.evaluate(() => (window as any).G.groups.restore()); // the town stays alarmed for half a minute, which is not for the next parts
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

  await part("table", async () => {
    await inTown(ann, "Oxbay_tavern", "reload1");
    await inTown(ben, "Oxbay_tavern", "reload1");
    await Promise.all([ann, ben].map((p) => p.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.avatars.size === 1, 10000); })));
    await ann.evaluate(() => {
      const { G } = window as any;
      const taken = (l: any) => G.people.some((p: any) => Math.hypot(p.pos.x - l.matrix[12], p.pos.z - l.matrix[14]) < 0.5);
      const seat = G.locators.find((l: any) => l.groupName.toLowerCase() === "sit" && !taken(l));
      const { vm, player } = G.session;
      vm.call("LAi_SetActorType", [player]);
      vm.call("LAi_ActorSetSitMode", [player]);
      vm.call("ChangeCharacterAddressGroup", [player, "Oxbay_tavern", seat.groupName, seat.name]);
      G.status.dialog = { text: "Sit down, both of you.", links: [], speaker: "Barman", head: "" };
    });
    const sat = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const ok = await until(() => G.coop.seated, 5000);
      await wait(900);
      const [a] = G.coop.avatars.values();
      return { ok, alarm: G.groups.alarmActive, talk: G.status.dialog?.text, clip: G.character.animator.actionName, friend: a.character.animator.actionName, apart: Math.hypot(a.pos.x - G.player.pos.x, a.pos.z - G.player.pos.z), heard: document.querySelector("#together-heard")?.textContent };
    });
    await ben.screenshot({ path: `${out}/together-table.png` });
    check("a scene that seats one seats the friend in the room, who reads what is said", sat.ok && /^sit/i.test(sat.clip) && /^sit/i.test(sat.friend) && sat.apart > 0.4 && sat.apart < 4 && sat.heard === "Barman: Sit down, both of you.", sat);
    const up = await ann.evaluate(async () => {
      const { G, wait } = window as any;
      G.status.dialog = null;
      G.session.vm.call("LAi_SetPlayerType", [G.session.player]);
      await wait(600);
      return G.seat;
    });
    const stood = await ben.evaluate(async () => { const { G, until } = window as any; return await until(() => !G.coop.seated, 4000); });
    check("and both get up again", !up && stood, { up, stood });
    // In hiding: no chair there, so side by side.
    await inTown(ann, "Oxbay_shipyard", "reload1");
    await inTown(ben, "Oxbay_shipyard", "reload1");
    await Promise.all([ann, ben].map((p) => p.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.avatars.size === 1, 10000); })));
    await ann.evaluate(() => {
      const { G } = window as any;
      const { vm, player } = G.session;
      vm.call("LAi_SetActorType", [player]);
      vm.call("LAi_ActorSetSitMode", [player]);
      vm.call("ChangeCharacterAddress", [player, "Oxbay_shipyard", "goto9"]);
    });
    const hid = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const ok = await until(() => G.coop.seated, 5000);
      await wait(900);
      const [a] = G.coop.avatars.values();
      return { ok, clip: G.character.animator.actionName, apart: Math.hypot(a.pos.x - G.player.pos.x, a.pos.z - G.player.pos.z), dy: Math.abs(a.pos.y - G.player.pos.y) };
    });
    await ben.screenshot({ path: `${out}/together-hiding.png` });
    check("hiding in the shipyard they hide side by side", hid.ok && /^sit/i.test(hid.clip) && hid.apart > 0.4 && hid.apart < 1.5, hid);
    await ann.evaluate(() => { const { G } = window as any; G.session.vm.call("LAi_SetPlayerType", [G.session.player]); });
  });

  await part("map", async () => {
    await ann.evaluate(async () => {
      const { G } = window as any;
      await G.enterMap({ x: 0, z: 0, yaw: 0.6 });
    });
    await ben.evaluate(async () => {
      const { G } = window as any;
      await G.enterMap({ x: 900, z: 500, yaw: 2 });
    });
    const seen = await Promise.all([ann, ben].map((p) => p.evaluate(async () => {
      const { G, until, wait } = window as any;
      const ok = await until(() => G.coop.chart.mates.size === 1, 5000);
      await wait(800);
      const [m] = G.coop.chart.mates.values();
      return { ok, at: m && [m.ship.x, m.ship.z], me: [G.mapShip.x, G.mapShip.z], sails: m && m.view.sails[0].toArray().map((v: number) => +v.toFixed(2)), labels: G.coop.chart.labels().map((l: any) => l.text) };
    })));
    const off = Math.hypot(seen[0].at[0] - seen[1].me[0], seen[0].at[1] - seen[1].me[1]);
    check("the others' ships are on the world map, sails in their colours", seen[0].ok && seen[1].ok && off < 1.5 && seen[0].sails[2] >= 0.8 && seen[1].sails[0] >= 0.8 && seen[0].labels[0] === "Ben", { seen, off });
    await ann.screenshot({ path: `${out}/together-map.png` });
  });

  await part("storm", async () => {
    // A storm on the world map catches Ann; Ben, near her, sails in after her.
    await Promise.all([ann, ben].map((p, i) => p.evaluate(async (i) => { const { G } = window as any; if (!G.mapShip) await G.enterMap({ x: i * 900, z: i * 500, yaw: 0.6 }); }, i)));
    const caught = await ann.evaluate(async () => {
      const { G, until } = window as any;
      G.stormGenerator.update = () => null; // only this one
      G.mapShip.goForward = false;
      G.mapShip.speed = 0;
      await G.addMapStorm({ x: G.mapShip.x + 60, z: G.mapShip.z, dirX: -1, dirZ: 0, speed: 12, life: 60 });
      const ok = await until(() => G.helm && !G.loading, 25000);
      return { ok, storm: G.stormy, lock: G.stormLock, prompt: G.status.prompt, rain: !!G.rain, lightning: !!G.lightning };
    });
    check("a storm on the map catches a ship, and holds her", caught.ok && caught.storm && caught.lock > 40 && caught.rain && caught.lightning, caught);
    const joined = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      G.stormGenerator.update = () => null;
      const there = await until(() => /^sea:/.test(G.coop.link.others[0].place) && G.coop.link.others[0].chart, 5000);
      const { chart } = G.coop.link.others[0];
      G.mapShip.x = chart.x + 5; G.mapShip.z = chart.z + 5; G.mapShip.goForward = false; G.mapShip.speed = 0;
      await wait(1500);
      const { prompt } = G.status;
      void G.interact();
      const ok = await until(() => G.helm && !G.loading && G.enemies.length === 1, 25000);
      return { there, prompt, ok, storm: G.stormy, lock: G.stormLock, rain: !!G.rain, lightning: !!G.lightning, guest: G.coop.guest, same: G.coop.place === G.coop.link.others[0].place };
    });
    check("a friend who sails in after her is in the same storm", joined.ok && joined.same && joined.guest && joined.storm && joined.lock > 40 && joined.rain && joined.lightning, joined);
    // Side by side, to have both in sight.
    const berth = await ann.evaluate(() => {
      const { helm } = (window as any).G;
      return { x: helm.x + Math.cos(helm.yaw) * 25, z: helm.z - Math.sin(helm.yaw) * 25, yaw: helm.yaw };
    });
    await ben.evaluate((at) => {
      const { G } = window as any;
      Object.assign(G.helm, at, { speed: 0, rotate: 0 });
      G.seaYaw = at.yaw;
    }, berth);
    await ann.waitForTimeout(1500);
    const gaps = await Promise.all([ann, ben].map((p) => p.evaluate(() => {
      const { G } = window as any;
      const friend = G.enemies.find((e: any) => e.friend).war.helm;
      return Math.hypot(friend.x - G.helm.x, friend.z - G.helm.z);
    })));
    check("they ride it side by side, as near in either game", gaps.every((g) => g > 15 && g < 35) && Math.abs(gaps[0] - gaps[1]) < 3, gaps);
    await sameSkies("the storm has the same sky, wind and waves for both");
    const [seas] = await skies();
    check("and its waves are high", Math.max(...seas.waves) - Math.min(...seas.waves) > 0.3 && seas.storm, seas);
    // Seven seconds of it: the bolts each sees, and what it does to the ships.
    const weathered = await Promise.all([ann, ben].map((p) => p.evaluate(async () => {
      const { G } = window as any;
      const hp = G.flagship.hp;
      const sp = G.flagship.sp;
      const bolts: Record<number, [number, number]> = {};
      const begun = performance.now();
      while (performance.now() - begun < 7000) {
        await new Promise(requestAnimationFrame);
        const s = G.lightning;
        if (!s || s.slot < 0 || s.slot in bolts || s.life <= 0) continue;
        const { x, y } = s.bolt.material.map.offset;
        bolts[s.slot] = [Math.round((x + y * 10) * 1000), Math.atan2(s.bolt.position.x - G.camera.position.x, s.bolt.position.z - G.camera.position.z)];
      }
      return { bolts, hp: [hp, G.flagship.hp], sp: [sp, G.flagship.sp] };
    })));
    const [a, b] = weathered;
    const both = Object.keys(a.bolts).filter((slot) => slot in b.bolts).map(Number);
    const unlike = both.filter((slot) => a.bolts[slot][0] !== b.bolts[slot][0] || Math.abs(Math.sin(a.bolts[slot][1] - b.bolts[slot][1])) > 0.1);
    check("both see the same bolts", both.length >= 5 && !unlike.length && Math.abs(Object.keys(a.bolts).length - Object.keys(b.bolts).length) <= 1, { both: both.length, unlike, a: a.bolts, b: b.bolts });
    check("it wears both ships down", weathered.every((w) => w.hp[1] < w.hp[0] && w.hp[1] > 0), weathered.map(({ hp, sp }) => ({ hp, sp })));
    await ann.waitForTimeout(500);
    const hulls = await Promise.all([ann, ben].map((p) => p.evaluate(() => { const { G } = window as any; return { mine: G.flagship.hp, friends: G.enemies.find((e: any) => e.friend)?.war.hp }; })));
    check("and each knows how the other's ship is", Math.abs(hulls[0].mine - hulls[1].friends) < 10 && Math.abs(hulls[1].mine - hulls[0].friends) < 10, hulls);
    await Promise.all([ann, ben].map((p, i) => p.screenshot({ path: `${out}/together-storm-${i}.png` })));
    if (stay) return;
    // It lets go after a minute: that wait is cut short here.
    const left = await Promise.all([ann, ben].map((p) => p.evaluate(async () => {
      const { G, until } = window as any;
      await G.openWorldMap();
      const held = !G.mapShip && !!G.helm;
      G.stormLock = 0.2;
      const free = await until(() => G.stormLock === 0, 3000);
      await G.openWorldMap();
      return { held, free, map: !!G.mapShip, storm: G.stormy };
    })));
    check("there is no way out until it lets go, and then both sail on", left.every((o) => o.held && o.free && o.map && !o.storm), left);
  });
  await part("sea", async () => {
    // Ann meets a ship; Ben sees the battle on the map and joins it.
    await ann.evaluate(async () => {
      const { G, until } = window as any;
      const type = G.shops.randomShip();
      await G.enterSea(null, "", { x: 0, z: 0, yaw: 0, originX: G.mapShip.x, originZ: G.mapShip.z }, [{ type, x: 260, z: 60, sails: "parus_pirate.tga" }]);
      for (const e of G.enemies) e.hostile = true;
      await until(() => G.coop.inBattle || G.inBattle, 2000);
    });
    const map = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const at = G.coop.link.others[0];
      const battle = await until(() => G.coop.link.others[0].battle && G.coop.link.others[0].chart, 5000);
      const { chart } = G.coop.link.others[0];
      G.mapShip.x = chart.x + 5; G.mapShip.z = chart.z + 5; G.mapShip.goForward = false; G.mapShip.speed = 0;
      await wait(4000);
      return { battle, chart, prompt: G.status.prompt, place: G.coop.link.others[0].place, labels: G.coop.chart.labels().map((l: any) => l.text) };
    });
    await ben.screenshot({ path: `${out}/together-map-battle.png` });
    check("a friend's battle shows on the map and can be joined", map.battle && /Join Ann's battle/.test(map.prompt) && /in battle/.test(map.labels[0]), map);
    const joined = await ben.evaluate(async () => {
      const { G, until } = window as any;
      void G.interact();
      const ok = await until(() => G.helm && !G.loading && G.enemies.length === 2, 25000);
      return { ok, place: G.coop.place, guest: G.coop.guest, me: { x: G.helm?.x, z: G.helm?.z }, ships: G.enemies.map((e: any) => [e.key, e.by, !!e.friend, e.hostile, Math.round(e.war.helm.x), Math.round(e.war.helm.z)]) };
    });
    await ann.evaluate(async () => { const { G, until } = window as any; await until(() => G.enemies.length === 2, 8000); });
    await sameSkies("the same sea under both ships");
    const both = await Promise.all([ann, ben].map((p) => p.evaluate(() => {
      const { G } = window as any;
      return { mine: [G.helm.x, G.helm.z], friend: G.enemies.filter((e: any) => e.friend).map((e: any) => [e.war.helm.x, e.war.helm.z])[0], foe: G.enemies.filter((e: any) => !e.friend).map((e: any) => [e.war.helm.x, e.war.helm.z, e.war.hp])[0] };
    })));
    const apart = (a?: number[], b?: number[]) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : NaN);
    const gaps = [apart(both[0].mine, both[1].friend), apart(both[1].mine, both[0].friend), apart(both[0].foe, both[1].foe)];
    check("both are in the same waters with the same enemy", joined.ok && joined.guest && gaps.every((g) => g < 8), { joined, both, gaps });
    await ben.evaluate(async () => { const { G, wait } = window as any; const f = G.enemies.find((e: any) => e.friend); G.seaYaw = Math.atan2(f.war.helm.x - G.helm.x, f.war.helm.z - G.helm.z); await wait(400); });
    await ben.screenshot({ path: `${out}/together-sea.png` });
    const shot = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const e = G.enemies.find((x: any) => !x.friend);
      const hp = e.war.hp;
      const charge = G.flagship.charge;
      const hit = { hull: 0 };
      for (let i = 0; i < 6; i++) hit.hull += e.war.hit(G.flagship.gun, charge).damage;
      const side = G.flagship.gunCount(1) ? 1 : -1;
      G.launch(G.flagship.fire(side, 100));
      (window as any).foeKey = e.key;
      return { key: e.key, hp, hull: hit.hull, sinking: e.war.sinking };
    });
    const felt = await ann.evaluate(async (s) => {
      const { G, until } = window as any;
      const shown = await until(() => G.shots.some((x: any) => x.shown), 3000);
      const e = G.enemies.find((x: any) => x.key === s.key);
      return { shown, hp: e?.war.hp, lost: await until(() => G.enemies.find((x: any) => x.key === s.key)?.war.hp < s.hp - s.hull * 0.6, 3000) };
    }, shot);
    check("a guest's guns hurt the enemy in both games, and their balls are seen", felt.shown && felt.lost, { shot, felt });
  });

  await part("board", async () => {
    await ann.evaluate(async () => {
      const { G, until } = window as any;
      const e = G.enemies.find((x: any) => !x.friend);
      e.war.hp = Math.max(e.war.hp, 200);
      e.captain.set("Ship.Crew.Quantity", 12);
      void G.startBoarding(e, true);
      await until(() => G.boarding && !G.loading && G.people.length, 25000);
    });
    const marked = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const ok = await until(() => G.enemies.some((e: any) => e.boarded), 5000);
      const e = G.enemies.find((x: any) => x.boarded);
      if (!e) return { ok };
      void G.startBoarding(e, true);
      const aboard = await until(() => G.boarding && !G.loading && G.people.some((p: any) => p.side === 2 || p.def.locator.startsWith("aloc")), 25000);
      await until(() => G.coop.avatars.size === 1, 8000);
      await wait(1000);
      return { ok, aboard, place: G.coop.place, guest: G.coop.guest, people: G.people.map((p: any) => G.coop.keyOf(p)).sort(), friends: G.coop.avatars.size };
    });
    await ben.screenshot({ path: `${out}/together-deck.png` });
    const host = await ann.evaluate(() => {
      const { G } = window as any;
      return { place: G.coop.place, people: G.people.map((p: any) => G.coop.keyOf(p)).sort(), friends: G.coop.avatars.size };
    });
    check("a friend boards the same ship, and fights the same people", !!marked.ok && !!marked.aboard && marked.guest === true && marked.place === host.place && JSON.stringify(marked.people) === JSON.stringify(host.people) && marked.friends === 1 && host.friends === 1, { marked, host });
    const won = await ann.evaluate(async () => {
      const { G, until, wait } = window as any;
      for (let round = 0; round < 6; round++) {
        for (const p of G.people) if (p.def.locator.startsWith("aloc") && !p.dead) G.killPerson(p);
        const ok = await until(() => G.boarding?.canLeave, 12000);
        if (!ok) return { stuck: round };
        void G.interact();
        await wait(500);
        await until(() => !G.loading, 20000);
        if (!G.boarding) return { decks: round + 1, ransack: G.ransacking };
      }
      return { decks: -1 };
    });
    const back = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const ok = await until(() => G.helm && !G.loading && !G.boarding, 25000);
      return { ok, place: G.coop.place };
    });
    check("won by either, both go on from there", !!(won as any).decks && back.ok, { won, back });
  });

  await part("sunk", async () => {
    const lost = await ben.evaluate(async () => {
      const { G, until } = window as any;
      if (!G.helm) return { nosea: true };
      G.flagship.sinking = true;
      await until(() => G.shipLost > 0, 3000);
      G.shipLost = 0.1;
      const ok = await until(() => !G.helm && !G.loading && G.mesh, 30000);
      return { ok, over: G.over, at: G.location?.id, ship: G.shops.playerClass()?.model };
    });
    check("whose ship sinks comes ashore with a small one", !!(lost as any).ok && !(lost as any).over, lost);
  });

  await part("away", async () => {
    await inTown(ann, "Oxbay_town", "reload1");
    await inTown(ben, "Oxbay_town", "reload1");
    const hide = (page: Page, hidden: boolean) => page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    const before = await ben.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.guest && G.coop.avatars.size === 1 && G.people.length > 4, 10000); return G.coop.guest; });
    await hide(ann, true);
    const during = await ben.evaluate(async () => { const { G, until } = window as any; return { runs: await until(() => !G.coop.guest, 4000), people: G.people.length }; });
    await hide(ann, false);
    const after = await ann.evaluate(async () => { const { G, until } = window as any; return { back: await until(() => G.coop.guest && G.coop.avatars.size === 1, 6000), people: G.people.length }; });
    check("when a page is hidden the other runs the place, until and after it is back", before && during.runs && after.back && Math.abs(after.people - during.people) <= 1, { before, during, after });
  });

  await part("captain", async () => {
    const back = await ben.evaluate(async () => {
      const { G, T, until } = window as any;
      G.session.player.set("Money", 4321).set("Items.blade2", 1);
      T.leave();
      const alone = !G.coop;
      await until(() => !T.link.lobby && T.link.lobbies.length === 1, 4000);
      await T.show();
      const offered = !!document.querySelector('#together input[name="bring"]');
      T.joinLobby(T.link.lobbies[0].id);
      await until(() => G.coop && !T.busy && !G.loading, 60000);
      T.hide();
      return { alone, offered, money: Number(G.session.player.get("Money")), blade: G.session.player.get("Items.blade2"), at: G.location?.id };
    });
    check("a captain comes back to the lobby with what they had", back.alone && back.offered && back.money === 4321 && Number(back.blade) === 1, back);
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

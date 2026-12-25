import { AsyncLocalStorage } from "node:async_hooks";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Side quests played from the first word to the last, the way a player does: walk up to someone, pick answers, go
 * through to the next place, and wait for whatever the scenes do by themselves. Nothing is completed by hand. What is
 * given beforehand is what a player would have by then (money, games won), and says so.
 *
 * usage: npx tsx tools/side-quest-play-test.ts [girl|duel|trade|escort|lost|church|lucas|hitman|animists|artois|nigel|church-bad|lucas-refused|lucas-killed|ogario] [--show]
 */
const args = process.argv.slice(2);
const show = args.includes("--show");
const only = args.find((a) => !a.startsWith("--"));
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"] : ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl"],
});

/** Quests are played three at a time, each in its own page; what one has to say is printed when it is done. */
const LANES = show ? 1 : 3;
const now = new AsyncLocalStorage<{ lines: string[]; failures: number }>();
let failures = 0;
const say = (line: string) => void now.getStore()!.lines.push(line);
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) now.getStore()!.failures++;
  say(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
};

/** A new game in its own page, with the helpers a player's hands would be. */
const quests: (() => Promise<void>)[] = [];
function play(name: string, quest: (p: Hands) => Promise<void>): void {
  if (only && only !== name) return;
  const report = { lines: [`-- ${name}`], failures: 0 };
  quests.push(() =>
    now.run(report, async () => {
      const h = await hands();
      try {
        await quest(h);
      } catch (e) {
        check(`${name} goes on to the end`, false, String(e).split("\n")[0]);
      }
      check(`${name}: no script errors`, h.errors.length === 0, h.errors.slice(0, 4));
      if (report.failures) for (const l of await h.said()) say(`      ${l}`);
      await h.page.close();
      failures += report.failures;
      console.log(report.lines.join("\n"));
    }),
  );
}

async function hands() {
  const page = await browser.newPage({ viewport: show ? { width: 1280, height: 720 } : { width: 640, height: 400 } });
  await fakePointerLock(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "warning" && /ScriptError|not a function|undefined/.test(m.text())) errors.push(m.text().slice(0, 240));
  });
  await page.goto("http://127.0.0.1:5180/");
  await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
  await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
  await page.evaluate("globalThis.__name = (f) => f"); // tsx names inner functions through this
  await page.evaluate((show) => {
    const w = window as any;
    const g = w.potc;
    g.shops.ui.close();
    if (!show) g.renderer.render = () => {}; // the story is what is looked at, and drawing is most of a hidden frame
    w.said = []; // every line heard: who, and the answer picked
    /** Lets the game run this long, or until it is so. */
    w.pass = async (seconds: number, until?: () => boolean) => {
      for (let t = 0; t < seconds; t += 0.05) {
        if (until?.()) return true;
        if (show) await new Promise((r) => setTimeout(r, 50));
        else {
          g.frame(0.05);
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      return !!until?.();
    };
    w.busy = () => !!(g.loading || g.fade || g.talkStarting);
    /** Hears a conversation out, picking the answers that lead where the player wants, else the first. */
    w.converse = async (want: string[]) => {
      const went: string[] = [];
      for (let turn = 0; turn < 40 && g.status.dialog; turn++) {
        const links = g.status.dialog.links as { text: string; go: string }[];
        const lower = links.map((l) => String(l.go).toLowerCase());
        let pick = lower.findIndex((go) => want.includes(go));
        if (pick < 0) pick = 0;
        w.said.push(`${g.speaker?.sheet?.get("id") ?? "himself"}: ${String(g.status.dialog.text).replace(/\s+/g, " ").slice(0, 70)} > ${lower[pick]}`);
        went.push(lower[pick]);
        if (show) await new Promise((r) => setTimeout(r, 1500));
        g.chooseAnswer(pick);
        await w.pass(0.1);
      }
      return went;
    };
  }, show);

  const at = () => page.evaluate(() => ({ place: (window as any).potc.location?.id ?? "", type: String((window as any).potc.session.player.get("chr_ai.type") ?? "") }));
  return {
    page,
    errors,
    at,
    /** Through a door, or by ship and door: to this place. */
    go: async (place: string, group = "reload", locator = "reload1") => {
      await page.evaluate(([p, gr, l]) => (window as any).potc.enter(p, gr, l), [place, group, locator] as const);
      await page.evaluate(() => (window as any).pass(20, () => !(window as any).busy()));
    },
    /** Out on an island's sea. Whatever is there stays its distance: what happens is the scripts' to say. */
    sail: async (island: string) => {
      await page.evaluate((i) => void (window as any).potc.enterSea(i, "reload_1"), island);
      await page.evaluate(() => (window as any).pass(20, () => !(window as any).busy()));
    },
    /** These captains' ships go down, by whoever's guns. */
    sunk: (...ids: string[]) =>
      page.evaluate(async (ids) => {
        const w = window as any;
        const here = w.potc.enemies.filter((e: any) => ids.some((id) => id.toLowerCase() === String(e.captain.get("id")).toLowerCase()));
        for (const e of here) e.war.sinking = true;
        await w.pass(1);
        return here.length;
      }, ids),
    /** Up to someone, says hello, and picks these answers. */
    talk: (id: string, want: string[]) =>
      page.evaluate(
        async ([id, want]) => {
          const w = window as any;
          const g = w.potc;
          const lc = (s: unknown) => String(s ?? "").toLowerCase();
          const who = g.people.find((p: any) => lc(p.sheet?.get("id")) === lc(id) && !p.dead);
          if (!who) return `${id} is not here`;
          // Not while a scene still has the player (getting up from the table after a drink).
          const free = () => !w.busy() && !g.status.dialog && lc(g.session.player.get("chr_ai.type")) !== "actor" && !g.orders.has(g.session.player);
          if (!(await w.pass(30, free))) return "the player is not free";
          await w.pass(1);
          if (!g.canTalkTo(who)) return `${id} cannot be talked to`;
          // Within reach, on the side the player comes from: whoever comes in by the door next has some way to walk.
          const me = g.player.pos;
          const off = Math.hypot(me.x - who.pos.x, me.z - who.pos.z);
          if (off > 2) {
            me.x = who.pos.x + ((me.x - who.pos.x) / off) * 1.8;
            me.z = who.pos.z + ((me.z - who.pos.z) / off) * 1.8;
            me.y = who.pos.y;
          }
          await g.talk(who);
          await w.pass(1, () => !!g.status.dialog);
          return w.converse(want);
        },
        [id, want] as const,
      ) as Promise<string[] | string>,
    /** Waits for someone to come and talk, and picks these answers. */
    spokenTo: (seconds: number, want: string[]) =>
      page.evaluate(
        async ([seconds, want]) => {
          const w = window as any;
          const g = w.potc;
          if (!(await w.pass(seconds, () => !!g.status.dialog))) return null;
          const by = g.speaker?.sheet?.get("id") ?? "";
          const off = g.speaker ? Math.round(Math.hypot(g.speaker.pos.x - g.player.pos.x, g.speaker.pos.z - g.player.pos.z) * 10) / 10 : 0;
          return { by, off, went: await w.converse(want), place: g.location?.id };
        },
        [seconds, want] as const,
      ) as Promise<{ by: string; off: number; went: string[]; place: string } | null>,
    /** Relations as a player would have made them by now. */
    friends: (...nations: string[]) =>
      page.evaluate((names) => {
        const { vm } = (window as any).potc.session;
        for (const n of names) vm.entry("SetNationRelation2MainCharacter", [vm.defines.get(n), vm.defines.get("relation_friend")]);
      }, nations),
    /**
     * The last blow lands on him: his health goes, and the game does the rest, or gives it back if a script made him
     * immortal. The fights themselves are the boarding and battle tests' business. Says whether he was fighting.
     */
    fell: (id: string) =>
      page.evaluate(async (id) => {
        const w = window as any;
        const g = w.potc;
        const him = g.people.find((x: any) => String(x.sheet?.get("id")).toLowerCase() === id.toLowerCase() && !x.dead);
        if (!him) return `${id} is not here`;
        const kind = g.orders.get(him.sheet)?.kind ?? "";
        const fights = him.hostile || kind === "attack";
        him.fighter.hp = 0;
        await w.pass(0.5);
        return him.dead ? (fights ? "fought" : "did not fight") : "did not fall";
      }, id),
    /** Hurt to this much health, by whoever's blade. */
    wounded: (id: string, hp: number) =>
      page.evaluate(async ([id, hp]) => {
        const w = window as any;
        const him = w.potc.people.find((x: any) => String(x.sheet?.get("id")).toLowerCase() === String(id).toLowerCase() && !x.dead);
        if (him) him.fighter.hp = hp;
        await w.pass(0.5);
      }, [id, hp] as const),
    nation: (name: string) =>
      page.evaluate((n) => {
        const { vm } = (window as any).potc.session;
        const r = Number(vm.call("GetNationRelation2MainCharacter", [vm.defines.get(n)]));
        return ["friend", "neutral", "enemy"].find((x) => Number(vm.defines.get(`relation_${x}`)) === r) ?? String(r);
      }, name),
    wait: (seconds: number) => page.evaluate((s) => (window as any).pass(s), seconds),
    /** The player's own sheet, or anyone's. */
    get: (path: string, id = "") => page.evaluate(([p, who]) => String((who ? (window as any).potc.session.characterAt((window as any).potc.session.indexOf(who)) : (window as any).potc.session.player).get(p) ?? ""), [path, id] as const),
    set: (path: string, value: string | number) => page.evaluate(([p, v]) => void (window as any).potc.session.player.set(p, v), [path, value] as const),
    /** Is the page of the logbook open, and is it closed? */
    book: (title: string) =>
      page.evaluate((t) => {
        const q = (window as any).potc.session.player.path("questinfo", false)?.path(t, false) ?? (window as any).potc.session.player.path("QuestInfo", false)?.path(t, false);
        return q ? { complete: Number(q.get("Complete") || 0) } : null;
      }, title),
    said: () => page.evaluate(() => (window as any).said as string[]),
  };
}

type Hands = Awaited<ReturnType<typeof hands>>;

/** In Redmond's tavern, until a card player stakes his sister. */
async function stakes(p: Hands): Promise<void> {
  // Given: a gambler's record and purse.
  await p.set("quest.gambling", 45);
  await p.set("money", 20000);
  await p.go("Redmond_tavern");
  const player = await p.page.evaluate(() => (window as any).potc.people.map((x: any) => x.sheet).filter((s: any) => /habitue/i.test(s?.get("Dialog.Filename") ?? "")).map((s: any) => s.get("id")));
  check("a card player sits in the tavern", player.length > 0, player);
  // Rum or dice is the toss of a coin per man and day (last_theme): given, it is dice today.
  await p.page.evaluate((ids) => {
    const { session } = (window as any).potc;
    const day = `${session.vm.globals.get("environment").get("date.day")} ${session.vm.globals.get("environment").get("date.month")}`;
    for (const id of ids) session.characterAt(session.indexOf(id)).set("quest.Meeting", day).set("quest.last_theme", 1).set("money", 500);
  }, player);
  let deal: string[] | string = [];
  for (let i = 0; i < 12 && !deal.includes("gambling_with_girl_4"); i++) {
    deal = await p.talk(player[i % player.length], ["gambling_with_girl_1", "gambling_with_girl_2", "gambling_with_girl_3", "gambling_with_girl_4", "talk_with_alchogol"]);
    if (deal.includes("talk_with_alchogol")) await p.spokenTo(10, []);
  }
  check("he stakes his sister", Array.isArray(deal) && deal.includes("gambling_with_girl_4"), deal);
}

play("girl", async (p) => {
  await p.friends("france"); // she gives up on a player at war with France, and the quest ends with that
  await stakes(p);
  const room = await p.spokenTo(30, ["speak_in_room_while_see_girl_3", "speak_in_room_while_see_girl_4", "speak_in_room_while_see_girl_5"]);
  check("upstairs he shows her", !!room && room.went.includes("speak_in_room_while_see_girl_5"), room ?? (await p.at()));
  check("the logbook opens a page", !!(await p.book("gambled_girl")));
  const story = await p.spokenTo(40, ["she_story", "she_story_7", "she_story_8", "she_story_9"]);
  check("Virginie tells her story", story?.by === "Virginie d'Espivant" && story.went.length >= 9, story ?? (await p.at()));
  await p.wait(3);
  check("she comes along", (await p.get("quest.gambling_with_girl")) === "to_FDF", await p.get("quest.gambling_with_girl"));

  await p.go("Falaise_de_fleur_tavern");
  const scene: string[] = [];
  let last: Awaited<ReturnType<typeof p.spokenTo>> = null;
  for (let i = 0; i < 12; i++) {
    const next = await p.spokenTo(20, []);
    if (!next) break;
    scene.push(`${next.by} from ${next.off} m in ${next.place}`);
    last = next;
    if (/location_03/i.test(next.place) && /virginie/i.test(next.by)) break;
  }
  check("the scene in Falaise de Fleur's tavern plays to its end in the street", !!last && /location_03/i.test(last.place) && /virginie/i.test(last.by), scene.length ? scene : await p.at());
  check("she asks to be taken home", (await p.get("quest.gambling_with_girl")) === "to_hovernor_2", await p.get("quest.gambling_with_girl"));
  const money = Number(await p.get("money"));
  await p.go("Falaise_de_fleur_townhall");
  const thanks = await p.talk("Joseph Claude le Moigne", ["quest", "virginie", "virginie_2", "virginie_3"]);
  check("the governor thanks the player", Array.isArray(thanks) && thanks.includes("virginie_3"), thanks);
  await p.wait(2);
  check("the logbook closes the page", (await p.book("gambled_girl"))?.complete === 1, await p.book("gambled_girl"));
  check("and he pays 4000", Number(await p.get("money")) === money + 4000 && (await p.get("quest.gambling_with_girl")) === "done", [money, await p.get("money"), await p.get("quest.gambling_with_girl")]);
});

play("duel", async (p) => {
  await stakes(p);
  const room = await p.spokenTo(30, ["speak_in_room_while_see_girl_6", "speak_in_room_while_see_girl_7"]);
  check("upstairs the player will not gamble for her", !!room && room.went.includes("speak_in_room_while_see_girl_7"), room);
  await p.wait(3);
  const foe = await p.page.evaluate(() => {
    const g = (window as any).potc;
    const id = g.session.player.get("quest.friend_in_tavern");
    const him = g.people.find((x: any) => x.sheet?.get("id") === id);
    return him ? { id, hostile: him.hostile, order: g.orders.get(him.sheet)?.kind } : null;
  });
  check("he draws on the player", !!foe?.hostile, foe);
  await p.page.evaluate(() => {
    const g = (window as any).potc;
    const him = g.people.find((x: any) => x.sheet?.get("id") === g.session.player.get("quest.friend_in_tavern"));
    him.fighter.hp = 0;
    g.killPerson(him); // the fight itself is the boarding and battle tests' business
  });
  const free = await p.spokenTo(30, ["she_story", "she_story_bad"]);
  check("Virginie speaks once he is dead", free?.by === "Virginie d'Espivant" && free.went.includes("she_story_bad"), free ?? (await p.at()));
  await p.wait(8);
  check("she goes her own way", (await p.get("quest.gambling_with_girl")) === "done", await p.get("quest.gambling_with_girl"));
});

play("trade", async (p) => {
  await p.friends("england", "france", "spain", "holland", "portugal");
  // A hold with room in it: the ship of a new game is full of her stores.
  await p.page.evaluate(() => {
    const { vm, player } = (window as any).potc.session;
    for (let n = 0; n < 28; n++) vm.entry("RemoveCharacterGoods", [player, n, vm.call("GetCargoGoods", [player, n])]);
  });
  await p.go("Redmond_store");
  const job = await p.talk("Thomas O'Reily", ["quest lines", "generate_quest", "exit_trade"]);
  check("O'Reily has a cargo to send", Array.isArray(job) && job.includes("exit_trade"), job);
  await p.wait(1);
  const to = Number(await p.get("quest.iTradeNation"));
  const goods = Number(await p.get("quest.iTradeGoods"));
  const quantity = Number(await p.get("quest.iQuantityGoods"));
  const pay = Number(await p.get("quest.iMoney"));
  const hold = () => p.page.evaluate((n) => { const { vm, player } = (window as any).potc.session; return Number(vm.call("GetSquadronGoods", [player, n])); }, goods);
  const loaded = await hold();
  check("the cargo is aboard", quantity > 0 && loaded >= quantity && (await p.get("quest.generate_trade_quest_progress")) === "begin", { quantity, loaded });
  // The shopkeeper of that nation, as the character tables have them.
  const buyer = await p.page.evaluate((nation) => {
    const { characters } = (window as any).potc.session;
    const who = characters.find((c: any) => /_store$/i.test(c?.get("location") ?? "") && Number(c.get("nation")) === nation);
    return who ? { id: who.get("id"), place: who.get("location") } : null;
  }, to);
  check("that nation has a shop to take it", !!buyer, { to, buyer });
  if (!buyer) return;
  const money = Number(await p.get("money"));
  await p.go(buyer.place);
  // the first meeting is all politeness: a second word gets to business
  let sold = await p.talk(buyer.id, ["quest lines", "quests", "generate_quest_2"]);
  if (!sold.includes("generate_quest_2")) sold = await p.talk(buyer.id, ["quest lines", "quests", "generate_quest_2"]);
  check(`${buyer.id} takes it`, sold.includes("generate_quest_2"), sold);
  await p.wait(1);
  check("the pay is what was promised", Number(await p.get("money")) === money + pay, [money, pay, await p.get("money")]);
  check("the cargo is gone from the hold", (await hold()) === loaded - quantity, [loaded, quantity, await hold()]);
  const books = await p.page.evaluate(() => { const q = (window as any).potc.session.player.path("QuestInfo", false); return [...(q?.children.entries() ?? [])].filter(([k]: any) => /^trade_/i.test(k)).map(([k, v]: any) => [k, v.get("Complete")]); });
  check("the logbook closes the page", books.length === 1 && Number(books[0][1]) === 1, books);
});

/** In Redmond's tavern, until the keeper sends a merchant who wants an escort, and the player takes it. */
async function escort(p: Hands): Promise<{ to: string; pay: number }> {
  await p.friends("england", "france", "spain", "holland", "portugal");
  await p.go("Redmond_tavern");
  let asked: string[] | string = [];
  let trader: Awaited<ReturnType<typeof p.spokenTo>> = null;
  // The keeper has work once a day at most, by the scripts' own roll: a player comes back tomorrow.
  for (let day = 0; day < 8 && !trader; day++) {
    asked = await p.talk("Charles Windem", ["quest lines", "quest lines_1", "convoy"]);
    trader = await p.spokenTo(asked.includes("convoy") ? 15 : 1, ["prepare_convoy_quest_2", "prepare_convoy_quest_3", "convoy_agreeded"]);
    if (!trader) await p.page.evaluate(() => (window as any).potc.session.vm.entry("AddDataToCurrent", [0, 0, 1]));
  }
  check("a merchant in the tavern asks for an escort, and is taken on", !!trader && trader.went.includes("convoy_agreeded"), trader ?? asked);
  await p.wait(12);
  const job = { to: await p.get("quest.destination"), pay: Number(await p.get("quest.convoymoney")) };
  check("there is a place to go and a price", !!job.to && job.pay > 0, job);
  check("he has gone to his ship", await p.page.evaluate(() => !(window as any).potc.people.some((x: any) => /quest trader/i.test(x.sheet?.get("id") ?? ""))));
  return job;
}

/** Out to sea from Redmond: the ships there, and whose they are. */
const atSea = async (p: Hands) => {
  await p.page.evaluate(() => (window as any).potc.enterSea("Redmond", "reload_1"));
  await p.page.evaluate(() => (window as any).pass(30, () => !(window as any).busy() && (window as any).potc.helm));
  await p.wait(2);
  return p.page.evaluate(() => {
    const g = (window as any).potc;
    return g.enemies.map((e: any) => ({ id: e.captain.get("id"), friend: !!e.friend, hostile: !!e.hostile, off: Math.round(Math.hypot(e.war.helm.x - g.helm.x, e.war.helm.z - g.helm.z)) }));
  });
};

const books = (p: Hands) =>
  p.page.evaluate(() => {
    const q = (window as any).potc.session.player.path("QuestInfo", false);
    return [...(q?.children.entries() ?? [])].filter(([k]: any) => /^convoy_/i.test(k)).map(([k, v]: any) => [k, Number(v.get("Complete") || 0)]);
  }) as Promise<[string, number][]>;

play("escort", async (p) => {
  const job = await escort(p);
  const open = await books(p);
  check("the logbook opens a page", open.length === 1 && open[0][1] === 0, open);
  const ships = await atSea(p);
  const his = ships.find((s: any) => /quest trader/i.test(s.id));
  check("his ship sails with the player", !!his && his.friend && !his.hostile, ships);
  const money = Number(await p.get("money"));
  const port: Record<string, string> = { "falaise de fleur": "Falaise_de_fleur_port_01", "isla muelle": "Muelle_port", douwesen: "Douwesen_port", conceicao: "Conceicao_port", redmond: "Redmond_port", oxbay: "Oxbay_port", "conceicao smugglers": "Conceicao_shore_02" };
  const place = port[job.to.toLowerCase()];
  check("the scripts know the place", !!place, job.to);
  await p.go(place);
  const thanks = await p.spokenTo(30, []);
  check("he comes and thanks the player there", !!thanks && /quest trader/i.test(thanks.by), thanks ?? (await p.at()));
  await p.wait(3);
  check("the pay is what was promised", Number(await p.get("money")) === money + job.pay, [money, job.pay, await p.get("money")]);
  check("the logbook closes the page", (await books(p)).every(([, done]) => done === 1), await books(p));
  check("the player has their legs back", (await p.at()).type !== "actor", await p.at());
  const after = await atSea(p);
  check("his ship has left the squadron", !after.some((s: any) => /quest trader/i.test(s.id)), after);
});

play("lost", async (p) => {
  await escort(p);
  await atSea(p);
  const name = Number(await p.get("reputation"));
  await p.page.evaluate(() => {
    const g = (window as any).potc;
    const his = g.enemies.find((e: any) => /quest trader/i.test(e.captain.get("id")));
    his.shotDown = true;
    his.war.sinking = true; // as the last ball or the fire leaves her
  });
  await p.wait(4);
  check("his ship sunk, the job is lost", (await p.get("quest.generate_convoy_quest_progress")) === "" && (await books(p)).every(([, done]) => done === 1), await books(p));
  check("and it costs the player's name", Number(await p.get("reputation")) === name - 5, [name, await p.get("reputation")]);
});

play("church", async (p) => {
  // Given: a good name, and the purse and the tongue (leadership over 3) to buy the Dutchman off.
  await p.set("skill.Leadership", 5);
  await p.set("reputation", 65);
  await p.set("money", 5000);
  const state = () => p.get("quest.church_help", "Father Bernard");
  const step = async (what: string, place: string, who: string, want: string[], then: string) => {
    if ((await p.at()).place.toLowerCase() !== place.toLowerCase()) await p.go(place);
    let went = await p.talk(who, want);
    // a first meeting can be all politeness
    if ((await state()) !== then) went = await p.talk(who, want);
    check(what, (await state()) === then, { state: await state(), went });
  };
  await step("Father Bernard asks for help", "Redmond_church", "Father Bernard", ["quest lines", "church_help"], "to_greenford");
  await step("Greenford's innkeeper has heard something", "Greenford_tavern", "Simon Hanpool", ["quests", "church_help"], "after_traktir");
  await step("Gilbert Ballester tells of the letters", "Greenford_church", "Gilbert Ballester", [], "letters_1");
  check("and hands them over", await p.page.evaluate(() => { const { vm, player } = (window as any).potc.session; return Number(vm.call("CheckCharacterItem", [player, vm.defines.get("love_letters_of_priest") ?? "LettersOfPriest"])) > 0; }));
  await step("the waitress knows who wrote them", "Greenford_tavern", "Greenford_officiant", [], "after_off");
  await step("the innkeeper names the Dutchman", "Greenford_tavern", "Simon Hanpool", ["quests", "after_off"], "to_dautch");
  await step("the Dutchman takes 2000 to leave", "Yedam Kinne_house", "Yedam Kinne", ["good", "good_2", "good_3", "good_4", "good_5", "good_6"], "good_dautch");
  await step("the innkeeper hears it is settled", "Greenford_tavern", "Simon Hanpool", ["quests", "good_dautch"], "almost_done");
  const money = Number(await p.get("money"));
  await step("Father Bernard is content", "Redmond_church", "Father Bernard", ["quest lines", "church_help_done", "church_help_good", "church_help_good_2"], "done");
  check("he pays 2500", Number(await p.get("money")) === money + 2500, [money, await p.get("money")]);
  check("the logbook closes the page", (await p.book("Church_help"))?.complete === 1, await p.book("Church_help"));
});

play("lucas", async (p) => {
  // Given: rank 4 and a fair name; the ransom itself is the governor's.
  await p.set("rank", 4);
  await p.set("reputation", 60);
  await p.friends("spain", "france", "england");
  const state = () => p.get("quest.Lucas");
  await p.go("Muelle_residence");
  await p.wait(2);
  const plea = await p.talk("Joaquin Da Saldanha", []);
  await p.wait(1);
  check("the father asks for his son", (await state()) === "search", { state: await state(), plea });
  await p.go("Redmond_tavern");
  let word = await p.talk("Charles Windem", ["quest lines", "quest lines_1", "find_lucas2"]);
  if (!word.includes("find_lucas2")) word = await p.talk("Charles Windem", ["quest lines", "quest lines_1", "find_lucas2"]);
  await p.wait(1);
  check("Redmond's innkeeper saw him with Arabella", (await state()) === "search1", { state: await state(), word });
  await p.go("Redmond_jungle_01");
  const love = await p.talk("Arabella Silehard", []);
  await p.wait(1);
  check("Arabella tells what she knows", (await state()) === "search2", { state: await state(), love });
  await p.go("Muelle_residence");
  const purse = Number(await p.get("money"));
  const ransom = await p.talk("Joaquin Da Saldanha", []);
  await p.wait(1);
  check("the father gives 20000 for the ransom", (await state()) === "ransom" && Number(await p.get("money")) === purse + 20000, { state: await state(), money: await p.get("money"), ransom });
  await p.go("Falaise_de_fleur_tavern");
  const thought = await p.spokenTo(10, ["exit_sign"]);
  const brock = await p.spokenTo(15, []);
  check("Brock answers the sign", /brock/i.test(brock?.by ?? ""), { thought, brock, state: await state() });
  await p.wait(12);
  await p.go("Falaise_de_fleur_location_03");
  await p.wait(20);
  await p.go("Ransom_house_f1");
  const count = await p.spokenTo(20, []);
  check("he counts the money in the house", (await state()) === "sign2", { count, state: await state() });
  const deal = await p.spokenTo(50, ["pay", "exit_pay"]);
  check("Lucas is brought down, and the ransom paid", !!deal && deal.went.includes("exit_pay") && Number(await p.get("money")) === purse, { deal, money: await p.get("money") });
  const free = await p.spokenTo(40, []);
  await p.wait(1);
  check("Lucas is free", /lucas/i.test(free?.by ?? "") && (await state()) === "return", { free, state: await state() });
  await p.go("Falaise_de_fleur_location_03");
  const street = await p.spokenTo(15, []);
  check("he speaks in the street", /lucas/i.test(street?.by ?? ""), street);
  await p.wait(2);
  await p.go("Muelle_residence");
  for (let i = 0; i < 4 && (await p.spokenTo(20, [])); i++);
  await p.wait(5);
  check("home again, and the page closes", (await p.book("Lucas"))?.complete === 1, { book: await p.book("Lucas"), state: await state(), at: await p.at() });
  check("the player has their legs back", (await p.at()).type !== "actor", await p.at());
});

play("hitman", async (p) => {
  // Every mark killed, to the last page: the longest way through.
  await p.friends("portugal", "spain", "england", "france");
  const state = () => p.get("quest.Hitman");
  const is = async (what: string, want: string, detail: unknown) => {
    const right = (await state()).toLowerCase() === want;
    check(what, right, { state: await state(), detail, at: await p.at() });
    if (!right) throw new Error("stopped there");
  };
  await p.set("rank", 5); // Hit_start_check offers it from there
  await p.go("Oxbay_port");
  await p.wait(1);
  await p.go("Conceicao_tavern");
  const offer = await p.spokenTo(25, ["wetjob1", "wetjob2", "wetjob3", "exit_hit_start"]);
  await p.wait(8);
  await is("a stranger in Conceicao's tavern has work", "goto_mateus", offer);
  await p.go("Hit_house");
  const terms = await p.spokenTo(20, []);
  await p.wait(1);
  await is("Mateus Santos names the stranger as the first mark", "mark_ambroz", terms);
  await p.go("Conceicao_shore_02");
  const pleads = await p.talk("Ambroz Bricenos", ["pity", "kill", "exit_kill"]);
  await p.wait(2);
  const first = await p.fell("Ambroz Bricenos");
  await is("Ambroz falls on the shore", "hit_ambroz", { pleads, first });
  /** Back to Mateus for the pay and the next name. */
  const paid = async (sum: number, next: string) => {
    const money = Number(await p.get("money"));
    await p.go("Hit_house");
    const word = await p.talk("Mateus Santos", ["hit1", "hit2", "hit3", "hit4"]);
    await p.wait(1);
    check(`Mateus pays ${sum}`, Number(await p.get("money")) === money + sum, [money, await p.get("money")]);
    await is(`and sends the player after ${next}`, `mark_${next}`, word);
  };
  await paid(3000, "geffrey");
  await p.go("Hit_house1");
  const met = await p.spokenTo(20, []); // and Bucho's word straight after
  // Until he has had it he cannot be hurt, and at times he is a moment late with it.
  if (!met?.went.includes("exit_kill")) await p.spokenTo(20, []);
  await p.wait(1);
  const guard = await p.fell("Bucho");
  const plea = await p.spokenTo(20, ["exit_kill"]);
  await p.wait(1);
  const second = await p.fell("Geffrey Bampfylde");
  await is("Bucho and then Geffrey fall in Greenford", "hit_geffrey", { met, guard, plea, second });
  await paid(4500, "pepin");
  await p.go("QC_port");
  const thought = await p.spokenTo(15, ["hit_qc_exit"]);
  await p.wait(1);
  const pepin = await p.talk("Pepin Bertillon", ["exit_kill"]);
  await p.wait(1);
  const third = [await p.fell("Bertillon's guard1"), await p.fell("Bertillon's guard2"), await p.fell("Pepin Bertillon")];
  await p.wait(2);
  await is("Pepin and his guards fall in Quebradas Costillas", "hit_pepin", { thought, pepin, third });
  await paid(7000, "amerigo");
  await p.go("Hit_house2");
  const mark = await p.spokenTo(20, ["exit_kill"]);
  await p.wait(1);
  const fourth = await p.fell("Amerigo Vieira");
  await is("Amerigo falls", "hit_amerigo", { mark, fourth });
  await paid(10000, "vito");
  await p.go("Conceicao_church");
  const turn = await p.talk("Vito Leone", ["9", "10", "exit_hit"]);
  await p.wait(1);
  await is("Vito turns the player on Mateus", "mark_mateus", turn);
  await p.go("Muelle_tavern_upstairs");
  const last = await p.spokenTo(20, []);
  await p.wait(1);
  const fifth = await p.fell("Mateus Santos");
  await is("Mateus falls upstairs in Isla Muelle's tavern", "hit_mateus", { last, fifth });
  const money = Number(await p.get("money"));
  await p.go("Muelle_tavern", "goto", "goto7");
  const thanks = await p.spokenTo(20, []);
  await p.wait(6);
  check("Vito pays 10000", Number(await p.get("money")) === money + 10000, { thanks, money: [money, await p.get("money")] });
  check("the page closes", (await state()) === "end" && (await p.book("Hitman"))?.complete === 1, { state: await state(), book: await p.book("Hitman") });
  check("the player has their legs back", (await p.at()).type !== "actor", await p.at());
});

play("animists", async (p) => {
  // Given: Father Bernard's own errand done and a good name. The letters go sealed to those they are for, the bark is
  // saved, and the teacher talks because de Masse is along.
  await p.friends("england", "france", "spain", "holland", "portugal", "pirate");
  await p.set("reputation", 70);
  await p.set("skill.Leadership", 8);
  await p.set("quest.Story_LeavingOxbay.over", "yes"); // the invasion is long past
  await p.page.evaluate(() => (window as any).potc.session.characterAt((window as any).potc.session.indexOf("Father Bernard")).set("quest.church_help", "done"));
  const state = () => p.get("quest.ANIMISTS");
  const is = async (what: string, want: string, detail: unknown) => {
    const right = (await state()).toLowerCase() === want;
    check(what, right, { state: await state(), detail, at: await p.at() });
    if (!right) throw new Error("stopped there");
  };
  await p.go("Douwesen_town");
  await is("a mother in Douwesen has lost her child", "begin", await p.talk("Lisebet Schefold", ["talk_1"]));
  await p.go("Douwesen_townhall");
  await is("the governor asks the player to look into it", "to_douwesen_tavern", await p.talk("Reynard Grueneveldt", ["quests", "animists_1", "animists_5"]));
  await p.go("Douwesen_tavern");
  await is("a drinker sends the player to Greenford", "to_greenford", await p.talk("Gheraed Drabbe", ["talk_1"]));
  await p.go("Greenford_tavern");
  await is("Balltesar sells a name for a coin", "to_qc", await p.talk("Balltesar Figueiredo", ["animists_1", "animists_3"]));
  await p.go("QC_tavern");
  let word = await p.talk("Ines Diaz", ["quests", "animists"]);
  if ((await state()) === "to_qc") word = await p.talk("Ines Diaz", ["quests", "animists"]);
  await is("Ines Diaz knows of a lost frigate", "frigate_lost", word);
  await p.go("Redmond_church");
  word = await p.talk("Father Bernard", ["quest lines", "animists_letter"]);
  if (/lost/i.test(await state())) word = await p.talk("Father Bernard", ["quest lines", "animists_letter"]);
  await is("Father Bernard gives a letter for Isla Muelle", "letter_to_domingues", word);
  await p.sail("IslaMuelle");
  const shore = await p.spokenTo(40, ["prepare_fight"]);
  await p.wait(1);
  const men = [await p.fell("Mystery_Man_01"), await p.fell("Mystery_Man_02"), await p.fell("Mystery_Man_03")];
  await p.wait(2);
  check("three strangers on the shore want it, and fall", men.every((m) => m === "fought"), { shore, men, at: await p.at() });
  await p.go("Muelle_church");
  await is("Father Domingues sends the player to the bark's help", "to_barkue", await p.talk("padre Domingues", ["quests", "letter_good"]));
  await p.wait(1);
  await p.sail("Oxbay");
  await p.wait(2);
  const drowned = await p.sunk("Mystery_Man_01", "Mystery_Man_02");
  const saved = await p.spokenTo(40, []);
  await p.wait(5);
  await is("the bark is saved, and Mergildo comes along", "to_barkue_complete", { drowned, saved });
  await p.go("Muelle_church");
  await is("Father Domingues gives the answer", "letter_to_father_bernard", await p.talk("padre Domingues", ["quests", "to_barkue_complete"]));
  await p.wait(1);
  await p.go("Quest_Muelle_town_01");
  const again = await p.spokenTo(20, []);
  await p.wait(2);
  const more = [await p.fell("Mystery_Man_01"), await p.fell("Mystery_Man_02"), await p.fell("Mystery_Man_03")];
  const alone = await p.spokenTo(20, []);
  check("they try again in town, and fall", more.every((m) => m === "fought") && /muelle_port/i.test(alone?.place ?? ""), { again, more, alone });
  await p.go("Redmond_church");
  const bernard = await p.talk("Father Bernard", ["quest lines", "letter_to_father_bernard"]);
  const gareth = await p.spokenTo(20, []);
  await p.wait(3);
  const church = [await p.fell("father Gareth"), await p.fell("Mystery_Man_01"), await p.fell("Mystery_Man_02"), await p.fell("Mystery_Man_03")];
  const after = await p.spokenTo(30, []);
  check("Father Gareth shows whose man he is, and falls with his friends", church.every((m) => m === "fought"), { bernard, gareth, church });
  const masse = await p.spokenTo(20, []);
  await p.wait(1);
  await is("de Masse joins", "to_muelle_for_rumors", { after, masse });
  await p.go("Muelle_tavern");
  const rumour = await p.talk("claudio burrieza", ["quests", "to_muelle_for_rumors"]);
  await p.go("Muelle_town_01");
  const jordano = await p.spokenTo(20, []);
  await is("Jordano is caught lying", "to_greenford_for_teacher", { rumour, jordano });
  await p.go("Greenford_tavern");
  await is("Greenford's innkeeper: the man is in prison", "to_prison_for_teacher", await p.talk("Simon Hanpool", ["quests", "to_greenford_for_teacher", "to_greenford_for_teacher_2", "animists"]));
  await p.go("Greenford_prison");
  await is("the commandant lets the player at him", "dopros", await p.talk("Greenford Prison Commendant", ["dopros"]));
  await p.wait(2);
  const told = await p.talk("Mystery_Man_01", ["dopros_2"]);
  await p.wait(2);
  await p.go("Muelle_ANIMISTS", "goto", "goto37");
  const master = await p.spokenTo(20, []);
  await p.wait(2);
  const end = await p.fell("Dark teacher");
  await p.wait(2);
  await is("their master falls", "completed", { told, master, end });
  await p.sail("IslaMuelle");
  await p.wait(3);
  const ship = await p.sunk("Dark Captain");
  await p.wait(3);
  check("the black frigate comes for him, and the page closes when she is sunk", ship === 1 && (await p.book("ANIMISTS"))?.complete === 1, { ship, book: await p.book("ANIMISTS") });
  const money = Number(await p.get("money"));
  await p.go("Redmond_church");
  const bless = await p.talk("Father Bernard", ["quest lines", "destroyed_sekt"]);
  check("Father Bernard gives 15000", Number(await p.get("money")) === money + 15000, bless);
  await p.go("Douwesen_townhall");
  await p.talk("Reynard Grueneveldt", ["quests", "animists_completed"]);
  check("the governor hears of it", (await p.get("quest.ANIMISTS", "Reynard Grueneveldt")) === "completed");
  await p.go("Douwesen_town");
  await p.talk("Lisebet Schefold", ["destroyed_sekt"]);
  check("and the mothers", (await p.get("quest.ANIMISTS", "Lisebet Schefold")) === "completed");
});

play("artois", async (p) => {
  // Artois saved, lost to the pirates, won back after his trial, shot, healed, and right about the treasure.
  await p.friends("england", "france", "spain", "holland", "portugal", "pirate");
  await p.set("money", 20000);
  await p.set("reputation", 60);
  await p.set("quest.generate_convoy_quest_progress", ""); // a merchant's convoy behind him: the gunman waits for that
  await p.set("quest.Story_LeavingOxbay.over", "yes");
  await p.go("QC_town");
  const nigel = await p.spokenTo(60, ["continue"]);
  await p.wait(1);
  const fell = await p.fell("Nigel Blythe");
  const thanks = await p.spokenTo(20, ["listed"]);
  await p.wait(2);
  const aboard = () => p.page.evaluate(() => { const { vm, player, indexOf } = (window as any).potc.session; const i = (window as any).potc.session.indexOf("Artois Voysey"); return [1, 2, 3].some((n) => Number(vm.call("GetOfficersIndex", [player, n])) === i); });
  check("Artois is saved from Nigel and joins", await aboard(), { nigel, fell, thanks });
  await p.go("Conceicao_port");
  const gone = await p.spokenTo(15, []);
  await p.wait(1);
  check("he goes missing in Conceicao", (await p.get("quest.Voysey_lost")) === "1" && !(await aboard()), gone);
  await p.go("Conceicao_tavern");
  let host = await p.talk("Duarte Correja", ["rumours", "artois"]);
  if (!host.includes("artois")) host = await p.talk("Duarte Correja", ["rumours", "artois"]);
  check("the innkeeper saw him go upstairs", (await p.get("quest.Voysey_lost")) === "2", host);
  await p.go("Conceicao_tavern_upstairs");
  const found = await p.spokenTo(20, []);
  if (!found) throw new Error("stopped there");
  const arrest = await p.spokenTo(30, ["court"]);
  check("soldiers find the player with a body", !!arrest?.went.includes("court"), { found, arrest });
  const trial = [];
  for (let i = 0; i < 6; i++) {
    const next = await p.spokenTo(20, []);
    if (!next) break;
    trial.push(next);
  }
  check("the governor hears a witness and lets the player go", trial.some((t) => t.by === "witness") && !trial.some((t) => t.went.includes("quests")) && /townhall/i.test(trial[0].place), trial.map((t) => `${t.by}: ${t.went}`));
  await p.go("Conceicao_town_exit");
  await p.wait(8);
  const pirates = await p.talk("Pirates_1", []);
  await p.wait(1);
  const men = [await p.fell("Pirates_1"), await p.fell("Pirates_2"), await p.fell("Pirates_3")];
  const freed = await p.spokenTo(30, ["continue6"]);
  await p.wait(2);
  check("three pirates held him outside the town; he is free", men.every((m) => m === "fought") && (await aboard()), { pirates, men, freed });
  await p.go("QC_port");
  const shot = await p.spokenTo(25, []);
  const doctor = await p.spokenTo(25, ["doctor_3", "exit_doctor_good"]);
  const well = await p.spokenTo(30, []);
  await p.wait(2);
  check("he is shot, and a doctor saves him", !!doctor?.went.includes("exit_doctor_good") && (await p.get("quest.artois_line")) === "completed", { shot, doctor, well });
  let money = Number(await p.get("money"));
  await p.go("Douwesen_Shore_ship", "randitem", "randitem1");
  await p.wait(2);
  check("the treasure is where he said: 50000", Number(await p.get("money")) === money + 50000, [money, await p.get("money"), await p.at()]);
  money = Number(await p.get("money"));
  await p.go("Redmond_church");
  const gift = await p.talk("Father Bernard", ["quest lines"]);
  await p.wait(1);
  check("his share goes to the church, and the page closes", Number(await p.get("money")) === money - 4000 && (await p.book("Artois"))?.complete === 1, { gift, book: await p.book("Artois") });
});

play("nigel", async (p) => {
  // The other side: Nigel kills Artois and is hired. The player never finds the time for his errands, but the original loses him.
  await p.friends("england", "france", "spain", "holland", "portugal", "pirate");
  await p.set("money", 50000);
  await p.set("reputation", 60);
  await p.set("quest.Story_LeavingOxbay.over", "yes");
  await p.go("QC_town");
  const asks = await p.spokenTo(60, ["kill_art"]);
  const hire = await p.spokenTo(40, ["listed_prepare", "listed_prepare_2", "listed"]);
  await p.wait(2);
  const along = () => p.page.evaluate(() => { const { vm, player } = (window as any).potc.session; const s = (window as any).potc.session; return Number(vm.call("FindFellowTravellers", [player, s.characterAt(s.indexOf("Nigel Blythe"))])); });
  check("Nigel kills Artois and is hired for 3000", !!hire?.went.includes("listed") && (await along()) > 0 && (await p.get("money")) === "47000", { asks, hire, along: await along(), money: await p.get("money") });
  await p.go("Oxbay_port");
  const gone = await p.spokenTo(15, []);
  await p.wait(1);
  await p.go("Oxbay_tavern");
  await p.wait(1);
  const setup = await p.talk("Nigel Blythe", ["setup_con1", "setup_con2", "cargo_off"]);
  await p.wait(1);
  check("he has an errand in Oxbay's tavern, and comes back without it", setup.includes("cargo_off") && (await along()) > 0, { gone, setup, along: await along() });
  await p.go("Conceicao_port");
  const again = await p.spokenTo(15, []);
  await p.go("Conceicao_tavern");
  await p.wait(1);
  // The quest seats him at sit12, and that tavern has eight seats: LoginCharacter deletes whoever cannot be placed. So the
  // original loses him here as well, whichever way his first errand went, and nothing after this can be reached.
  const lost = await p.talk("Nigel Blythe", []);
  check("the original seats him where there is no seat, and he is gone for good", lost === "Nigel Blythe is not here" && (await p.get("location.locator", "Nigel Blythe")) === "sit12", { again, lost });
});

play("church-bad", async (p) => {
  // The letters' other ending: the Dutchman is killed, and Father Bernard hears of it.
  await p.page.evaluate(() => (window as any).potc.session.characterAt((window as any).potc.session.indexOf("Father Bernard")).set("quest.church_help", "to_dautch"));
  const state = () => p.get("quest.church_help", "Father Bernard");
  await p.go("Yedam Kinne_house");
  const words = await p.talk("Yedam Kinne", ["bad", "bad_2"]);
  await p.wait(2);
  const fight = await p.fell("Yedam Kinne");
  check("hard words, and the Dutchman draws and falls", (await state()) === "bad_dautch" && fight === "fought", { words, fight });
  const money = Number(await p.get("money"));
  await p.go("Redmond_church");
  const verdict = await p.talk("Father Bernard", ["quest lines", "church_help_done", "church_help_bad", "church_help_bad_2"]);
  check("Father Bernard pays all the same, and is done", (await state()) === "done" && Number(await p.get("money")) === money + 2500, { state: await state(), verdict });
});

/** Lucas's quest as far as his father's offer. */
async function lucasFound(p: Hands): Promise<void> {
  await p.set("rank", 4);
  await p.set("reputation", 60);
  await p.friends("spain", "france", "england");
  await p.go("Muelle_residence");
  await p.wait(2);
  await p.talk("Joaquin Da Saldanha", []);
  await p.go("Redmond_tavern");
  for (let i = 0; i < 2 && (await p.get("quest.Lucas")) === "search"; i++) await p.talk("Charles Windem", ["quest lines", "quest lines_1", "find_lucas2"]);
  await p.wait(1);
  await p.go("Redmond_jungle_01");
  await p.talk("Arabella Silehard", []);
  await p.wait(1);
  await p.go("Muelle_residence");
}

play("lucas-refused", async (p) => {
  await lucasFound(p);
  const no = await p.talk("Joaquin Da Saldanha", ["ransom_lucas1", "ransom_lucas2", "exit_ransom_refused"]);
  await p.wait(6);
  check("the player will not carry the ransom, and the page closes", no.includes("exit_ransom_refused") && (await p.book("Lucas"))?.complete === 1, { no, book: await p.book("Lucas") });
  check("the governor walks out, and the player is free", (await p.get("location", "Joaquin Da Saldanha")) === "none" && (await p.at()).type !== "actor", [await p.get("location", "Joaquin Da Saldanha"), await p.at()]);
});

play("lucas-killed", async (p) => {
  await lucasFound(p);
  await p.talk("Joaquin Da Saldanha", []);
  await p.wait(1);
  await p.set("money", 500); // the ransom went on something else
  await p.go("Falaise_de_fleur_tavern");
  await p.spokenTo(10, ["exit_sign"]);
  await p.spokenTo(15, []);
  await p.wait(12);
  await p.go("Falaise_de_fleur_location_03");
  await p.wait(20);
  await p.go("Ransom_house_f1");
  await p.spokenTo(20, []);
  const deal = await p.spokenTo(50, ["pay", "exit_kill"]);
  await p.wait(2);
  check("no money, and Lucas dies", !!deal?.went.includes("exit_kill") && Number(await p.get("chr_ai.hp", "Lucas Da Saldanha")) <= 0, { deal, hp: await p.get("chr_ai.hp", "Lucas Da Saldanha") });
  const fight = [await p.fell("Billy Brock"), await p.fell("Francis Snake")];
  await p.wait(6);
  check("his kidnappers fight and fall", fight.every((f) => f === "fought"), fight);
  check("Spain turns on the player, and the page closes", (await p.book("Lucas"))?.complete === 1 && (await p.nation("spain")) === "enemy", { book: await p.book("Lucas"), spain: await p.nation("spain") });
});

play("ogario", async (p) => {
  // Main story, in the pirates' tavern after the storm: the player asks Anacleto for a ship and beats his man Serrao.
  await p.friends("holland", "pirate");
  await p.set("quest.main_line", "to_douwesen_pirates");
  await p.page.evaluate(() => {
    const { vm } = (window as any).potc.session;
    const s = (window as any).potc.session;
    vm.entry("ChangeCharacterAddressGroup", [s.characterAt(s.indexOf("Anacleto Rui Sa Pinto")), "Pirate_tavern", "sit", "sit4"]);
  });
  await p.go("Pirate_tavern");
  const asks = await p.talk("Anacleto Rui Sa Pinto", ["talk_in_tavern", "captain", "captain_2", "captain_3", "exit_captain"]);
  await p.wait(4);
  await p.wounded("Gervasio Serrao", 10);
  const beaten = await p.spokenTo(20, ["about_hire"]);
  await p.wait(2);
  check("Serrao is beaten, and spared", (await p.get("quest.main_line")) === "defeat_serrao", { asks, beaten, at: await p.at() });
  const luck = await p.talk("Anacleto Rui Sa Pinto", ["captain_4", "captain5", "luck_exit"]);
  const wilfred = await p.spokenTo(20, []);
  await p.wait(2);
  check("Wilfred gives his brig, and a man to kill", !!wilfred && /bythesea/i.test(wilfred.by) && (await p.get("ship.name")) === "Lucky" && (await p.book("Kill_Ogario"))?.complete === 0, { luck, wilfred, ship: await p.get("ship.name"), book: await p.book("Kill_Ogario") });
  // Wifred_give_to_us_ship means to open Ogarrio's door in Isla Muelle, and turns the house's own door on itself instead.
  const doors = await p.page.evaluate(() => {
    const { vm } = (window as any).potc.session;
    const all = vm.globals.get("locations") as any[];
    return all.filter((l) => l?.get?.("id") && !/ogarrio/i.test(l.get("id"))).filter((l) => [...Array(20)].some((_, i) => /ogarrio/i.test(String(l.get(`reload.l${i}.go`))))).map((l) => l.get("id"));
  });
  check("the original has no door to his house: the quest ends there", doors.length === 0, doors);
});

await Promise.all(Array.from({ length: LANES }, async () => {
  for (let next = quests.shift(); next; next = quests.shift()) await next();
}));
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * Side quests played from the first word to the last, the way a player does: walk up to someone, pick answers, go
 * through to the next place, and wait for whatever the scenes do by themselves. Nothing is completed by hand. What is
 * given beforehand is what a player would have by then (money, games won), and says so.
 *
 * usage: npx tsx tools/side-quest-play-test.ts [girl|duel|trade|escort|lost|church|lucas] [--show]
 */
const args = process.argv.slice(2);
const show = args.includes("--show");
const only = args.find((a) => !a.startsWith("--"));
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !show,
  args: show ? ["--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"] : ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl"],
});

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === "" ? "" : JSON.stringify(detail)}`);
};

/** A new game in its own page, with the helpers a player's hands would be. */
async function play(name: string, quest: (p: Hands) => Promise<void>): Promise<void> {
  if (only && only !== name) return;
  const before = failures;
  const h = await hands();
  try {
    await quest(h);
  } catch (e) {
    check(`${name} goes on to the end`, false, String(e).split("\n")[0]);
  }
  check(`${name}: no script errors`, h.errors.length === 0, h.errors.slice(0, 4));
  if (failures > before) console.log((await h.said()).map((l) => `      ${l}`).join("\n"));
  await h.page.close();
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
  // He is after rum or dice as the scripts roll it: a player has another word, with him or the next one.
  let deal: string[] | string = [];
  for (let i = 0; i < 12 && !deal.includes("gambling_with_girl_4"); i++) {
    deal = await p.talk(player[i % player.length], ["gambling_with_girl_1", "gambling_with_girl_2", "gambling_with_girl_3", "gambling_with_girl_4", "talk_with_alchogol"]);
    if (deal.includes("talk_with_alchogol")) await p.spokenTo(10, []);
  }
  check("he stakes his sister", Array.isArray(deal) && deal.includes("gambling_with_girl_4"), deal);
}

await play("girl", async (p) => {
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

await play("duel", async (p) => {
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

await play("trade", async (p) => {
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

await play("escort", async (p) => {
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

await play("lost", async (p) => {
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

await play("church", async (p) => {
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

await play("lucas", async (p) => {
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

await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

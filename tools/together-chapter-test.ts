import type { Page } from "playwright-core";
import { args, check, crew, errors, finish, out, playOut, unlike } from "./together-pair";

/**
 * Three stretches of the main quest really played by two, through the scripts' own scenes, now one and now the other
 * moving it on: `scout` (the invasion, Silehard, the drinking officer and the jungle), `papers` (Berangere and what he
 * carries), `convoy` (Boon hired, then sunk, and the pay) and `arrest` (the fight in Redmond's tavern, and jail). Name one to run only that; --show to watch.
 */
const only = args.filter((a) => !a.startsWith("--"));

try {
  const [ann, ben] = await crew();
  const both = [ann, ben];
  const part = async (name: string, work: () => Promise<void>) => {
    if (only.length && !only.includes(name)) return;
    errors.length = 0;
    try {
      await work();
    } catch (e) {
      check(`${name} runs to its end`, false, e instanceof Error ? e.message : String(e));
    }
    check(`${name}: no errors`, !errors.length, [...new Set(errors)].slice(0, 4));
  };
  const enter = (page: Page, place: string, door = "") => page.evaluate(async ([p, d]) => {
    const { G, until } = window as any;
    await until(() => !G.loading && !G.fade, 20000);
    await G.enter(p, "reload", d);
    await until(() => !G.loading, 20000);
  }, [place, door]);
  /** One comes in, and the other after: the first is the one a scene begins with. */
  const come = async (place: string, door = "", [first, second] = [ann, ben]) => {
    await enter(first, place, door);
    await first.waitForTimeout(600);
    await enter(second, place, door);
    await second.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.avatars.size === 1, 10000); });
  };
  const speak = async (page: Page, id: string, prefer: string) => {
    const opened = await page.evaluate(async (id) => {
      const { G, until, wait } = window as any;
      const person = G.people.find((p: any) => p.def.id.toLowerCase() === id.toLowerCase());
      if (!person) return { missing: id, people: G.people.map((p: any) => p.def.id) };
      const { guest } = G.coop;
      for (let i = 0; i < 6 && !G.status.dialog; i++) {
        G.nearbyPerson = person;
        await G.interact();
        await until(() => G.status.dialog, 700);
      }
      return { guest, talking: !!G.status.dialog, message: G.status.message };
    }, id);
    return { ...opened, ...(await playOut(page, prefer)) } as { missing?: string; guest?: boolean; talking?: boolean; trail: string[]; over: boolean };
  };
  const look = <T>(read: () => T) => Promise.all(both.map((p) => p.evaluate(read)));
  const same = async (name: string) => {
    const differ = await unlike(ann, ben);
    check(`${name}: both games hold the same story`, !differ.length, { count: differ.length, differ: differ.slice(0, 8) });
  };
  const quest = () => look(() => {
    const { G } = window as any;
    const { player } = G.session;
    const get = (k: string) => player.get(`quest.${k}`);
    const book = player.path("QuestInfo", false);
    return { at: G.coop.place, money: Number(player.get("Money")), captured: get("Story_OxbayCaptured"), first: get("Story_1stTaskComplete"), line: get("main_line"),
      book: [...(book?.children.keys() ?? [])] as string[], alarm: G.groups.alarmActive, down: G.coop.downFor };
  });
  const until = (page: Page, test: string, ms = 20000) => page.evaluate(`until(() => { try { return ${test}; } catch { return false; } }, ${ms})`) as Promise<boolean>;
  const shoot = (name: string) => Promise.all(both.map((p, i) => p.screenshot({ path: `${out}/together-chapter-${name}-${i}.png` })));

  await part("scout", async () => {
    // Ann sails first: the invasion. Ben is still on the dock when it comes.
    await ann.evaluate(async () => {
      const { G, until } = window as any;
      void G.enterSea("Oxbay", "reload_1");
      await until(() => G.mapShip && !G.loading, 40000);
    });
    await ann.waitForTimeout(1500);
    let now = await quest();
    check("the first to sail brings the invasion, for both", now.every((n) => n.captured === "1" && n.book.includes("story_oxbaycaptured")) && now[0].at === "map" && now[1].at === "oxbay_port", now);
    await same("after the invasion");
    const sailed = await ben.evaluate(async () => {
      const { G, until } = window as any;
      void G.enterSea("Oxbay", "reload_1");
      const ok = await until(() => (G.helm || G.mapShip) && !G.loading, 40000);
      return { ok, place: G.coop.place, french: G.enemies.filter((e: any) => !e.friend).map((e: any) => e.captain.get("id")) };
    });
    check("the other can sail out after", sailed.ok, sailed);

    await come("Redmond_Residence");
    const rheims = await playOut(ann);
    check("Rheims has his word with who came in first", rheims.over && rheims.trail.length > 0, rheims);
    const told = await speak(ben, "Robert Christopher Silehard", "meeting|quest lines|Story_");
    now = await quest();
    check("the other tells Silehard, and both have his task", told.trail.some((n) => /Captured_15/i.test(n)) && now.every((n) => n.book.includes("story_1sttaskreceived")), { told, now });
    await same("after Silehard");

    await come("Oxbay_Tavern", "", [ben, ann]);
    const keeper = await speak(ann, "Everard Gordon", "quest lines$|Story_");
    await ann.waitForTimeout(900);
    const node = await look(() => { const { G } = window as any; return G.session.characterAt(G.session.indexOf("Valentin Massoni")).get("Dialog.CurrentNode"); });
    check("what one hears of the keeper opens the officer's mouth for both", node.every((n) => /Story_first talk/i.test(n)), { keeper, node });
    const offered = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const massoni = G.people.find((p: any) => p.def.id === "Valentin Massoni");
      for (let i = 0; i < 6 && !G.status.dialog; i++) {
        G.nearbyPerson = massoni;
        await G.interact();
        await until(() => G.status.dialog, 700);
      }
      const nodes: string[] = [];
      while (G.status.dialog && nodes.length < 10) {
        nodes.push(G.status.dialog.links[0].go);
        G.chooseAnswer(0);
      }
      return { nodes, seat: await until(() => G.seat && G.status.dialog, 12000), text: G.status.dialog?.text };
    });
    const beside = await ann.evaluate(async (text) => {
      const { G, until, wait } = window as any;
      const ok = await until(() => G.coop.seated, 6000);
      const heard = await until(() => G.coop.heard.includes(text), 3000);
      await wait(700);
      return { ok, heard, clip: G.character.animator.actionName };
    }, offered.text ?? "");
    check("one drinks with the officer, and the other sits by and hears it", offered.seat && beside.ok && beside.heard && /^sit/i.test(beside.clip), { offered, beside });
    await shoot("table");

    const drunk = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const nodes: string[] = [];
      for (let i = 0; i < 12 && G.status.dialog; i++) {
        nodes.push(G.status.dialog.links[0].go);
        G.chooseAnswer(0);
        await wait(80);
      }
      return { nodes, out: await until(() => G.coop.place === "oxbay_town" && !G.loading, 15000) };
    });
    const along = await until(ann, 'G.coop.place === "oxbay_town" && !G.loading && !G.coop.seated', 15000);
    check("both are out in the town with him after it", drunk.out && along, { drunk, along });
    const runs = await look(() => (window as any).G.coop.guest);
    check("the town is run by the one whose scene it is", runs[0] && !runs[1], runs);
    const guard = await playOut(ben, "^$", 45000);
    check("the guard's questions are answered, and the player let go", guard.over && guard.trail.length > 0, guard);
    const led = await until(ann, 'G.session.characterAt(G.session.indexOf("Valentin Massoni")).get("location").toLowerCase() === "oxbay_town_exit"', 60000);
    check("he walks out of town, in both games", led, { led });
    await same("after the town");

    await come("Oxbay_town_exit", "reload3");
    const jungle = await playOut(ann, "Massoni_spared", 1000); // he walks ahead before he speaks
    let trail = jungle.trail;
    for (let i = 0; i < 6 && !trail.some((n) => /Massoni_spared/i.test(n)); i++) {
      await until(ann, "G.status.dialog", 25000);
      trail = trail.concat((await playOut(ann, "Massoni_spared", 25000)).trail);
    }
    await ann.waitForTimeout(1200);
    now = await quest();
    check("what he gives away in the jungle, both know", trail.some((n) => /Massoni_spared/i.test(n)) && now.every((n) => n.first === "1"), { trail, now });
    await same("after the jungle");
    await shoot("jungle");

    await come("Redmond_Residence");
    const before = await quest();
    const paid = await speak(ben, "Robert Christopher Silehard", "quest lines|Story_");
    await ann.waitForTimeout(1000);
    now = await quest();
    check("Silehard pays both, once", now.every((n, i) => n.money === before[i].money + 3000 && n.first === "2"), { paid, before, now });
    await same("after the report");
  });

  await part("papers", async () => {
    // From where Massoni has talked. The report is made on the way.
    await ann.evaluate(() => (window as any).setup("redmond-residence-report"));
    await enter(ben, "Redmond_Residence");
    await ann.waitForTimeout(6000); // the walk lets go of whoever a scene had held for so long
    await playOut(ann); // Rheims is with the governor
    const met = await speak(ann, "Robert Christopher Silehard", "meeting|quest lines|Story_");
    const report = await speak(ben, "Robert Christopher Silehard", "meeting|quest lines|Story_");
    check("having met one, he knows the other's business too", [...met.trail, ...report.trail].includes("Story_1stTaskComplete_4"), { met, report });
    await come("Falaise_de_fleur_port_01", "", [ben, ann]);
    const faust = await playOut(ben, "^$", 30000);
    let now = await quest();
    check("Gasquet meets whoever lands first, and both know who to look for", faust.over && faust.trail.length > 0 && now.every((n) => n.line === "GetAGramotaFromBerangere"), { faust, now });
    await same("after landing in Falaise");

    await come("Falaise_de_fleur_tavern");
    const room = await speak(ann, "Antoine Lebretton", "^room|^room_|vine|node_[12]$");
    await ann.waitForTimeout(900);
    const door = await look(() => { const { G } = window as any; const l = G.session.vm.globals.get("locations")[G.session.vm.call("FindLocation", ["Falaise_de_fleur_tavern"])]; return [l.get("reload.l2.go"), l.get("reload.l2.disable")]; });
    check("the stairs one asks for are open to both", door.every((d) => d[0] === "Falaise_de_fleur_tavern_upstairs" && d[1] !== "1"), { room, door });
    await come("Falaise_de_fleur_tavern_upstairs", "reload1", [ben, ann]);
    const spoke = await until(ben, 'G.status.dialog && G.speaker.def.id === "Amiel Berangere"', 15000);
    const heard = await until(ann, 'G.coop.heard.length > 10', 4000);
    check("Berangere speaks to the one, and the other hears it", spoke && heard, { spoke, heard });
    await shoot("upstairs");
    const captain = await playOut(ben, "^$", 25000);
    check("and that talk comes to its end", captain.over, captain);
    await same("after Berangere");

    // It comes to blows: the one who only listened strikes him down.
    const fight = await until(ann, 'G.people.some((p) => p.def.id === "Amiel Berangere" && p.hostile)', 8000);
    const fell = await ann.evaluate(async () => {
      const { G, until } = window as any;
      const him = () => G.people.find((p: any) => p.def.id === "Amiel Berangere");
      for (let i = 0; i < 40 && him() && !him().dead; i++) {
        if (G.coop.guest) G.coop.strike(him(), 60, true);
        else { him().fighter.hp = 0; G.killPerson(him()); }
        await until(() => !him() || him().dead, 400);
      }
      return !him() || him().dead;
    });
    await until(ben, "G.status.dialog", 12000);
    const search = await playOut(ben, "killed_4|killed_10|killed_11|Story_exit", 60000);
    await ann.waitForTimeout(1200);
    const papers = await look(() => (window as any).G.session.player.get("Items.Story_Gramota"));
    check("his papers are found, and both have them", fight && fell && search.over && papers.every((n) => Number(n) >= 1), { fight, fell, search, papers });
    await same("after the papers");

  });

  await part("convoy", async () => {
    let now = await quest();
    if (now.some((n) => n.line !== "" || !n.at.startsWith("falaise"))) {
      // On its own: as finding the papers leaves the story.
      await ann.evaluate(() => (window as any).setup("falaise-oiseau"));
      await enter(ben, "Falaise_de_fleur_port_01");
      await ann.waitForTimeout(6000);
      await playOut(ann, "^$", 30000);
      await ann.evaluate(() => {
        const { G } = window as any;
        const { vm, player } = G.session;
        player.set("quest.main_line", "").set("quest.Story_1stTaskPayment", "7000"); // as the report leaves it
        const wait = "quest.Story_ReturnToFFPortToFindBoon.win_condition"; // Amiel Berangere_dialog.c, "First time"
        player.set(`${wait}.l1`, "location").set(`${wait}.l1.location`, "Falaise_de_Fleur_port_01").set(wait, "Story_ReturnToFFPortToFindBoon");
        G.session.around(() => vm.call("GiveItem2Character", [player, "Story_Gramota"]));
        vm.call("ChangeCharacterAddress", [G.session.characterAt(G.session.indexOf("Virgile Boon")), "Falaise_de_Fleur_port_01", "goto1"]);
      });
      await ann.waitForTimeout(1500);
      await enter(ann, "Falaise_de_fleur_tavern");
      await enter(ben, "Falaise_de_fleur_tavern");
    }
    await come("Falaise_de_fleur_port_01");
    await ann.waitForTimeout(3000);
    const stood = await speak(ann, "Virgile Boon", "Node_|Quest_exit");
    // The harbour master has to see the papers first, and it is the other one who takes them there.
    await enter(ben, "Head_port_house");
    const master = await speak(ben, "Turpin Cabanel", "Story_|node_");
    await ann.waitForTimeout(1200);
    const gone = await look(() => (window as any).G.session.player.get("Items.Story_Gramota"));
    check("one hands in the papers, and they are gone from both", master.trail.includes("Story_Convoy") && gone.every((n) => !Number(n)), { stood, master, gone });
    // Boon asks for the ship of the one who speaks to him to lie in this port.
    await ann.evaluate(() => { const { G } = window as any; G.session.player.set("location.from_sea", "Falaise_de_Fleur_port_01"); });
    const boon = await speak(ann, "Virgile Boon", "Node_|Quest_exit");
    check("and Boon comes along with the one he met before", boon.trail.includes("Quest_exit"), boon);
    const sea = (page: Page, island: string) => page.evaluate(async (island) => {
      const { G, until, wait } = window as any;
      void G.enterSea(island, "reload_1");
      const ok = await until(() => G.helm && !G.loading, 40000);
      if (G.flagship) G.flagship.invulnerable = true; // the fort's guns are not this test's
      await wait(1500);
      return { ok, place: G.coop.place };
    }, island);
    const ships = () => look(() => {
      const { G } = window as any;
      return { ships: G.enemies.filter((e: any) => !e.war.sinking).map((e: any) => ({ who: String(e.captain?.get("id")), friend: !!e.friend, hostile: !!e.hostile, by: e.by })), mates: [1, 2, 3].map((i) => Number(G.session.player.get(`Fellows.Companions.id${i}`) || -1)).filter((i) => i >= 0).length };
    });
    await sea(ann, "FalaiseDeFleur");
    await sea(ben, "FalaiseDeFleur");
    await until(ben, "G.enemies.filter((e) => e.friend).length === 2", 20000); // her model has to be fetched first
    const out1 = await ships();
    const his = (s: { ships: { who: string; friend: boolean; hostile: boolean }[] }) => s.ships.filter((e) => e.who === "Virgile Boon");
    // A friend's ships are not known by their captains here: Ben sees Ann's own and one more of hers.
    check("Boon sails along with the one who hired him, for both to see", his(out1[0]).length === 1 && !his(out1[0])[0].hostile && out1[0].mates === 1 && out1[1].mates === 0 && out1[1].ships.filter((e: any) => e.friend).length === 2, out1);
    await same("on the way out");
    // To Redmond, and the one he does not sail with is there first.
    for (const p of both) await p.evaluate(async () => { const { G, until } = window as any; await G.enterMap(); await until(() => G.mapShip && !G.loading, 20000); });
    await sea(ben, "Redmond");
    await sea(ann, "Redmond");
    await ann.waitForTimeout(2000);
    const out2 = await ships();
    check("off Redmond there is one Boon, an enemy to both, and nobody's companion", out2.every((s) => his(s).length === 1 && his(s)[0].hostile && s.mates === 0 && s.ships.length === 2), out2);
    await shoot("oiseau");
    const sunk = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      const boon = () => G.enemies.find((e: any) => e.captain?.get("id") === "Virgile Boon");
      let volleys = 0;
      for (; volleys < 80 && boon() && !boon().war.sinking; volleys++) {
        // Broadsides that all go home: the guns' own damage, without the hour of sailing.
        for (let i = 0; i < 8; i++) boon().war.hit(G.flagship.gun, G.flagship.charge);
        await wait(120);
      }
      return { volleys, done: await until(() => G.session.player.get("quest.Story_1stTaskComplete") === "Complete", 20000) };
    });
    await ann.waitForTimeout(1500);
    now = await quest();
    check("sunk by the one, she counts for both", sunk.done && now.every((n) => n.first === "Complete"), { sunk, now });
    await same("after the Oiseau");

    await come("Redmond_Residence", "", [ben, ann]);
    await playOut(ben); // on its own, Rheims is still with the governor
    const owed = await quest();
    const promised = () => ann.evaluate(() => Number((window as any).G.session.player.get("quest.Story_1stTaskPayment")));
    let sum = await promised();
    let paid = await speak(ann, "Robert Christopher Silehard", "quest lines|Story_");
    if (paid.trail.includes("meeting")) { // on its own, they had not met: he makes his offer first
      sum = await promised();
      paid = await speak(ann, "Robert Christopher Silehard", "quest lines|Story_");
    }
    await ann.waitForTimeout(1200);
    now = await quest();
    check("Silehard pays both what he owes, and gives both the next task", now.every((n, i) => sum > 0 && n.money === owed[i].money + sum && n.book.includes("story_2ndtask")), { sum, paid, owed, now });
    await come("Redmond_port", "", [ben, ann]);
    const glover = await look(() => { const { G } = window as any; return G.people.some((p: any) => p.def.id === "Ewan Glover"); });
    check("Glover is waiting in the port for both", glover.every(Boolean), glover);
    await same("after the second task");
  });

  await part("arrest", async () => {
    await ann.evaluate(() => (window as any).setup("redmond-tavern"));
    await enter(ben, "Quest_redmond_tavern");
    await until(ben, "G.coop.avatars.size === 1", 10000);
    await ann.waitForTimeout(6000); // the walk lets go of whoever a scene had held for so long
    // From where the soldiers come in.
    await ann.evaluate(() => { const { G } = window as any; G.session.vm.entry("CompleteQuestName", ["prepare_to_battle_in_quest_redmond_tavern"]); });
    const kicked = await until(ann, "G.status.dialog", 20000);
    const crowd = async () => (await look(() => { const { G } = window as any; return G.people.filter((p: any) => !p.dead).map((p: any) => G.coop.keyOf(p)).sort() as string[]; }));
    await ben.waitForTimeout(1500);
    const [a, b] = await crowd();
    const stand = await look(() => { const { G } = window as any; return { at: G.location?.id, map: !!G.mapShip, place: G.coop.place, guest: G.coop.guest, owners: G.coop.link.owners, loading: G.loading, asked: [...G.coop.loading], friends: G.coop.avatars.size }; });
    check("the soldiers the scene makes are there for both", kicked && a.length > 5 && JSON.stringify(a) === JSON.stringify(b), { kicked, a, b, stand });
    const words = await ann.evaluate(async () => {
      const { G, wait, until } = window as any;
      const nodes: string[] = [];
      const fighting = () => G.people.some((p: any) => p.hostile);
      for (const t = performance.now(); performance.now() - t < 40000 && !fighting(); await wait(120)) {
        if (!G.status.dialog) continue;
        nodes.push(G.status.dialog.links[0]?.go);
        G.chooseAnswer(0);
      }
      return { nodes, fight: fighting() };
    });
    const foes = await until(ben, "G.people.some((p) => p.hostile)", 5000);
    check("it comes to a fight for both", words.fight && foes, { words, foes });
    await shoot("tavern");
    // Danielle is not to die here, whoever hits her and however hard.
    const spared = await ben.evaluate(async () => {
      const { G, wait } = window as any;
      const her = G.people.find((p: any) => p.def.id === "Danielle");
      her.fighter.hp = 0;
      G.hurt(her, true, null, 500);
      await wait(1200);
      return { dead: her.dead, hp: her.fighter.hp };
    });
    const hers = await ann.evaluate(() => { const p = (window as any).G.people.find((x: any) => x.def.id === "Danielle"); return { dead: p.dead, hp: p.fighter.hp }; });
    check("a guest's stray blow cannot kill one the story keeps alive", !spared.dead && !hers.dead && hers.hp > 0, { spared, hers });
    // Ben, the guest, strikes the soldiers down: Ann's game has to count them.
    const won = await ben.evaluate(async () => {
      const { G, until, wait } = window as any;
      let struck = 0;
      const foes = () => G.people.filter((p: any) => /^soldier/.test(p.def.id) && !p.dead);
      for (const t = performance.now(); foes().length && performance.now() - t < 20000; await wait(200)) {
        for (const p of foes()) { G.coop.strike(p, 60, true); struck++; }
      }
      return { struck, left: foes().length };
    });
    const line = await Promise.all(both.map((p) => until(p, 'G.session.player.get("quest.main_line") === "fawn_death"', 12000)));
    check("the guest's blows win it for both", !won.left && line.every(Boolean), { won, line });
    await same("after the fight");
    const jailed = await ann.evaluate(async () => {
      const { G, until, wait } = window as any;
      const nodes: string[] = [];
      for (const t = performance.now(); performance.now() - t < 60000 && G.coop.place !== "redmond_prison"; await wait(120)) {
        if (!G.status.dialog) continue;
        nodes.push(G.status.dialog.links[0]?.go);
        G.chooseAnswer(0);
      }
      return { nodes, at: G.coop.place };
    });
    const too = await until(ben, 'G.coop.place === "redmond_prison" && !G.loading && G.coop.avatars.size === 1', 20000);
    check("both are thrown into jail", jailed.at === "redmond_prison" && too, { jailed, too });
    const warder = await until(ann, 'G.status.dialog && G.speaker.def.id === "Edgar Attwood"', 25000);
    await until(ben, 'G.session.player.get("quest.main_line") === "prison"', 4000);
    const cell = await look(() => { const { G } = window as any; const { player } = G.session; return { line: player.get("quest.main_line"), blade: player.get("equip.blade"), pos: [G.player.pos.x, G.player.pos.z].map((v: number) => +v.toFixed(1)) }; });
    check("the warder comes, and the story stands at the jail for both", warder && cell.every((c) => c.line === "prison"), { warder, cell });
    check("both are in the cell, without their blades", Math.hypot(cell[0].pos[0] - cell[1].pos[0], cell[0].pos[1] - cell[1].pos[1]) < 4 && cell.every((c) => !c.blade), cell);
    await shoot("jail");
    await same("in jail");
    await ann.evaluate(() => { const { G } = window as any; G.closeDialog(); G.session.events.run("CompleteQuestName", ["blaze_exit_from_cam_complete"]); });
    const armed = await Promise.all(both.map((p) => until(p, 'G.session.player.get("equip.blade") && !G.session.player.path("equip.disabled_group.blade", false)', 5000)));
    check("and both have them back when they are let out", armed.every(Boolean), armed);
  });
} catch (e) {
  check("the test runs to its end", false, e instanceof Error ? e.message : String(e));
}
await finish();

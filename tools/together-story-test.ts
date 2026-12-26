import { args, check, crew, errors, finish, out, playOut, unlike } from "./together-pair";

/**
 * Where the main quest leans on there being one player, with two: Danielle's turn as the player, a fight whose end the
 * story waits for, two scenes at once, and a player who drops out in the middle of one.
 * Names of parts run only those: danielle, fight, scenes, delay, belongings, talk, side, purse, things, shop, map, hide, gone. --show to watch.
 */
const wanted = args.filter((a) => !a.startsWith("--"));
const part = async (name: string, work: () => Promise<void>) => {
  if (wanted.length && !wanted.includes(name)) return;
  errors.length = 0;
  try {
    await work();
  } catch (e) {
    check(`[${name}] runs to its end`, false, e instanceof Error ? e.message : String(e));
  }
  const real = errors.filter((e) => name !== "gone" || !/lost the server/.test(e));
  if (real.length) check(`[${name}] no errors`, false, [...new Set(real)].slice(0, 4));
};

try {
  const [ann, ben] = await crew();
  const both = [ann, ben];
  /** Both into a place, Ann first, so that she runs it. */
  const meet = async (place: string, group = "reload", locator = "reload1") => {
    for (const page of both) {
      await page.evaluate(async ([place, group, locator]) => {
        const { G, until, wait } = window as any;
        await until(() => !G.loading && !G.fade, 20000);
        await wait(700);
        G.closeDialog();
        G.orders.clear();
        G.travel = null;
        if (G.location?.id.toLowerCase() !== place.toLowerCase()) await G.enter(place, group, locator);
        await until(() => !G.loading, 20000);
      }, [place, group, locator]);
    }
    for (const page of both) await page.evaluate(async () => { const { G, until } = window as any; await until(() => G.coop.avatars.size === 1, 10000); });
  };
  const own = () => ben.evaluate(() => {
    const p = (window as any).G.session.player;
    return { id: p.get("id"), name: p.get("name"), money: p.get("money"), blade: p.get("Items.blade1"), equip: p.get("equip.blade"), line: p.get("quest.main_line"), quests: p.path("quest", false)?.children.size ?? 0, at: p.get("location") };
  });

  await part("danielle", async () => {
    await meet("Douwesen_town_exit");
    await ann.evaluate(() => (window as any).G.session.player.set("money", 111));
    await ben.evaluate(() => { const p = (window as any).G.session.player; p.set("money", 5432).set("Items.blade1", 1).set("equip.blade", "blade1"); });
    const before = await own();
    await ann.evaluate(() => { 
      const { G } = window as any;
      const rheims = G.session.characterAt(G.session.indexOf("Raoul Rheims"));
      G.session.vm.call("LAi_SetActorType", [rheims]); // as danielle_with_rheims_runaway_complete leaves him
      G.session.vm.call("ChangeCharacterAddress", [rheims, "Rheims_house_inside", "goto1"]);
      G.session.events.run("CompleteQuestName", ["dagger_3"]);
    });
    const swapped = await ann.evaluate(async () => { const { G, until } = window as any; await until(() => G.location?.id.toLowerCase() === "rheims_house_inside" && !G.loading, 30000); return { id: G.session.player.get("id"), at: G.location?.id }; });
    await ben.evaluate(async () => { const { G, until } = window as any; await until(() => G.location?.id.toLowerCase() === "rheims_house_inside" && !G.loading && G.coop.avatars.size === 1, 30000); });
    await ben.waitForTimeout(2500);
    const during = await own();
    check("[danielle] Ann plays Danielle in Rheims's house", swapped.id.toLowerCase() === "danielle" && swapped.at.toLowerCase() === "rheims_house_inside", swapped);
    check("[danielle] Ben is with her, still himself, with his own things", during.id === before.id && during.name === before.name && during.money === before.money && during.blade === "1" && during.equip === "blade1" && during.at.toLowerCase() === "rheims_house_inside" && during.quests > 3, { before, during });
    const lying = await ben.evaluate(() => (window as any).G.people.filter((p: any) => p.def.id === "Blaze").length);
    check("[danielle] and sees Blaze lying there", lying === 1, lying);
    const scene = await playOut(ann, "^$", 120000);
    await ann.evaluate(async () => { const { G, until } = window as any; await until(() => G.session.player.get("id") === "Blaze" && !G.loading, 40000); });
    await ben.waitForTimeout(4000);
    const after = await own();
    const annNow = await ann.evaluate(() => { const p = (window as any).G.session.player; return { id: p.get("id"), money: p.get("money"), line: p.get("quest.main_line") }; });
    check("[danielle] Ann is Blaze again when it is over", annNow.id === "Blaze" && annNow.line === "danielle_speak_with_almost_dead_rheims_complete", { annNow, scene });
    check("[danielle] Ben has kept his own", after.id === before.id && after.name === before.name && Number(after.money) >= 5432 && after.blade === "1" && after.line === annNow.line, after);
    const differ = await unlike(ann, ben);
    check("[danielle] and both hold the same story", !differ.length, { count: differ.length, differ: differ.slice(0, 6) });
  });

  await part("fight", async () => {
    await meet("Oxbay_town");
    const waiting = () => (window as any).G.session.vm.globals.get("lai_grp_relations").path("quests").children.size;
    await ann.evaluate(() => { const { G } = window as any; G.session.vm.call("LAi_group_SetCheck", ["COOP_FOES", "coop_test_none"]); });
    const taken = await ben.evaluate(async () => (window as any).G.coop.take());
    await ann.waitForTimeout(800);
    const [a, b] = [await ann.evaluate(waiting), await ben.evaluate(waiting)];
    check("[fight] who takes a place over waits for the end of its fight, and only they do", taken && a === 0 && b === 1, { taken, a, b });
  });

  await part("scenes", async () => {
    await meet("Oxbay_town");
    // Ann is on her way into a scene, and Ben gets one of his own meanwhile.
    await ann.evaluate(() => (window as any).G.session.vm.globals.set("squestnameafterreload", "coop_test_none"));
    await ben.waitForTimeout(1500);
    const free = await ben.evaluate(() => String((window as any).G.session.vm.globals.get("squestnameafterreload")));
    check("[scenes] a friend's scene does not shut out this player's own", free === "_", free);
    await ann.evaluate(() => (window as any).G.session.vm.globals.set("squestnameafterreload", "_"));
  });

  await part("delay", async () => {
    await meet("Oxbay_town");
    // Due in the game that does not run the place: it takes the place before it goes on.
    const ran = await ben.evaluate(async () => {
      const { G, until } = window as any;
      if (!G.coop.guest) return { guest: false };
      let guest: boolean | null = null;
      const { vm } = G.session;
      const real = vm.natives.get("questcomplete");
      vm.natives.set("questcomplete", (m: any, args: any[]) => { if (String(args[0]) === "coop_test_none") guest = G.coop.guest; return real(m, args); });
      G.session.events.run("LAi_QuestDelay", ["coop_test_none", 1]);
      await until(() => guest !== null, 15000);
      vm.natives.set("questcomplete", real);
      return { guest };
    });
    check("[delay] what the story has due is done by the one who runs the place", ran.guest === false, ran);
  });

  await part("belongings", async () => {
    await meet("Muelle_port");
    const things = (page: typeof ann) => page.evaluate(() => { const { player } = (window as any).G.session; return { type: player.get("Ship.Type"), ship: player.get("Ship.Name"), money: Number(player.get("Money")) }; });
    await ann.evaluate(() => { const { player } = (window as any).G.session; player.set("Ship.Name", "Ann's own").set("Money", 900).set("tempmoney", 900); });
    await ben.evaluate(() => { const { player } = (window as any).G.session; player.set("Ship.Name", "Ben's own").set("Money", 300); });
    const [a, b] = [await things(ann), await things(ben)];
    await ann.evaluate(() => { const { G } = window as any; G.onVideo = null; G.session.events.run("QuestComplete", ["storm_complete"]); });
    const without = await things(ann);
    await meet("Muelle_port");
    await ben.evaluate(() => { const { G } = window as any; G.session.events.run("QuestComplete", ["Story_BlazeLeavesDanielleRoom"]); });
    await ann.evaluate(async () => { const { G, until } = window as any; await until(() => G.session.player.get("Ship.Name") === "Ann's own" && !G.loading, 25000); });
    const [a2, b2] = [await things(ann), await things(ben)];
    check("[belongings] the storm takes Ann's ship and money", without.ship !== a.ship && without.money === 0, { a, without });
    check("[belongings] Ben ends the chapter with his own", b2.ship === b.ship && b2.type === b.type && b2.money === b.money, { b, b2 });
    check("[belongings] and Ann has hers back", a2.ship === a.ship && a2.type === a.type && a2.money === 900, { a, a2 });
  });

  const line = (page: typeof ann) => page.evaluate(() => { const { G } = window as any; const d = G.status.dialog; return d && { text: d.text, links: d.links.length, theirs: G.coop.sharing }; });
  const settle = (page: typeof ann, test: string, ms = 10000) => page.evaluate(`until(() => { try { return ${test}; } catch { return false; } }, ${ms})`) as Promise<boolean>;

  await part("talk", async () => {
    await meet("Redmond_town_01");
    // Someone has something to say, far from Ann and near Ben.
    const near = await ann.evaluate(() => {
      const { G } = window as any;
      const [ben] = G.coop.avatars.values();
      G.coop.link.tell(ben.remote, "nothing");
      const who = G.people.find((p: any) => p.sheet && p.walker && !p.dead && p.sheet.get("Dialog.Filename"));
      const at = G.gotoPoints().sort((a: any, b: any) => Math.hypot(b.x - G.player.pos.x, b.z - G.player.pos.z) - Math.hypot(a.x - G.player.pos.x, a.z - G.player.pos.z))[0];
      return { id: who.def.id, at };
    });
    await ben.evaluate((at) => { const { G } = window as any; G.player.place(G.mesh, G.mesh.nearestPoint(at), 0); }, near.at);
    await ann.waitForTimeout(700);
    const went = await ann.evaluate(async ({ id, at }) => {
      const { G, until } = window as any;
      const who = G.people.find((p: any) => p.def.id === id);
      const beside = G.gotoPoints().filter((g: any) => Math.hypot(g.x - at.x, g.z - at.z) > 3).sort((a: any, b: any) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))[0];
      who.walker.teleport(beside);
      who.pos = who.walker.pos;
      who.sheet.set("chr_ai.type", "actor");
      G.orders.set(who.sheet, { kind: "dialog", to: G.session.player, quest: "Story_coop_talk_over", left: 40 });
      await until(() => G.status.dialog, 40000);
      const [ben] = G.coop.avatars.values();
      const far = (p: any) => +Math.hypot(p.x - who.pos.x, p.z - who.pos.z).toFixed(1);
      return { ben: far(ben.pos), ann: far(G.player.pos), links: G.status.dialog?.links.length };
    }, near);
    await settle(ben, "G.status.dialog");
    const [a, b] = [await line(ann), await line(ben)];
    check("[talk] the main quest's people go to the nearest player, and both are in on it", went.ben < 4 && went.ann > went.ben && !!a && b?.text === a.text && b?.links === a.links && b?.theirs === true, { went, a, b });
    await ben.waitForTimeout(700);
    const pick = await ben.evaluate(() => { const { G } = window as any; const d = G.status.dialog; const i = Math.max(0, d.links.findIndex((l: any) => !/exit/i.test(l.go))); G.chooseAnswer(i); return { said: d.links[i].text, go: d.links[i].go, was: d.text }; });
    await settle(ann, `!G.status.dialog || G.status.dialog.text !== ${JSON.stringify(pick.was)}`, 5000);
    await ann.waitForTimeout(400);
    const [a2, b2, note] = [await line(ann), await line(ben), await ann.evaluate(() => String((window as any).G.status.message ?? ""))];
    check("[talk] the friend's answer counts, for both, and says whose it was", a2?.text !== pick.was && a2?.text === b2?.text && note.startsWith("Ben: "), { pick, a2, b2, note });
    if (!a2) await ann.evaluate(async (id) => { const { G, until } = window as any; G.afterTalk = "Story_coop_talk_over"; await G.talk(G.people.find((p: any) => p.def.id === id)); await until(() => G.status.dialog, 5000); }, near.id);
    await settle(ben, "G.status.dialog");
    await ben.evaluate(() => (window as any).G.closeDialog());
    await ben.waitForTimeout(500);
    const [still, away] = [await line(ann), await line(ben)];
    check("[talk] one can leave it, and the other goes on", !!still && !away, { still, away });
    await ann.evaluate(() => (window as any).G.closeDialog());
    await ben.waitForTimeout(400);
    check("[talk] when it ends it ends for all", !(await line(ann)) && !(await line(ben)));
  });

  /** Ann goes up to someone who has nothing to do with the main quest, and Ben stands by. */
  const chat = async (place: string, test = "true") => {
    await meet(place);
    const id = await ann.evaluate(async (test) => {
      const { G, until } = window as any;
      const who = G.people.find((p: any) => p.sheet?.get("Dialog.Filename") && !p.dead && G.canTalkTo(p) && !G.storyTalk(p) && new Function("p", `return ${test}`)(p));
      G.player.place(G.mesh, G.mesh.nearestPoint(who.pos), 0);
      G.nearbyPerson = who;
      await G.interact();
      await until(() => G.status.dialog, 5000);
      return who.def.id;
    }, test);
    await ben.evaluate((id) => { const { G } = window as any; const who = G.people.find((p: any) => p.def.id === id); G.player.place(G.mesh, G.mesh.nearestPoint(who.pos), 0); }, id);
    await ben.waitForTimeout(1500);
    return id;
  };
  const box = (page: typeof ann) => page.evaluate(() => { const { G } = window as any; const prompt = String(G.overlayView(0).hud.prompt); return { shown: /Join .* talk/.test(prompt), join: prompt, text: G.coop.heard as string }; });

  await part("side", async () => {
    const id = await chat("Redmond_town_01");
    const [hers, his, offer] = [await line(ann), await line(ben), await box(ben)];
    check("[side] another talk opens for nobody else, but the game's own line says how to join", !!hers && !his && offer.shown && /^E/.test(offer.join) && !!offer.text?.includes(hers.text), { id, hers, his, offer });
    await ben.evaluate(() => (window as any).G.interact());
    await ben.waitForTimeout(500);
    const [joined, gone] = [await line(ben), await box(ben)];
    check("[side] E on it joins", joined?.text === hers?.text && joined?.theirs === true && !gone.shown, { joined, gone });
    await ann.evaluate(() => (window as any).G.closeDialog());
    await ben.waitForTimeout(500);
    check("[side] and both are out when it ends", !(await line(ben)) && !(await box(ben)).shown);
  });

  await part("purse", async () => {
    await chat("Redmond_town_01");
    const money = (page: typeof ann) => page.evaluate(() => Number((window as any).G.session.player.get("Money")));
    await ann.evaluate(() => (window as any).G.session.player.set("Money", 40));
    await ben.evaluate(async () => { const { G, wait } = window as any; G.session.player.set("Money", 900); await G.interact(); await wait(700); });
    await ann.evaluate(() => {
      const { G } = window as any;
      const { session } = G;
      const real = session.choose;
      session.choose = () => { // an answer that costs 100, and gives everyone 7 back
        session.choose = real;
        session.around(() => { session.vm.entry("AddMoneyToCharacter", [session.player, -100]); session.vm.entry("AddMoneyToCharacter", [session.player, 7]); });
        return { text: "Paid.", links: [{ text: "Bye", go: "exit" }] };
      };
    });
    await ben.evaluate(() => (window as any).G.chooseAnswer(0));
    await settle(ben, 'G.status.dialog?.text === "Paid."', 5000);
    await ben.waitForTimeout(800);
    const purses = [await money(ann), await money(ben)];
    check("[purse] whoever answers pays, and a reward is for both", purses[0] === 47 && purses[1] === 807, purses);
    await ann.evaluate(() => (window as any).G.closeDialog());
  });

  await part("things", async () => {
    await meet("Oxbay_town");
    const has = (page: typeof ann) => page.evaluate(() => (window as any).G.session.player.get("Items.gov_letter"));
    await ann.evaluate(() => (window as any).G.session.player.set("Items.gov_letter", 1).set("Items.potion1", 9));
    await ben.waitForTimeout(1500);
    const both1 = [await has(ann), await has(ben)];
    const potions = await ben.evaluate(() => (window as any).G.session.player.get("Items.potion1"));
    await ben.evaluate(() => (window as any).G.session.vm.call("TakeItemFromCharacter", [(window as any).G.session.player, "gov_letter"]));
    await ann.waitForTimeout(1500);
    const both2 = [await has(ann), await has(ben)];
    check("[things] what a quest needs is everyone's, whoever finds it or hands it in, and nothing else is", both1.join() === "1,1" && potions !== "9" && both2.every((n) => !Number(n)), { both1, potions, both2 });
  });

  await part("shop", async () => {
    await meet("Redmond_store");
    const asked = await ann.evaluate(async () => {
      const { G, until } = window as any;
      const who = G.people.find((p: any) => /merchant/i.test(p.def.type)) ?? G.people[0];
      G.player.place(G.mesh, G.mesh.nearestPoint(who.pos), 0);
      G.nearbyPerson = who;
      await G.interact();
      await until(() => G.status.dialog, 5000);
      return who.def.id;
    });
    await ben.evaluate(async (id) => { const { G, until } = window as any; const who = G.people.find((p: any) => p.def.id === id); G.player.place(G.mesh, G.mesh.nearestPoint(who.pos), 0); await until(() => G.coop.offered, 6000); await G.interact(); await until(() => G.status.dialog, 4000); }, asked);
    const trail: string[] = [];
    for (let i = 0; i < 8; i++) {
      await ben.waitForTimeout(650);
      const go = await ben.evaluate(() => {
        const { G } = window as any;
        const links = G.status.dialog?.links ?? [];
        if (!links.length) return "";
        const at = Math.max(0, links.findIndex((l: any) => /store|trade|shop|goods/i.test(l.go)));
        G.chooseAnswer(at);
        return links[at].go;
      });
      if (!go) break;
      trail.push(go);
    }
    const open = await Promise.all(both.map(async (p) => { await settle(p, "G.shops.ui.open", 3000); return p.evaluate(() => (window as any).G.shops.ui.open); }));
    check("[shop] what a friend asks to see opens for the friend", !open[0] && open[1], { asked, trail, open });
    await ben.evaluate(() => (window as any).G.shops.ui.close());
    await ann.evaluate(() => (window as any).G.closeDialog());
  });

  await part("map", async () => {
    await meet("Oxbay_town");
    const open = await ann.evaluate(async () => {
      const { G, until } = window as any;
      document.querySelector("#view")!.requestPointerLock();
      dispatchEvent(new KeyboardEvent("keydown", { code: "KeyM", key: "m", cancelable: true }));
      return until(() => !document.querySelector<HTMLElement>("#landmap")!.hidden && document.querySelector("#landmap .sheet"), 8000);
    });
    const chart = (name: string) => ann.evaluate(async () => {
      const { wait } = window as any;
      await wait(1500);
      const e = document.querySelector<HTMLElement>("#landmap .friend");
      return { title: document.querySelector("#landmap .title span")!.textContent, name: e?.querySelector("b")?.textContent, arrow: !!e?.querySelector("svg"), ring: !!e?.querySelector(".ring"), left: e?.style.left, top: e?.style.top, crew: document.querySelector("#landmap .crew")!.textContent };
    }).then(async (seen) => (await ann.screenshot({ path: `${out}/together-map-${name}.png` }), seen));
    const first = await chart("town");
    await ben.evaluate(() => { const { G } = window as any; const p = G.gotoPoints().sort((a: any, b: any) => Math.hypot(b.x - G.player.pos.x, b.z - G.player.pos.z) - Math.hypot(a.x - G.player.pos.x, a.z - G.player.pos.z))[0]; G.player.place(G.mesh, G.mesh.nearestPoint(p), 0); });
    const moved = await chart("moved");
    check("[map] a friend in the same place is on the map on M, and moves on it", !!open && first.name === "Ben" && first.arrow && moved.arrow && (first.left !== moved.left || first.top !== moved.top) && /Ben: Oxbay/.test(first.crew ?? ""), { first, moved });
    await ben.evaluate(async () => { const { G } = window as any; await G.enter("Oxbay_Tavern", "reload", "reload1"); });
    const inside = await chart("tavern");
    check("[map] one who has gone in somewhere is at its door", inside.ring && inside.name === "Ben" && /tavern/i.test(inside.crew ?? ""), inside);
    await ben.evaluate(async () => { const { G } = window as any; await G.enterMap({ x: 60, z: 120, yaw: 0.6 }); });
    await ann.evaluate(async () => { const { wait } = window as any; for (let i = 0; i < 3; i++) { document.querySelector("#landmap")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); await wait(500); } });
    const afar = await chart("world");
    check("[map] and one at sea is on the world's", afar.arrow && afar.name === "Ben" && /at sea/.test(afar.crew ?? ""), afar);
    await ann.evaluate(() => dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", cancelable: true })));
  });

  await part("hide", async () => {
    await meet("Oxbay_shipyard");
    // One with their back to a wall, the other in first person: neither has their own body in sight before the scene.
    await ann.evaluate(() => { const { G } = window as any; G.cameraGap = 0.1; });
    await ben.evaluate(() => { const { G } = window as any; G.zoomCamera(-100000); });
    await ann.evaluate(() => {
      const { G } = window as any;
      const { vm, player } = G.session;
      const who = (id: string) => G.session.characterAt(G.session.indexOf(id));
      for (const one of [player, who("Counterspy"), who("Oweyn McDorey")]) vm.call("LAi_SetActorType", [one]); // as the talk before it leaves them
      G.session.events.run("CompleteQuestName", ["Blaze_and_Counterspy_exit_from_shipyard"]);
    });
    const hid = await settle(ben, "G.coop.seated?.hidden && G.friendCamera", 15000);
    await ben.evaluate(() => { const { G } = window as any; G.input.forward = true; }); // no walking out in front of the soldiers
    await ann.waitForTimeout(5000);
    const see = (page: typeof ann) => page.evaluate(() => { const { G } = window as any; const { x, y, z } = G.camera.position; return { camera: [x, y, z].map((n) => +n.toFixed(2)), pos: [G.player.pos.x, G.player.pos.y, G.player.pos.z].map((n) => +n.toFixed(2)), clip: G.character.animator.actionName, inSight: [G.character, ...[...G.coop.avatars.values()].map((p: any) => p.character)].filter((c: any) => c.group.parent && c.group.visible && c.body.every((m: any) => m.visible)).length, nearest: +Math.min(...[...G.people.filter((p: any) => !p.dead).map((p: any) => p.pos), ...[...G.coop.avatars.values()].map((p: any) => p.pos)].map((p: any) => Math.hypot(p.x - G.player.pos.x, p.y - G.player.pos.y, p.z - G.player.pos.z))).toFixed(2), soldiers: G.people.filter((p: any) => /fra_arrester/i.test(p.def.id)).length }; });
    const [a, b] = [await see(ann), await see(ben)];
    await Promise.all(both.map((p, i) => p.screenshot({ path: `${out}/together-hide-${i}.png` })));
    const apart = (p: number[], q: number[]) => Math.hypot(...p.map((n, i) => n - q[i]));
    check("[hide] all hide in one place, in sight of all, each on a spot of their own, and see the scene through its own camera", hid && a.inSight === 2 && b.inSight === 2 && a.nearest > 0.5 && b.nearest > 0.5 && apart(a.camera, b.camera) < 0.3 && apart(a.pos, b.pos) < 2 && /^sit/i.test(b.clip) && b.soldiers === a.soldiers, { a, b });
    await ben.evaluate(() => { const { G } = window as any; G.input.forward = false; G.zoomCamera(100000); });
    const free = await settle(ben, "!G.coop.seated && !G.friendCamera", 45000);
    const talk = (await settle(ann, "G.status.dialog", 15000)) && (await settle(ben, "G.status.dialog", 5000));
    // And four of them, by the same list in every game.
    const spots = await ben.evaluate(() => { const { G } = window as any; const { pos, bodyYaw } = G.player; return [0, 1, 2].map((turn) => G.coop.spotBy({ x: 0.72, y: 2.86, z: -1.25 }, bodyYaw, turn)).concat({ x: 0.72, y: 2.86, z: -1.25 }).map((p: any) => [p.x, p.z].map((n: number) => +n.toFixed(2))); });
    const gaps = spots.flatMap((p, i) => spots.slice(i + 1).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
    check("[hide] there is a spot for each of four", Math.min(...gaps) >= 0.6, { spots, least: Math.min(...gaps) });
    const [a2, b2] = [await see(ann), await see(ben)];
    check("[hide] they come out together, and are both in on what follows", free && talk && apart(a2.pos, b2.pos) < 4 && Math.abs(a2.pos[1] - b2.pos[1]) < 1, { free, talk, a2, b2 });
    await ann.evaluate(() => (window as any).G.closeDialog());
  });

  await part("gone", async () => {
    await meet("Oxbay_town");
    await ann.evaluate(() => { const { G } = window as any; G.session.vm.globals.set("coop_ran", ""); G.session.events.run("LAi_QuestDelay", ["coop_test_none", 8]); G.session.vm.call("LAi_group_SetCheck", ["COOP_FOES", "coop_test_none"]); });
    await ann.waitForTimeout(1500);
    // In the middle of a talk the story waits for.
    await ann.evaluate(async () => { const { G, until } = window as any; await G.talk(G.people.find((p: any) => p.sheet?.get("Dialog.Filename") && !p.dead)); G.afterTalk = "coop_talk_over"; await until(() => G.status.dialog, 5000); });
    await ann.evaluate(() => { const { G } = window as any; const who = G.session.indexOf("Virgile Boon"); G.session.vm.call("SetCompanionIndex", [G.session.player, -1, who]); });
    await ben.evaluate(async () => { const { G, until } = window as any; const [friend] = G.coop.avatars.values(); G.player.place(G.mesh, G.mesh.nearestPoint(friend.pos), 0); await until(() => G.coop.offered || G.coop.sharing, 5000); if (!G.coop.sharing) await G.interact(); });
    const during = (await settle(ben, "G.status.dialog")) && (await line(ben));
    await ann.waitForTimeout(1000);
    await ann.evaluate(() => (window as any).T.link.close()); // the line cut, with no time to say anything
    const got = await ben.evaluate(async () => {
      const { G, until } = window as any;
      const due = () => [...G.session.vm.globals.get("lai_questdelays").children.values()].map((d: any) => d.get("quest"));
      await until(() => due().includes("coop_test_none") && G.coop.link.others.length === 0, 15000);
      return { due: due(), guest: G.coop.guest, fights: G.session.vm.globals.get("lai_grp_relations").path("quests").children.size, host: G.coop.link.host === G.coop.link.id };
    });
    check("[gone] whoever is left goes on with what the other's game had under way", got.due.includes("coop_test_none") && !got.guest && got.fights === 1 && got.host, got);
    const on = (await settle(ben, "G.status.dialog && !G.coop.sharing")) && (await ben.evaluate(() => { const { G } = window as any; return { text: G.status.dialog.text, quest: G.afterTalk }; }));
    const sails = await ben.evaluate(() => { const { G } = window as any; return [1, 2, 3].map((i) => Number(G.session.player.get(`Fellows.Companions.id${i}`) || -1)).includes(G.session.indexOf("Virgile Boon")); });
    check("[gone] and with the companion who sailed with them", sails, sails);
    check("[gone] and with the talk they were in", !!during && !!on && on.quest === "coop_talk_over", { during, on });
  });
} catch (e) {
  check("the test runs to its end", false, e instanceof Error ? e.message : String(e));
}
await finish();

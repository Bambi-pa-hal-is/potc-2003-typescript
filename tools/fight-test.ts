import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Headless checks of holding block, being dead, and talking without stopping the world. */
const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
// tsx wraps named functions in a helper that the page does not have.
await fakePointerLock(page);
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 120000 });

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${detail === undefined ? "" : JSON.stringify(detail)}`);
};

const result = await page.evaluate(async () => {
  const g = (window as any).potc;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async (test: () => boolean, ms: number) => {
    const t0 = performance.now();
    while (!test() && performance.now() - t0 < ms) await wait(30);
    return test();
  };
  const clip = () => g.character.animator.actionName;
  await g.enter("Oxbay_town", "reload", "reload1");

  // A held block stays up, and goes down on release.
  g.toggleFight();
  await until(() => !g.oneShot, 4000);
  g.block(true);
  await wait(1500);
  const held = { clip: clip(), blocking: g.fighter.blocking };
  const start = g.character.animator.time;
  g.attack();
  await wait(100);
  const noSwing = clip();
  g.block(false);
  await wait(400);
  const released = { clip: clip(), blocking: g.fighter.blocking };

  // A blocked strike from equals does nothing, and the guard survives the reaction clip.
  const s = g.people.find((p: any) => !p.dead && p.armed);
  const { x, y, z } = s.pos;
  g.player.place(g.mesh, { x: x + 1.2, y, z }, -Math.PI / 2);
  s.yaw = Math.atan2(g.player.pos.x - s.pos.x, g.player.pos.z - s.pos.z);
  g.fighter.hp = g.fighter.maxHp;
  s.fighter.fencing = g.fighter.fencing; // skill above yours pierces a block, as it should
  g.block(true);
  await until(() => g.fighter.blocking, 2000);
  const before = g.fighter.hp;
  let reacted = false;
  for (let i = 0; i < 3; i++) {
    s.yaw = Math.atan2(g.player.pos.x - s.pos.x, g.player.pos.z - s.pos.z); // a guard at peace faces as the post does
    g.npcStrike(s);
    reacted ||= clip() === "block_hit";
    await wait(120);
    if (!g.fighter.blocking) break;
  }
  const guarded = { before, after: g.fighter.hp, reacted, stillBlocking: g.fighter.blocking };
  await until(() => clip() === "block", 2000);
  const backToBlock = clip();
  g.block(false);

  // An NPC block lasts as long as NPCharacter says, not one frame.
  s.hostile = true;
  g.groups.attack(g.me, s);
  s.bladeOut = true;
  s.acting = false;
  s.cooldown = 99;
  s.fighter.blocking = true;
  s.blockTime = 1;
  s.character.animator.play("block");
  await wait(500);
  const npcBlock = { blocking: s.fighter.blocking, clip: s.character.animator.actionName };
  s.blockTime = 0.01;
  await wait(300);
  const npcDone = s.fighter.blocking;

  // Talking: the speaker stops, others carry on, and the player's input is dead.
  g.groups.restore();
  s.hostile = false;
  await wait(100);
  await g.enter("Oxbay_town", "reload", "reload1");
  const talker = g.people.find((p: any) => !p.dead && p.walker && p.def.type === "Citizen" && p.def.attrs.has("dialog.filename"));
  const others = g.people.filter((p: any) => p !== talker && p.walker && p.def.type === "Citizen");
  talker.walker.wait = 0;
  await until(() => talker.walker.walking, 15000);
  const place = { ...talker.pos };
  g.player.place(g.mesh, { x: place.x + 1.2, y: place.y, z: place.z }, -Math.PI / 2);
  await g.talk(talker);
  const from = others.map((p: any) => ({ ...p.pos }));
  const pinned = { ...talker.pos };
  const clock = g.time.value;
  g.input.forward = true;
  const me = { ...g.player.pos };
  await wait(6000);
  const travelled = Math.max(...others.map((p: any, i: number) => Math.hypot(p.pos.x - from[i].x, p.pos.z - from[i].z)));
  const talk = {
    open: !!g.status.dialog,
    speakerMoved: Math.hypot(talker.pos.x - pinned.x, talker.pos.z - pinned.z),
    othersMoved: travelled,
    clock: g.time.value - clock,
    playerMoved: Math.hypot(g.player.pos.x - me.x, g.player.pos.z - me.z),
  };

  // Struck mid-conversation: only a death ends a talk (LAi_Character_Dead_Process).
  const guard = g.people.find((p: any) => !p.dead && p.armed);
  const gp = guard.pos;
  g.player.place(g.mesh, { x: gp.x + 1.2, y: gp.y, z: gp.z }, -Math.PI / 2);
  guard.yaw = Math.atan2(g.player.pos.x - gp.x, g.player.pos.z - gp.z);
  g.npcStrike(guard);
  await wait(200);
  const struck = { dialog: !!g.status.dialog, speaker: !!g.speaker };

  // Dead: no prompt, no talk, no standing up, then back on your feet.
  const citizen = g.people.find((p: any) => !p.dead && !p.armed && p.sheet);
  const cp = citizen.pos;
  g.player.place(g.mesh, { x: cp.x + 1.2, y: cp.y, z: cp.z }, -Math.PI / 2);
  guard.yaw = Math.atan2(g.player.pos.x - gp.x, g.player.pos.z - gp.z);
  g.fighter.hp = 0.1;
  g.player.place(g.mesh, { x: gp.x + 1.2, y: gp.y, z: gp.z }, -Math.PI / 2);
  guard.yaw = Math.atan2(g.player.pos.x - gp.x, g.player.pos.z - gp.z);
  g.fighter.blocking = false;
  g.npcStrike(guard);
  const died = g.respawn > 0;
  g.player.place(g.mesh, { x: cp.x + 1.2, y: cp.y, z: cp.z }, -Math.PI / 2);
  await wait(2500); // past the end of the death clip, with the hostile guards calmed
  const corpse = { clip: clip(), prompt: g.status.prompt, nearby: !!g.nearbyPerson };
  await g.interact();
  const wasFighting = g.player.fighting;
  g.toggleFight();
  g.block(true);
  await wait(200);
  g.block(false);
  const dead = { ...corpse, dialog: !!g.status.dialog, clipAfter: clip(), fighting: g.player.fighting, wasFighting };
  // Here the game would end (play-test sees it do so). On with a new life instead, for what is left to try.
  g.respawn = 0;
  g.fighter.hp = g.fighter.maxHp;
  g.oneShot = false;
  await wait(300);

  // The town remembers: the alarm follows you between locations, then fades.
  g.groups.restore();
  await wait(100);
  const quiet = g.people.find((p: any) => !p.dead && p.armed);
  const soldierId = quiet.def.id;
  const q = quiet.pos;
  g.player.place(g.mesh, { x: q.x + 1.5, y: q.y, z: q.z }, -Math.PI / 2);
  const rep0 = Number(g.session.player.get("reputation"));
  quiet.bladeOut = false;
  quiet.fighter.hp = 30;
  g.hurt(quiet, false);
  const rep1 = Number(g.session.player.get("reputation"));
  const meek = g.people.find((p: any) => !p.dead && p.sheet && !g.hasBlade(p));
  g.hurt(meek, false);
  const rep2 = Number(g.session.player.get("reputation"));
  await g.enter("Oxbay_port", "reload", "reload2_back");
  await until(() => g.groups.alarmActive, 3000);
  const followed = { active: g.groups.alarmActive, level: g.groups.playerAlarm, wound: [...g.wounds].some(([d]: any) => d.id === soldierId) };
  await g.enter("Oxbay_town", "reload", "reload1");
  const back = g.people.find((p: any) => p.def.id === soldierId);
  const remembered = { hp: back?.fighter.hp, maxHp: back?.fighter.maxHp };
  const near = g.people.find((p: any) => !p.dead && p.armed);
  const n = near.pos;
  g.player.place(g.mesh, { x: n.x + 1.5, y: n.y, z: n.z }, -Math.PI / 2);
  await until(() => near.hostile, 6000);
  const seen = { hostile: near.hostile, talkable: !!g.nearbyPerson, active: g.groups.alarmActive };

  // Running away ends it, and nobody stays cross.
  g.player.place(g.mesh, { x: n.x + 1.5, y: n.y, z: n.z }, -Math.PI / 2);
  for (const p of g.people) p.dead = !!p.dead;
  for (const name of new Set(g.people.map((p: any) => p.sheet?.get("chr_ai.group") ?? ""))) g.groups.setAlarm(name, "player", 0.31);
  g.groups.watch = () => {}; // out of everyone's sight and hearing
  await until(() => !g.groups.alarmActive, 4000);
  await wait(300);
  delete g.groups.watch;
  const calmed = { active: g.groups.alarmActive, hostile: g.people.filter((p: any) => p.hostile).length };

  // Killing someone takes them away, and someone new has the post next visit.
  const victim = g.people.find((p: any) => !p.dead && p.sheet && p.def.type === "Citizen");
  const name0 = g.nameOf(victim);
  g.killPerson(victim);
  const victimId = victim.def.id;
  await g.enter("Oxbay_town", "reload", "reload1");
  const next = g.people.find((p: any) => p.def.id === victimId);
  const reborn = { dead: next?.dead, hp: next?.fighter.hp, maxHp: next?.fighter.maxHp, before: name0, after: next && g.nameOf(next) };
  return { held, start, noSwing, released, guarded, backToBlock, npcBlock, npcDone, talk, struck, died, dead, rep0, rep1, rep2, followed, remembered, seen, calmed, reborn };
});

const r = result;
check("holding block keeps the stance", r.held.clip.toLowerCase() === "block" && r.held.blocking, r.held);
check("no swing while blocking", r.noSwing.toLowerCase() === "block", r.noSwing);
check("releasing lowers it", r.released.clip.toLowerCase() !== "block" && !r.released.blocking, r.released);
check("a block stops an equal's blow", r.guarded.after >= r.guarded.before, r.guarded);
check("the guard shows the hit and holds", r.guarded.reacted && r.guarded.stillBlocking, r.guarded);
check("it goes back to the stance", r.backToBlock.toLowerCase() === "block", r.backToBlock);
check("an NPC's block lasts", r.npcBlock.blocking && r.npcBlock.clip.toLowerCase() === "block", r.npcBlock);
check("and then ends", !r.npcDone);
check("the conversation stays open", r.talk.open, r.talk);
check("the speaker stands still", r.talk.speakerMoved < 0.01, r.talk.speakerMoved);
check("everyone else carries on", r.talk.othersMoved > 1 && r.talk.clock > 4, r.talk);
check("the player stays put", r.talk.playerMoved < 0.3, r.talk.playerMoved);
check("being struck does not end it", r.struck.dialog && r.struck.speaker, r.struck);
check("the blow killed", r.died);
check("the dead stay down", /^death/i.test(r.dead.clip) && /^death/i.test(r.dead.clipAfter), r.dead);
check("the dead get no prompt", r.dead.prompt === null && !r.dead.nearby, r.dead);
check("the dead cannot talk or draw", !r.dead.dialog && r.dead.fighting === r.dead.wasFighting, r.dead);

check("striking the armed costs no reputation, the unarmed one", r.rep1 === r.rep0 && r.rep2 === r.rep1 - 1, [r.rep0, r.rep1, r.rep2]);
check("the alarm follows you between locations", r.followed.active, r.followed);
check("the wound is remembered", r.followed.wound && r.remembered.hp !== undefined && r.remembered.hp < r.remembered.maxHp, r.remembered);
check("guards in the next town turn on you", r.seen.hostile && r.seen.active, r.seen);
check("nobody talks during an alarm", !r.seen.talkable, r.seen);
check("the alarm fades and they calm down", !r.calmed.active && r.calmed.hostile === 0, r.calmed);
check("the dead are replaced at full health", r.reborn.dead === false && r.reborn.hp === r.reborn.maxHp, r.reborn);
check("by someone else", r.reborn.after !== r.reborn.before, r.reborn);

console.log(errors.length ? `errors:\n${[...new Set(errors)].join("\n")}` : "no page errors");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

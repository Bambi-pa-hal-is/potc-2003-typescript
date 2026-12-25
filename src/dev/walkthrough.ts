/**
 * A walk through the main quest for a person, only offered with ?walk in the address (?walk=9 starts at step 9). Each
 * stop sets the story up as the scripts hold it at that step (quest.main_line, finished quest reactions, the quest
 * book, who stands where), takes the player there, and says in a line what the step asks. Page Down goes on, Page Up
 * goes back, Home sets the current stop up again, End jumps to the last stop. The steps come from
 * src/dev/walkthrough-data.ts.
 */

import { WALK_BOOK, WALK_DOORS, WALK_STOPS, WALKTHROUGH_URL, type WalkStop } from "./walkthrough-data";
import { location as scriptLocation } from "../engine/story";

// Reaches into the game as the browser tests do: through its own fields, not a public API.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function settled(g: G): Promise<void> {
  for (let i = 0; i < 600 && (g.loading || g.fade); i++) await wait(100);
}

export interface StopResult {
  /** The character was in the scene. Null when the stop names none. */
  npcHere: boolean | null;
  location: string;
  mainLine: string;
}

const lc = (s: unknown) => String(s ?? "").toLowerCase();

/** The quest book as the stops up to this one leave it. Only the quests the walk knows are touched. */
function setBook(g: G, index: number): void {
  const { vm } = g.session;
  const parse = (entry: string) => {
    const close = entry.endsWith("!");
    const [quest, records = ""] = entry.replace(/!$/, "").split(":");
    return { quest, close, records: records.split(",").filter(Boolean) };
  };
  const all = WALK_STOPS.flatMap((s) => WALK_BOOK[s.id] ?? []).map(parse);
  for (const { quest } of all) vm.entry("DeleteQuestHeader", [quest]);
  for (let i = 1; i <= index; i++) {
    for (const entry of (WALK_BOOK[WALK_STOPS[i].id] ?? []).map(parse)) {
      for (const record of entry.records) vm.entry("AddQuestRecord", [entry.quest, record]);
      if (entry.close) vm.entry("CloseQuestHeader", [entry.quest]);
    }
  }
}

/** The end of the deck tutorial, as Hatcher's last answer leaves it: the damaged ship and cargo, then Oxbay's port. */
export async function startTutorial(g: G): Promise<void> {
  const { vm, player } = g.session;
  const good = (name: string) => vm.defines.get(name);
  player.set("Ship.HP", 300);
  player.set("money", 2000); // the start's 1000 and the deck chest's 1000 (Tut_RewardForKillingTutor tops it up to that)
  player.set("quest.tutorial.Spyglass", 1); // Tut_start sets it; while it holds, the item trader stocks the common spyglass
  vm.call("SetCharacterGoods", [player, good("good_chocolate"), 100]);
  vm.call("SetCharacterGoods", [player, good("good_leather"), 25]);
  for (const item of ["blade1", "pistol1", "Spyglass1"]) vm.call("GiveItem2Character", [player, item]);
  // The skipped deck tutorial leaves the player with the starter pistol equipped.
  vm.call("EquipCharacterByItem", [player, "pistol1"]);
  vm.entry("CompleteQuestName", ["Tut_ReloadToOxbayPort"]);
  // The quest reloads Oxbay's port (even when the player is already in it): wait for that load to start and end.
  for (let i = 0; i < 50 && !g.loading && !g.fade; i++) await wait(100);
  for (let i = 0; i < 150 && lc(g.location?.id) !== "oxbay_port"; i++) await wait(100);
  await settled(g);
  await wait(500);
}

/** A person who has been fighting is forgiven for the walk's sake: the alarms, the war with England's soldiers and a low name are reset, not the nations. */
function forgive(g: G): void {
  const { vm, player } = g.session;
  g.groups.restore();
  // The story makes this peace on Redmond's shore after Silehard's guards, in a scene between two stops.
  if (g.groups.relationOf("ENGLAND_SOLDIERS", "player") === "enemy") g.groups.setRelation("ENGLAND_SOLDIERS", "player", "friend");
  const neutral = Number(vm.defines.get("reputation_neutral") ?? 45);
  if (Number(player.get("reputation")) < neutral) player.set("reputation", neutral);
}

/**
 * The scene the person walked out of can still have errands in flight (go to a locator, wait for a talk) that land in the
 * new place a few seconds late and hold the player there. For a few seconds after arriving, whatever holds the player
 * is let go, unless a conversation is open.
 */
async function releasePlayer(g: G): Promise<void> {
  const { vm, player } = g.session;
  for (let i = 0; i < 24; i++) {
    await wait(250);
    if (g.status?.dialog || g.loading) continue;
    if (g.orders?.has(player)) {
      g.orders.delete(player);
      vm.entry("LAi_SetPlayerType", [player]);
    }
  }
}

/** Sets a stop up and takes the player there. */
export async function setupStop(g: G, stop: WalkStop): Promise<StopResult> {
  const { session } = g;
  const { vm, player } = session;
  g.shops?.ui?.open && g.shops.ui.close();
  g.closeDialog?.();
  g.movie = null;
  g.afterTalk = "";
  g.orders?.clear(); // errands the last scene had begun (follow him, wait for the talk) would hold the player in this one
  // A scene the player left half way (Rheims in the residence, a seat in the tavern) must not hold them in the next place.
  vm.entry("LAi_SetPlayerType", [player]);
  vm.entry("LAi_SetFightMode", [player, 0]);
  vm.entry("LAi_LockFightMode", [player, 0]);
  forgive(g);
  const index = WALK_STOPS.indexOf(stop);
  const done: Set<string> = (g.walkDone ??= new Set());
  for (const quest of stop.complete ?? []) {
    if (done.has(quest)) continue;
    done.add(quest);
    vm.entry("CompleteQuestName", [quest]);
    await wait(300);
    await settled(g);
    // Leaving Oxbay sends the player to the map a moment later (PostVideoAndQuest). Let that happen, or it would
    // land on top of the place the walk goes to and leave the person on the sea.
    if (quest === "Story_leavingOxbay") for (let i = 0; i < 80 && !g.mapShip; i++) await wait(100);
    await settled(g);
    g.travel = null;
  }
  const onLog = session.onLog; // replaying the book would log "Quest Book Updated" for every record
  session.onLog = () => {};
  try {
    setBook(g, index);
  } finally {
    session.onLog = onLog;
  }
  player.set("quest.main_line", stop.mainLine ?? "");
  for (const [path, value] of Object.entries(stop.set ?? {})) player.set(path, value);
  for (const [loc, door] of WALK_DOORS[stop.id] ?? []) scriptLocation(session, loc)?.set(`reload.${door}.disable`, 0);
  if (stop.npc && stop.place) {
    const who = session.characterAt(session.indexOf(stop.npc));
    vm.entry("ChangeCharacterAddressGroup", [who, ...stop.place]);
    if (stop.stand) vm.entry("LAi_SetStayType", [who]);
  }
  for (const [id, loc, group, locator] of stop.also ?? []) {
    const other = session.indexOf(id);
    if (other >= 0) vm.entry("ChangeCharacterAddressGroup", [session.characterAt(other), loc, group, locator]);
  }
  if (stop.npc && stop.node) session.characterAt(session.indexOf(stop.npc)).set("Dialog.CurrentNode", stop.node);
  if (stop.id === "oxbay-port") await startTutorial(g);
  else await g.enter(stop.location, stop.at?.[0] ?? "reload", stop.at?.[1] ?? "");
  await settled(g);
  await wait(400);
  void releasePlayer(g);
  const same = (a: unknown) => lc(a) === lc(stop.npc); // characterFromID ignores case
  const here = stop.npc ? g.people.some((p: G) => same(p.def.id) || same(p.sheet?.get("id"))) : null;
  return { npcHere: here, location: g.location?.id ?? "", mainLine: player.get("quest.main_line") };
}

export async function startWalk(g: G): Promise<void> {
  const panel = document.createElement("div");
  // Top left and small: the dialogs and the portrait use the middle and the bottom of the screen.
  panel.style.cssText =
    "position:fixed;right:8px;top:96px;width:230px;background:rgba(10,14,20,0.8);color:#f3ead2;font:12px/1.35 Georgia,serif;" +
    "padding:6px 10px;border:1px solid #a88a4a;border-radius:5px;pointer-events:none;z-index:50;white-space:normal";
  document.body.appendChild(panel);
  const show = (html: string) => (panel.innerHTML = html);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  show("Walkthrough: waiting for the game to load…");
  for (let i = 0; i < 1800 && !g.shops?.ui?.open; i++) await wait(100);
  g.shops?.ui?.close();
  g.onVideo = null; // the movies would hold the map; skipping them is what the tests do too

  let index = 0;
  let busy = false;
  let head = "";
  let body = "";
  let arrived = false;
  const render = (left: boolean) =>
    show(
      `<b>${left ? "✓ " : ""}${head}</b>` +
        (left ? `<br><span style="color:#9fd39a">You have left the scene. Page Down for step ${Math.min(index + 2, WALK_STOPS.length)}.</span>` : "") +
        body,
    );
  const go = async (to: number) => {
    if (busy) return;
    busy = true;
    arrived = false;
    index = Math.max(0, Math.min(WALK_STOPS.length - 1, to));
    const stop = WALK_STOPS[index];
    head = `Step ${index + 1}/${WALK_STOPS.length} · ${esc(stop.title)}`;
    body = "<br>Setting up…";
    render(false);
    let result: StopResult | null = null;
    try {
      result = await setupStop(g, stop);
    } catch (e) {
      console.warn("walk", stop.id, e);
    }
    const missing = result?.npcHere === false ? `<br><span style="color:#e8a090">${esc(stop.npc ?? "")} is not here: the story would have to place them.</span>` : "";
    const differs = stop.differs ? `<br><span style="color:#c9b27a">Walkthrough vs game: ${esc(stop.differs)}</span>` : "";
    body = `<br>${esc(stop.say)}${missing}${differs}<br><span style="color:#8fa9c0;font-size:11px">PgDn next · PgUp back · Home again · End last</span>`;
    render(false);
    arrived = true;
    busy = false;
  };
  // Leaving the stop's scene marks the step as done on the panel.
  setInterval(() => {
    if (!arrived || busy || g.loading) return;
    const here = lc(g.location?.id);
    const stop = WALK_STOPS[index];
    render(!!here && here !== lc(stop.location) && !(stop.id === "oxbay-port" && here.startsWith("oxbay")));
  }, 700);
  (window as unknown as { potcWalk: unknown }).potcWalk = { stops: WALK_STOPS, go, url: WALKTHROUGH_URL, setupStop: (i: number) => setupStop(g, WALK_STOPS[i]) };
  addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "PageDown") void go(index + 1);
    else if (e.code === "PageUp") void go(index - 1);
    else if (e.code === "Home") void go(index);
    else if (e.code === "End") void go(WALK_STOPS.length - 1);
    else return;
    e.preventDefault();
  });
  const asked = Number(new URLSearchParams(location.search).get("walk"));
  await go(Number.isFinite(asked) && asked >= 1 ? asked - 1 : 0);
}

import type { Page } from "playwright-core";
import { check, errors, finish, out, player } from "./together-pair";

/** New Game in the main menu, by its own buttons: back out of it, play alone, open a lobby and join one. --show to watch. */
const root = (page: Page) => page.evaluate(() => { const { potc: G, potcTogether: T } = window as any; return { menu: !!G.shops?.ui.open, panel: T.open, view: T.view, place: G.location?.id ?? "", coop: !!G.coop, loading: G.loading }; });
const wait = (page: Page, test: string, ms = 60000) => page.waitForFunction(`(() => { const G = window.potc, T = window.potcTogether; return G && T && (${test}); })()`, undefined, { timeout: ms }).then(() => true, () => false);
const press = (page: Page, name: string | RegExp) => page.locator("#together").getByRole("button", { name }).first().click();
/** New Game, and yes to losing the game that is being played if it asks. */
const newGame = async (page: Page) => {
  await wait(page, "G.shops.ui.open");
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  if (!(await wait(page, "T.open", 2500))) {
    await page.evaluate(() => (window as any).potc.shopCommand("CONFIRM_YES_BUTTON", "activate"));
    await wait(page, "T.open", 5000);
  }
};

try {
  const [ann, ben] = await Promise.all([player(0, "Ann"), player(1, "Ben")]);
  for (const page of [ann, ben]) {
    await page.goto(new URL("/", page.url()).href);
    await page.evaluate("globalThis.__name = (f) => f");
  }

  await newGame(ann);
  await ann.screenshot({ path: `${out}/new-game-choice.png` });
  check("New Game asks: alone or together", (await root(ann)).view === "new", await root(ann));
  await ann.keyboard.press("Escape");
  check("Esc goes back to the menu", await wait(ann, "!T.open && G.shops.ui.open", 8000), await root(ann));
  await newGame(ann);
  await press(ann, /Play together/);
  await wait(ann, "T.link.open", 8000);
  await ann.waitForTimeout(300);
  await ann.screenshot({ path: `${out}/new-game-lobbies.png` });
  await press(ann, "Back");
  check("Back from the lobbies is the choice again", (await root(ann)).view === "new", await root(ann));
  await press(ann, /Play alone/);
  const alone = await wait(ann, "!T.open && !G.loading && G.location.id === 'Tutorial_Deck'");
  check("Play alone begins the game as before", alone && !(await root(ann)).coop, await root(ann));

  // With that game under way: together this time, from the beginning.
  await ann.evaluate(() => { const { potc: G } = window as any; G.onVideo = null; G.closeDialog(); G.session.player.set("Money", 987654); document.exitPointerLock(); });
  if (!(await wait(ann, "G.shops.ui.open", 4000))) await ann.keyboard.press("Escape");
  await newGame(ben);
  await press(ben, /Play together/);
  await newGame(ann);
  await press(ann, /Play together/);
  await press(ann, "Open a lobby");
  await ann.screenshot({ path: `${out}/new-game-rules.png` });
  await press(ann, "Open the lobby");
  // At once, while the host's own game is still loading.
  await press(ben, "Join");
  const early = await ann.evaluate(() => (window as any).potcTogether.busy);
  const both = await Promise.all([ann, ben].map((p) => wait(p, "G.coop && !T.busy && !G.loading")));
  const seen = await Promise.all([ann, ben].map((p) => p.evaluate(() => { const { potc: G, potcTogether: T } = window as any; return { place: G.location?.id, money: G.session.player.get("Money"), players: T.link.players.map((x: any) => x.name) }; })));
  check("both begin a new story in the same lobby, though Ben joined while it loaded", both.every(Boolean) && seen.every((s) => s.place === "Oxbay_port" && s.players.length === 2) && seen[0].money !== "987654", { early, seen });
  await ann.waitForTimeout(500);
  await ann.screenshot({ path: `${out}/new-game-lobby.png` });
  await Promise.all([ann, ben].map((p) => press(p, "Play")));
  check("Play puts the lobby away", (await Promise.all([ann, ben].map(root))).every((r) => !r.panel && r.coop), await root(ann));

  // Out of that lobby into a game alone: Ben plays on.
  await ann.evaluate(() => { const { potc: G } = window as any; G.closeDialog(); document.exitPointerLock(); });
  await ann.waitForTimeout(500);
  await ann.keyboard.press("Escape");
  await newGame(ann);
  await press(ann, /Play alone/);
  await wait(ann, "!T.open && !G.loading && G.location.id === 'Tutorial_Deck'");
  const left = await ben.evaluate(async () => { const { potc: G, potcTogether: T } = window as any; for (let i = 0; i < 100 && T.link.others.length; i++) await new Promise((r) => setTimeout(r, 50)); return { coop: !!G.coop, others: T.link.others.length, host: T.link.host === T.link.id }; });
  check("New Game alone from inside a lobby leaves it to the others", !(await root(ann)).coop && left.coop && left.others === 0 && left.host, { ann: await root(ann), left });

  // From a step of the main quest, and then, as after a crash, from what was kept of it.
  const steps = (await (await fetch(new URL("/checkpoints/", ann.url()))).json()) as { id: string; step: number; title: string }[];
  if (!steps.length) console.log("No checkpoints on this computer (sbs-checkpoints): starting from one was not tried.");
  else {
    await ben.evaluate(() => (window as any).potcTogether.leave());
    const story = (page: Page) => page.evaluate(() => { const { potc: G } = window as any; const p = G.session.player; return { place: G.location?.id, line: p.get("quest.main_line"), book: [...(p.path("QuestInfo", false)?.children.keys() ?? [])], money: Number(p.get("Money")), ship: p.get("Ship.Type"), date: [G.mapDate.day, G.mapDate.month].join("/"), said: (window as any).potcTogether.word }; });
    const openFrom = async (pick: { index?: number; value?: string }) => {
      await ann.evaluate(() => { const { potc: G } = window as any; G.onVideo = null; G.closeDialog(); document.exitPointerLock(); });
      if (!(await wait(ann, "G.shops.ui.open", 3000))) await ann.keyboard.press("Escape");
      await newGame(ann);
      await press(ann, /Play together/);
      await press(ann, "Open a lobby");
      const list = ann.locator('#together select[name="start"]');
      await ann.waitForFunction(() => document.querySelectorAll('#together select[name="start"] option').length > 1, undefined, { timeout: 8000 });
      const options = await list.locator("option").allTextContents();
      if (pick.value) await list.selectOption(pick.value);
      else await list.selectOption({ index: pick.index! });
      await ann.screenshot({ path: `${out}/new-game-start.png` });
      await press(ann, "Open the lobby");
      await wait(ann, "G.coop && !T.busy && !G.loading");
      await press(ann, "Play");
      return options;
    };
    const some = [steps[0], steps[Math.floor(steps.length / 2)], steps[steps.length - 1]];
    for (const step of [...new Set(some)]) {
      const options = await openFrom({ value: `step:${step.id}` });
      check(`every step is offered, and "${step.title}" can be begun from`, steps.every((s) => options.some((o) => o.endsWith(s.title))) && (await story(ann)).place !== "Tutorial_Deck" && (await story(ann)).book.length > 0 && (await story(ann)).money < 900e6, { offered: options.length, at: await story(ann) });
    }
    await wait(ben, "T.link.lobbies.length > 0 || !T.link.lobby", 5000);
    await ben.evaluate(async () => { const { potcTogether: T } = window as any; await T.show(); T.link.say({ t: "list" }); await new Promise((r) => setTimeout(r, 500)); T.joinLobby(T.link.lobbies[0].id); });
    await wait(ben, "G.coop && !T.busy && !G.loading");
    const [hers, his] = [await story(ann), await story(ben)];
    check("a friend who joins is at the same point of the story", hers.place === his.place && hers.line === his.line && hers.book.join() === his.book.join(), { hers, his });

    await ann.evaluate(() => (window as any).potc.session.player.set("Money", 4242));
    await ann.evaluate(() => (window as any).potc.coop.saver.save());
    const before = await story(ann);
    await ann.goto(new URL("/", ann.url()).href); // the page is gone, and the game with it
    await ann.evaluate("globalThis.__name = (f) => f");
    await wait(ann, "G.shops.ui.open", 60000);
    const offered = await openFrom({ index: 1 });
    const after = await story(ann);
    check("after a crash the newest autosave goes on from there", after.money === 4242 && after.place === before.place && after.line === before.line && after.book.join() === before.book.join(), { offered: offered.slice(0, 3), before, after });
  }
  check("no errors", !errors.length, [...new Set(errors)].slice(0, 4));
} catch (e) {
  check("the test runs to its end", false, e instanceof Error ? e.message : String(e));
}
await finish();

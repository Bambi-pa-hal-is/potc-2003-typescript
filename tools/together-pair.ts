import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * What the multiplayer tests share: a lobby server of the test's own that only this computer can reach, a browser for
 * each of two players, and the count of what failed. --show to watch, --stay to leave both windows open afterwards.
 */
export const args = process.argv.slice(2);
export const stay = args.includes("--stay");
export const out = "shots";
mkdirSync(out, { recursive: true });
const PORT = 5200 + Math.floor(Math.random() * 300);
const server = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "server/main.ts", "--local", "--port", String(PORT)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
await new Promise<void>((ready, fail) => {
  server.stdout.on("data", (text) => /Ready/.test(String(text)) && ready());
  server.on("exit", () => fail(new Error("the server did not start")));
});

let failures = 0;
export const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)?.slice(0, 700)}`);
};
export const errors: string[] = [];
const browsers = await Promise.all([0, 1].map((i) => chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !stay && !args.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=820,560", `--window-position=${i * 830},40`],
})));

export async function player(i: number, name: string): Promise<Page> {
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

export const finish = async () => {
  if (stay) {
    console.log(failures ? `${failures} failed` : "all passed", "- close both windows to end");
    await Promise.all(browsers.map((b) => new Promise<void>((gone) => (b.isConnected() ? b.on("disconnected", () => gone()) : gone()))));
  }
  await Promise.all(browsers.map((b) => b.close()));
  server.kill();
  console.log(failures ? `${failures} failed` : "all passed");
  process.exit(failures ? 1 : 0);
};

/** Ann with a lobby of her own and Ben in it, past the menus and the films, with the walk's stops at hand in the pages. */
export async function crew(): Promise<[Page, Page]> {
  const [ann, ben] = await Promise.all([player(0, "Ann"), player(1, "Ben")]);
  await ann.evaluate(async () => {
    const { G, T, until } = window as any;
    T.create("Quest crew");
    await until(() => G.coop && !T.busy && !G.loading, 60000);
  });
  await ben.evaluate(async () => {
    const { G, T, until } = window as any;
    await until(() => T.link.lobbies.length === 1);
    T.joinLobby(T.link.lobbies[0].id);
    await until(() => G.coop && !T.busy && !G.loading, 60000);
  });
  for (const page of [ann, ben]) {
    const at = await page.evaluate(() => { const { G, T } = window as any; return { coop: !!G.coop, busy: T.busy, loading: G.loading, word: T.word, open: T.link.open, lobby: !!T.link.lobby, place: G.location?.id }; });
    if (!at.coop || at.busy || at.loading) throw new Error(`not both in the lobby: ${JSON.stringify(at)}`);
    await page.evaluate(() => {
      const { G, T } = window as any;
      T.hide();
      G.onVideo = null; // the films would hold the game
      const { onGone } = T.link;
      T.link.onGone = () => { console.error(`lost the server while ${G.loading ? "loading" : "playing"}`); onGone?.(); };
    });
    await page.evaluate('Promise.all([import("/src/dev/walkthrough.ts"), import("/src/dev/walkthrough-data.ts")]).then(([w, d]) => { globalThis.setup = (id) => w.setupStop(G, d.WALK_STOPS.find((s) => s.id === id)); })');
  }
  return [ann, ben];
}

/** Where the story of the two games differs, down to the last value, once what is under way has been sent. */
export async function unlike(ann: Page, ben: Page): Promise<string[]> {
  const story = (page: Page) => page.evaluate(() => Object.fromEntries((window as any).G.coop.sync.source.read()) as Record<string, string>);
  let differ: string[] = [];
  for (let i = 0; i < 8; i++) {
    const [a, b] = await Promise.all([story(ann), story(ben)]);
    differ = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => `${k}: ${a[k]} | ${b[k]}`);
    if (!differ.length) break;
    await ann.waitForTimeout(500); // sent twice a second
  }
  return differ;
}

/**
 * Lets a scene play until it leaves the player alone, answering what it asks: a link `prefer` names if there is one, else
 * the first that is not a goodbye. Gives the nodes gone through.
 */
export const playOut = (page: Page, prefer = "^$", ms = 25000) => page.evaluate(async ([prefer, ms]) => {
  const { G, wait } = window as any;
  const wanted = new RegExp(prefer as string, "i");
  const trail: string[] = [];
  let quiet = 0;
  for (const t = performance.now(); performance.now() - t < (ms as number) && quiet < 8; await wait(120)) {
    const { dialog } = G.status;
    if (dialog) {
      const gos: string[] = dialog.links.map((l: any) => String(l.go));
      let i = gos.findIndex((go) => wanted.test(go));
      if (i < 0) i = gos.findIndex((go) => !/^exit/i.test(go));
      if (trail.length > 60) i = gos.findIndex((go) => /^exit/i.test(go)); // round in circles
      trail.push(gos[Math.max(i, 0)]);
      G.chooseAnswer(Math.max(i, 0));
      quiet = 0;
    } else quiet = G.coop.busy || G.loading || G.fade || G.orders.has(G.session.player) ? 0 : quiet + 1;
  }
  return { trail, over: quiet >= 8 };
}, [prefer, ms] as const);

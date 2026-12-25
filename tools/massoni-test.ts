/**
 * Massoni at the Oxbay town gate, port only, against what the original does (side-by-side step 6).
 *
 * Loads the port's step 5 checkpoint (sbs-checkpoints/step-05/port.json, saved by a side-by-side run from step 1),
 * plays the tavern scene and the soldiers' check in town, and goes through the gate (reload12) after Massoni, as a
 * player who walks there does (a walkthrough: he first speaks to you a way off from the gate). What follows, as in the
 * original (the side-by-side run of 2026-11-20 with both games let go together after each load):
 *   - prepare_FRANCE_SOLDIERS_return_to_post sends Massoni to reload12. He gets there first, so his errand completes
 *     in town: Story_Massoni_leave_Oxbay moves him to Oxbay_town_exit.
 *   - In Oxbay_town_exit, Story_Walk_Away_with_Massoni sends him away from the gate to Goto:citizen018. Once there,
 *     Story_Massoni_go_walking has him come to the player (LAi_ActorDialog, 20 s) and talk:
 *     "What are you waiting for? L-let's go!"
 * (A player standing on reload12 before Massoni gets there keeps his errand open and he talks at the gate at once: the
 * side-by-side test's instant teleport once did that. No player walking to the gate gets there that fast.)
 *
 * usage: npx tsx tools/massoni-test.ts [--show]
 * Needs the dev server on 5180 (started if it is not up). Writes the trace to sbs-sessions/massoni-<time>.log.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

const WEB = path.resolve(import.meta.dirname, "..");
const CHECKPOINT = path.join(WEB, "sbs-checkpoints", "step-05", "port.json");
const args = process.argv.slice(2);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(CHECKPOINT)) throw new Error(`no ${CHECKPOINT}: run the side-by-side test (npm run sbs) up to step 5 once`);

let vite: ReturnType<typeof spawn> | null = null;
if (!(await fetch("http://127.0.0.1:5180/").then((r) => r.ok).catch(() => false))) {
  console.log("starting the dev server");
  vite = spawn("npx.cmd", ["vite", "--port", "5180", "--host", "127.0.0.1", "--strictPort"], { cwd: WEB, stdio: "ignore", shell: true });
  for (let i = 0; i < 120 && !(await fetch("http://127.0.0.1:5180/").then((r) => r.ok).catch(() => false)); i++) await wait(500);
}

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !args.includes("--show"),
  // Headless draws with SwiftShader, a few frames a second; a window to watch gets the GPU and the game's real pace.
  args: args.includes("--show")
    ? ["--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,800", "--window-position=40,40"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);

// The port's script Trace lines and actor orders (src/dev/sidebyside.ts turns them on), with their time.
const t0 = Date.now();
const trace: { t: number; text: string }[] = [];
const errors: string[] = [];
page.on("console", (m) => {
  const text = m.text();
  if (text.startsWith("[trace] ")) trace.push({ t: Date.now() - t0, text: text.slice(8) });
});
page.on("pageerror", (e) => errors.push(e.message));
const since = (from: number) => trace.filter((l) => l.t >= from);
const find = (re: RegExp, from = 0) => since(from).find((l) => re.test(l.text));

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

try {
  await page.goto("http://127.0.0.1:5180/?sbs");
  await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 240000 });
  await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
  await page.waitForFunction(() => (window as any).sbs && (window as any).potc?.shops?.ui, undefined, { timeout: 240000 });
  await page.evaluate(() => (window as any).potc.shops.ui.close());

  const sbs = <T = string>(name: string, ...a: unknown[]) =>
    page.evaluate(([n, x]) => (window as any).sbs[n](...(x as unknown[])), [name, a] as const) as Promise<T>;
  const state = () => sbs<{ loc: string; busy: boolean; dlg: boolean; speaker?: string; text?: string; people: string[]; pos: number[] | null }>("state");
  const settled = async () => {
    for (let i = 0; i < 400; i++) {
      const s = await state();
      if (!s.busy && s.loc) return s;
      await wait(300);
    }
    return state();
  };

  // The step 5 checkpoint: in Oxbay_Tavern with Massoni drinking at his table.
  const data = readFileSync(CHECKPOINT, "utf8");
  await page.evaluate(async (d) => {
    const g = (window as any).potc;
    await g.shops.store.write({ name: "massoni-test", describe: "massoni-test", time: "", size: d.length }, d);
    await g.loadGame("massoni-test");
  }, data);
  let s = await settled();
  await sbs("god", true);
  check("the checkpoint loads in the tavern", /oxbay_tavern/i.test(s.loc), s.loc);

  // The tavern and the town: talk to Massoni, then answer 1 to every conversation the scenes start, until the
  // soldiers' check is over and Massoni is sent to the gate.
  const talked = await sbs("talk", "Valentin Massoni");
  check("Massoni talks in the tavern", talked === "ok", talked);
  let sent: { t: number; text: string } | undefined;
  for (let i = 0; i < 600 && !sent; i++) {
    sent = find(/^order: Valentin Massoni goto reload:reload12/i);
    if (sent) break;
    s = await state();
    if (s.dlg) {
      await wait(250);
      await sbs("choose", 1);
    }
    await wait(200);
  }
  check("Massoni is sent to the gate (prepare_FRANCE_SOLDIERS_return_to_post)", !!sent, sent?.text ?? "never");
  if (!sent) throw new Error("the scene did not get to the gate");

  // A player walking to the gate gets there after Massoni: wait for his errand to complete, then go through.
  let done: { t: number; text: string } | undefined;
  for (let i = 0; i < 150 && !done; i++) {
    done = find(/^order done: Valentin Massoni goto reload:reload12/i, sent.t);
    if (!done) await wait(200);
  }
  check("Massoni gets to the gate first (his errand to reload12 completes)", !!done, done ? `+${done.t - sent.t} ms after the order` : "never");
  // the completion is posted (LAi_QuestDelay): the quest runs a moment later
  let left = find(/Story_Massoni_leave_Oxbay$/, sent.t);
  for (let i = 0; i < 25 && !left; i++) {
    await wait(200);
    left = find(/Story_Massoni_leave_Oxbay$/, sent.t);
  }
  check("Story_Massoni_leave_Oxbay fires in town", !!left, left ? `+${left.t - sent.t} ms` : "never");
  await wait(500);
  const used = await sbs("door", "reload12");
  check("the gate can be used", used === "ok", used);
  s = await settled();
  const arrived = Date.now() - t0;
  check("through the gate to Oxbay_town_exit", /oxbay_town_exit/i.test(s.loc), s.loc);

  // Outside: the player stays by the gate. Watch Massoni walk off to citizen018 and come back to talk, up to 2 minutes of
  // the game's time. Headless Chrome draws only a few frames a second, which looked like standing still by the real clock,
  // so there the game is stepped by hand, a twentieth of a second at a time; with --show it runs by itself.
  const byHand = !args.includes("--show");
  let clock = 0;
  let setOut = 0; // when he had been to citizen018 and was sent back to the player
  const spot = await page.evaluate(() => {
    const l = (window as any).potc.findLocator("goto", "citizen018");
    return l ? { x: l.matrix[12], z: l.matrix[14] } : null;
  });
  check("Goto:citizen018 is in Oxbay_town_exit", !!spot);
  const track: { t: number; d: number; spot: number; x: number; z: number }[] = [];
  let talk: { speaker?: string; text?: string } | null = null;
  // What the test looks at is where he is, not the picture: drawing is most of a hidden frame's time.
  if (byHand) await page.evaluate(() => void ((window as any).potc.renderer.render = () => {}));
  const outside = Date.now();
  while (clock < 120 && !talk) {
    const m = await page.evaluate(async (byHand) => {
      const g = (window as any).potc;
      for (let i = 0; byHand && i < 8 && !g.status.dialog; i++) {
        g.frame(0.05);
        await new Promise((r) => setTimeout(r, 0));
      }
      const p = g.people.find((q: any) => q.sheet?.get("id") === "Valentin Massoni");
      return p ? { x: p.pos.x, z: p.pos.z, d: Math.hypot(p.pos.x - g.player.pos.x, p.pos.z - g.player.pos.z) } : null;
    }, byHand);
    clock = byHand ? clock + 0.4 : (Date.now() - outside) / 1000;
    if (!setOut && find(/Story_Massoni_go_walking$/, sent.t)) setOut = clock;
    if (m) track.push({ t: Math.round(clock * 1000), ...m, spot: spot ? Math.hypot(m.x - spot.x, m.z - spot.z) : NaN });
    s = await state();
    if (s.dlg) talk = { speaker: s.speaker, text: s.text };
    if (!byHand) await wait(200);
  }
  const walkAway = find(/Story_Walk_Away_with_Massoni$/, sent.t);
  const goWalking = find(/Story_Massoni_go_walking$/, sent.t);
  check("Story_Walk_Away_with_Massoni fires in the outskirts", !!walkAway);
  const nearest = track.reduce((a, b) => (b.spot < a.spot ? b : a), track[0] ?? { t: 0, d: 0, spot: Infinity, x: 0, z: 0 });
  // the quest sets citizen018's radius to 2 m (locators_radius.goto.citizen018)
  check("Massoni walks away from the gate to citizen018", nearest.spot < 2.5, `came within ${nearest.spot.toFixed(1)} m of it at +${nearest.t} ms`);
  check(
    "Story_Massoni_go_walking fires once he is there, not at once",
    !!walkAway && !!goWalking && setOut > 3,
    goWalking ? `after ${setOut.toFixed(1)} s outside` : "never",
  );
  check(
    "Massoni starts the talk: \"What are you waiting for?\"",
    !!talk && /massoni/i.test(talk.speaker ?? "") && /What are you waiting for/i.test(talk.text ?? ""),
    talk ?? "no conversation",
  );
  // Walking into a wall: while he is on his way (more than 2 m from both the spot and the player) he keeps moving.
  const stuck = track.filter((p, i) => i >= 10 && Math.hypot(p.x - track[i - 10].x, p.z - track[i - 10].z) < 0.3 && p.d > 2 && p.spot > 2);
  check("Massoni does not stand stuck on his way", stuck.length === 0, stuck.length ? `stuck at ${stuck[0].x.toFixed(1)},${stuck[0].z.toFixed(1)} from +${stuck[0].t} ms` : "");

  console.log("\nMassoni outside (ms after arriving: x,z, metres from the player, metres from citizen018):");
  console.log("  " + track.filter((_, i) => i % 10 === 0).map((p) => `+${p.t} ${p.x.toFixed(1)},${p.z.toFixed(1)} ${p.d.toFixed(1)}m ${p.spot.toFixed(1)}m`).join(" | "));
  console.log("\nMassoni in the port's trace, from the order to the gate (ms after it):");
  for (const l of since(sent.t)) if (/massoni|reload12|citizen0|moved:/i.test(l.text)) console.log(`  +${String(l.t - sent.t).padStart(6)}  ${l.text}`);
} finally {
  const out = path.join(WEB, "sbs-sessions", `massoni-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
  writeFileSync(out, trace.map((l) => `${String(l.t).padStart(7)}  ${l.text}`).join("\n") + "\n");
  console.log(`\ntrace: ${out}`);
  if (errors.length) console.log(`page errors:\n  ${errors.slice(0, 5).join("\n  ")}`);
  await browser.close();
  vite?.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);

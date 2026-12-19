import { chromium } from "playwright-core";
import { WALK_STOPS } from "../src/dev/walkthrough-data";
/** Visible run of the whole walk: each step in order, talks to its character, logs every line and answer, then checks the player can move. */
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: false, args: ["--ignore-gpu-blocklist", "--start-maximized"] });
const page = await browser.newPage({ viewport: null });
await page.goto("http://127.0.0.1:5180/?walk");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
await page.waitForFunction(() => document.body.innerText.includes("PgDn"), undefined, { timeout: 180000 });
await page.waitForTimeout(4000);
const state = () => page.evaluate(() => { const g = (window as any).potc; const d = g.status.dialog; return { loc: g.location?.id, speaker: g.speaker?.def?.id, text: d?.text?.slice(0, 110), links: d?.links.map((l: any) => l.text.slice(0, 50)) ?? [], order: JSON.stringify(g.orders.get(g.session.player) ?? null), people: g.people.map((p: any) => p.def.id), map: !!g.mapShip }; });
const log = (tag: string, s: unknown) => console.log(tag, typeof s === "string" ? s : JSON.stringify(s));
for (let i = 0; i < WALK_STOPS.length; i++) {
  const stop = WALK_STOPS[i];
  console.log(`\n=== Step ${i + 1}/${WALK_STOPS.length}: ${stop.title}`);
  if (i > 0) await page.evaluate(async (n) => { await (window as any).potcWalk.go(n); }, i);
  await page.waitForTimeout(4000);
  let s = await state();
  log("arrived", { loc: s.loc, order: s.order, map: s.map, people: s.people.slice(0, 8) });
  if (s.text) { // a scene that opened by itself
    for (let k = 0; k < 6 && (await state()).text; k++) {
      const t = await state();
      log(`  auto-say ${t.speaker}`, t.text ?? "");
      await page.waitForTimeout(2000);
      await page.evaluate(() => (window as any).potc.chooseAnswer(0));
      await page.waitForTimeout(1500);
    }
  }
  if (stop.npc) {
    const found = await page.evaluate(async (id) => { const g = (window as any).potc; const p = g.people.find((x: any) => String(x.def.id).toLowerCase() === id.toLowerCase()); if (!p) return false; await g.talk(p); return true; }, stop.npc);
    if (!found) log("  talk", `${stop.npc} is not here`);
    else {
      await page.waitForTimeout(2000);
      for (let k = 0; k < 20; k++) {
        const t = await state();
        if (!t.text) break;
        log(`  ${t.speaker}`, t.text);
        log("    answers", t.links);
        log("    picks", t.links[0] ?? "");
        await page.waitForTimeout(1800);
        await page.evaluate(() => (window as any).potc.chooseAnswer(0));
        await page.waitForTimeout(1500);
      }
    }
  }
  await page.waitForTimeout(6000); // late scene errands land in this window
  s = await state();
  const move = await page.evaluate(async () => { const g = (window as any).potc; if (g.status.dialog) return -1; const p0 = { ...g.player.pos }; g.input.forward = true; await new Promise((r) => setTimeout(r, 1500)); g.input.forward = false; return +Math.hypot(g.player.pos.x - p0.x, g.player.pos.z - p0.z).toFixed(2); });
  log("  result", { loc: s.loc, order: s.order, moved: move, stuck: move === 0 });
}
console.log("\nDone. Close the window when finished.");
await new Promise<void>((done) => page.on("close", () => done()));
await browser.close();

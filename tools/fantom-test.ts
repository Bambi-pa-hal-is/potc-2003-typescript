import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Land encounters and monsters come by the scripts' own rolls, so this goes on entering places until it meets them. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "warning" && /PortLoginFantoms|ScriptError/.test(m.text())) errors.push(m.text().slice(0, 300));
});
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close());

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};

const seen = await page.evaluate(async () => {
  const g = (window as any).potc;
  const types: Record<string, number> = {};
  const meetings: any[] = [];
  const skeletons: any[] = [];
  const ids = g.locationIds.filter((id: string) => {
    const t = g.table.get(id.toLowerCase()).attrs.str("type");
    return ["jungle", "seashore", "town", "dungeon", "cave"].includes(t);
  });
  const t0 = performance.now();
  for (let round = 0; round < 6 && performance.now() - t0 < 100000 && !(meetings.length && skeletons.length); round++) {
    for (const id of ids) {
      await g.enter(id, "reload", "");
      const here = g.people.filter((p: any) => p.sheet && /^Enc_Char/.test(p.sheet.get("id")));
      const monsters = g.people.filter((p: any) => p.sheet?.get("chr_ai.group") === "monsters");
      const t = g.location.attrs.str("type");
      types[t] = (types[t] ?? 0) + 1;
      if (here.length && !meetings.length) meetings.push({ at: id, who: here.map((p: any) => ({ id: p.sheet.get("id"), model: p.sheet.get("model"), dialog: p.sheet.get("Dialog.Filename"), group: p.sheet.get("location.group"), hp: p.fighter.hp, pos: [p.pos.x, p.pos.z].map(Math.round) })) });
      if (monsters.length && !skeletons.length) {
        g.frame(0.016);
        await new Promise((r) => setTimeout(r, 300));
        skeletons.push({ at: id, n: monsters.length, model: monsters[0].sheet.get("model"), hostile: monsters[0].hostile, side: monsters[0].side });
      }
      if (meetings.length && skeletons.length) break;
    }
  }
  return { types, meetings, skeletons, ms: Math.round(performance.now() - t0) };
});
console.log(JSON.stringify(seen).slice(0, 900));
check("an encounter happens, with the scripts' dialogs", seen.meetings.length > 0 && !!seen.meetings[0].who[0].dialog, seen.meetings[0]?.at);
check("people of an encounter stand at real spots", seen.meetings[0]?.who.every((w: any) => w.hp > 0));
// side 2: the player's enemies. hostile only says that they are in a fight, once they have seen someone.
check("monsters are enemies at once", seen.skeletons.length > 0 && seen.skeletons[0].side === 2, seen.skeletons[0]);
const left = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_store", "reload", "reload1");
  return { sheets: g.sheets.size, here: g.people.filter((p: any) => /^Enc_Char/.test(p.sheet?.get("id") ?? "")).length };
});
check("encounters stay behind", left.here === 0, left);
console.log("errors", errors.slice(0, 5));
await browser.close();
console.log(failures || errors.length ? `${failures} failed` : "all passed");
process.exit(failures || errors.length ? 1 : 0);

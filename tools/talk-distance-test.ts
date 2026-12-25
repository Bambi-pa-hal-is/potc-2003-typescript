import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/**
 * How near someone comes before they talk, in the port, against the original's rule (Location.dll 0x10027010 and
 * LAi_ActorDialog): within 2.5 m they talk at once, else they walk up to 1.5 m, running only from beyond 10 m, and when
 * their time runs out they talk from where they are. The side-by-side test compares the same with the original itself.
 */
const show = process.argv.includes("--show"); // to watch: a window, at the game's own pace, with a line on what to look for
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !show,
  args: show
    ? ["--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860", "--window-position=60,40"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: show ? { width: 1280, height: 720 } : { width: 640, height: 400 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

// The game is stepped by hand, a twentieth of a second at a time, so that no slow drawing changes how long things take.
await page.evaluate((show) => {
  const w = window as any;
  const g = w.potc;
  g.shops.ui.close();
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:9999;padding:8px 14px;background:#000c;color:#fff;font:18px sans-serif;text-align:center;white-space:pre;pointer-events:none";
  box.hidden = !show;
  document.body.append(box);
  w.caption = (text: string) => (box.textContent = w.title = text);
  w.until = async (id: string, most: number) => {
    const run: { t: number; flat: number; height: number; clip: string }[] = [];
    let start: unknown = null;
    const began = performance.now();
    for (let t = 0; t < most; t = show ? (performance.now() - began) / 1000 : t + 0.05) {
      const who = g.people.find((p: any) => p.sheet?.get("id") === id);
      if (who) {
        const at = { t, flat: Math.hypot(who.pos.x - g.player.pos.x, who.pos.z - g.player.pos.z), height: Math.abs(who.pos.y - g.player.pos.y), clip: who.character.animator.current?.action?.name ?? "" };
        if (g.talkStarting || g.status.dialog) {
          start = at;
          break;
        }
        run.push(at);
        if (show) {
          // the player looks at whoever is coming
          g.player.viewYaw = Math.atan2(who.pos.x - g.player.pos.x, who.pos.z - g.player.pos.z);
          w.caption(`${w.title.split("\n")[0]}\n${at.flat.toFixed(1)} m off, ${at.height.toFixed(1)} m up or down, ${t.toFixed(1)} s`);
        }
      }
      if (show) await new Promise((r) => requestAnimationFrame(r));
      else {
        g.frame(0.05);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (show && start) {
      const { flat, height, t } = start as { flat: number; height: number; t: number };
      w.caption(`${w.title.split("\n")[0]}\nTalks at ${flat.toFixed(1)} m, ${height.toFixed(1)} m up or down, after ${t.toFixed(1)} s`);
      await new Promise((r) => setTimeout(r, 3500));
    }
    const first = run[0];
    // the quickest second of the way
    let speed = 0;
    for (let i = 0, j = 0; j < run.length; j++) {
      while (run[j].t - run[i].t > 1) i++;
      if (run[j].t - run[i].t > 0.9) speed = Math.max(speed, (run[i].flat - run[j].flat) / (run[j].t - run[i].t));
    }
    return { first, start, speed: Math.round(speed * 100) / 100, ran: run.some((r) => r.clip === "run") };
  };
}, show);

// The arrest in Oxbay's tavern: Fra_arrester_01 comes in downstairs, with 10 seconds to reach the player.
const arrest = await page.evaluate(async () => {
  const w = window as any;
  const g = w.potc;
  const vm = g.session.vm;
  w.caption("Oxbay tavern: the officer comes in below. He must not talk through the floor.");
  await g.enter("Oxbay_tavern", "goto", "goto3");
  // Upstairs over the door: the spot on the upper floor nearest to it, seen from above.
  const door = g.findLocator("reload", "reload1").matrix;
  let best: any = null;
  for (let x = -12; x <= 12; x += 0.5) {
    for (let z = -12; z <= 12; z += 0.5) {
      const at = { x: door[12] + x, y: door[13] + 3.5, z: door[14] + z };
      const f = g.mesh.findNode(at);
      if (f.node < 0 || f.y - door[13] < 2.2) continue;
      const d = Math.hypot(x, z);
      if (!best || d < best.d) best = { d, x: at.x, y: f.y, z: at.z };
    }
  }
  if (!best) return { best };
  g.player.place(g.mesh, best, 0);
  vm.entry("CompleteQuestName", ["Counterspy_Exit_fight"]);
  return { best, door: [door[12], door[13], door[14]], ...(await w.until("Fra_arrester_01", 14)) };
});
check("the officer comes in on the floor below", arrest.first?.height > 2, arrest);
check("he does not talk through the floor", !!arrest.start && ((arrest.start as any).height < 1.8 || (arrest.start as any).t >= 9.5), arrest.start);

/** Someone of the town's own, put this far off, and told to come and talk. */
const come = (metres: number, timeout: number, what: string) =>
  page.evaluate(
    async ([metres, timeout, what]) => {
      const w = window as any;
      const g = w.potc;
      const vm = g.session.vm;
      // The talk of the case before: let it open, then end it.
      for (let i = 0; i < 100 && g.talkStarting; i++) await new Promise((r) => setTimeout(r, 50));
      g.status.dialog = null;
      g.speaker = null;
      w.caption(what);
      await g.enter("Oxbay_town", "reload", "reload1");
      const who = g.people.find((p: any) => p.walker && p.sheet?.get("id") && !p.dead && !p.hostile);
      // Down an open street: a straight way of that length on the walk mesh.
      const from = g.player.pos;
      for (let a = 0; a < 64; a++) {
        const to = { x: from.x + Math.sin((a * Math.PI) / 32) * metres, y: from.y, z: from.z + Math.cos((a * Math.PI) / 32) * metres };
        const f = g.mesh.findNode(to);
        if (f.node < 0 || Math.abs(f.y - from.y) > 1) continue;
        let open = true;
        for (let k = 1; k < 20 && open; k++) open = g.mesh.findNode({ x: from.x + ((to.x - from.x) * k) / 20, y: from.y, z: from.z + ((to.z - from.z) * k) / 20 }).node >= 0;
        if (!open) continue;
        who.walker.teleport({ ...to, y: f.y });
        who.pos = who.walker.pos;
        break;
      }
      vm.entry("LAi_SetActorType", [who.sheet]);
      vm.call("LAi_ActorDialog", [who.sheet, g.session.player, "", timeout, 1]);
      return w.until(who.sheet.get("id"), 20);
    },
    [metres, timeout, what] as const,
  );
const near = await come(2.2, 10, "2.2 m off: talks at once, without coming nearer");
check("someone 2.2 m off talks at once", !!near.start && (near.start as any).t < 0.3 && (near.start as any).flat > 1.9, near);
const walk = await come(7, 20, "7 m off: walks, up to 1.5 m");
check("someone 7 m off walks, up to 1.5 m", !!walk.start && Math.abs((walk.start as any).flat - 1.5) < 0.2 && !walk.ran, walk);
const run = await come(13, 20, "13 m off: runs, then walks the last 4 m");
check("someone 13 m off runs", !!run.start && Math.abs((run.start as any).flat - 1.5) < 0.2 && run.ran, run);
const late = await come(7, 1, "7 m off with only 1 second: talks from where they are");
check("out of time, they talk from where they are", !!late.start && (late.start as any).flat > 4.5 && Math.abs((late.start as any).t - 1) < 0.3, late);

check("no page errors", errors.length === 0, errors);
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Side quests in the real game: the squadrons that come after the player, a prize a quest wants taken, a shot on land. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: process.argv.includes("--show") ? { width: 1280, height: 720 } : { width: 640, height: 360 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "warning" && /ScriptError|not a function|undefined/.test(m.text())) errors.push(m.text());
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

/** To this island's sea, with a quest's reaction run as the ship arrives there. */
const sail = async (island: string, quest: string) => {
  await page.evaluate(
    async ([where, what]) => {
      const g = (window as any).potc;
      g.session.player.set("location", where);
      g.session.vm.entry("CompleteQuestName", [what]);
      await g.enterSea(where, "reload_1");
    },
    [island, quest],
  );
  await page.waitForFunction(() => !(window as any).potc.loading, undefined, { timeout: 60000 });
  return page.evaluate(() => {
    const g = (window as any).potc;
    return g.enemies
      .filter((e: any) => !e.friend && e.group)
      .map((e: any) => ({
        group: e.group,
        id: e.captain.get("id"),
        hostile: e.hostile,
        off: Math.round(Math.hypot(e.war.helm.x - g.helm.x, e.war.helm.z - g.helm.z)),
        depth: Math.round(g.seaChart?.depth(e.war.helm.x, e.war.helm.z) ?? -50),
      }));
  });
};

const hunts: [string, string, string][] = [
  ["Redmond", "Convoy_Virgile_Boon", "Virgile Boon"],
  ["Redmond", "thomas_contraband_12_exit_2", "Smugglers_squadron2"],
];
for (const [island, quest, group] of hunts) {
  const ships = await sail(island, quest);
  const her = ships.filter((s: any) => s.group === group);
  check(`${quest}: ${group} is on the water`, her.length > 0, ships);
  check("  beside the player, in deep water, and after them", her.every((s: any) => s.off > 40 && s.off < 400 && s.depth <= -14 && s.hostile), her);
}

// The smuggler taken: ransack_main.c leaves her with ShipDead by boarding, and O'Reily must hear of it.
const taken = await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, mainIndex } = g.session;
  const index = g.session.indexOf("Pirate Captain 04");
  const before = vm.globals.get("bquestdisablemapenter");
  vm.call("ShipDead", [index, vm.defines.get("kill_by_abordage"), mainIndex]);
  g.session.events.run("QuestsCheck", []);
  await new Promise((r) => setTimeout(r, 3000));
  return { before, after: vm.globals.get("bquestdisablemapenter"), told: g.session.characterAt(g.session.indexOf("Thomas O'Reily")).get("quest.contraband") };
});
check("the captured smuggler counts as boarded", taken.told === "boarding" && taken.before === 1 && taken.after === 0, taken);

const shot = await page.evaluate(async () => {
  const g = (window as any).potc;
  const played: string[] = [];
  const play = g.sound.play.bind(g.sound);
  g.sound.play = (name: string, ...rest: unknown[]) => (played.push(name), play(name, ...rest));
  await g.enter("Redmond_town_01", "reload", "reload1");
  g.session.player.set("location", "Redmond_town_01");
  g.session.vm.entry("CompleteQuestName", ["shooting_in_artois_begin"]);
  await new Promise((r) => setTimeout(r, 1500));
  return { played, puffs: g.particles?.systems.length ?? 0, at: g.location.id };
});
check("a shot in the street is heard and leaves smoke", shot.puffs > 0 && shot.played.some((n) => /pistol_shot1/.test(n)), shot);
const note = await page.evaluate(() => {
  const g = (window as any).potc;
  const played: string[] = [];
  g.sound.play = (name: string) => void played.push(name);
  g.session.vm.entry("AddQuestRecord", ["Kill_Ogario", "1"]);
  return played;
});
check("a new page in the logbook is heard", note.includes("notebook"), note);
check("no script errors", !errors.length, errors.slice(0, 5));
await browser.close();
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);

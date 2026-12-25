import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** The hands on deck, on the real game: off Oxbay with a ship beside. Needs a running dev server. */
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: process.argv.includes("--show") ? { width: 1280, height: 720 } : { width: 960, height: 540 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (/Ship_Walk|PeopleOnShip/.test(m.text())) errors.push(m.text().slice(0, 300));
});
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(async () => {
  const g = (window as any).potc;
  const { vm, mainIndex, player } = g.session;
  g.shops.ui.close();
  player.path("quest", false).children.delete("story_leavingoxbay");
  vm.entry("Group_CreateGroup", ["Squadron"]);
  vm.entry("Group_AddCharacter", ["Squadron", "Remy Gatien"]);
  vm.entry("SetCharacterRelationBoth", [mainIndex, g.session.indexOf("Remy Gatien"), vm.defines.get("relation_friend")]);
  vm.entry("Group_SetGroupCommander", ["Squadron", "Remy Gatien"]);
  vm.entry("Group_SetAddress", ["Squadron", "Oxbay", "Quest_Ships", "Quest_Ship_7"]);
  await g.enterSea("Oxbay", "reload_1");
  g.stormLock = 0;
  const { helm } = g.enemies[0].war;
  Object.assign(g.helm, { x: helm.x + 45, z: helm.z, yaw: helm.yaw, sail: 0, speed: 0 });
  g.flagship.invulnerable = true;
});
const crews = () => page.evaluate(() => {
  const g = (window as any).potc;
  return [...g.crews].map(([model, c]: any) => ({
    own: model === g.shipModel, shown: c?.group.visible, hands: c?.crew.hands, bodies: c?.group.children.length,
    seen: c?.group.children.filter((b: any) => b.visible).length,
    at: c?.crew.sailors.map((s: any) => [s.x, s.y, s.z, s.clip]),
  }));
});
/** From off the beam, looking at the deck. */
const shoot = async (whose: "own" | "other", name: string, back: number, up: number) => {
  await page.evaluate(({ whose, back, up }) => {
    const g = (window as any).potc;
    const h = whose === "own" ? g.helm : g.enemies[0].war.helm;
    const camera = g.camera;
    g.testView = () => {
      camera.position.set(h.x + Math.cos(h.yaw) * back, up, -(h.z - Math.sin(h.yaw) * back));
      camera.lookAt(h.x, 3, -h.z);
      camera.updateMatrixWorld();
    };
    if (!g.testRender) {
      g.testRender = g.updateCrews.bind(g);
      g.updateCrews = (dt: number) => { g.testView?.(); g.testRender(dt); };
      const lookAt = camera.lookAt.bind(camera);
      camera.lookAt = (...a: any[]) => { lookAt(...a); if (g.testView) { const v = g.testView; g.testView = null; v(); g.testView = v; } };
    }
  }, { whose, back, up });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${name}.png` });
};

await page.waitForFunction(() => (window as any).potc.crews.size === 2 && [...(window as any).potc.crews.values()].every((c: any) => c && c.group.children.length === c.crew.sailors.length), undefined, { timeout: 30000 }).catch(() => {});
const before = await crews();
const brief = (list: typeof before) => list.map((c) => ({ ...c, at: c.at?.length }));
check("both ships have hands on deck, three tenths of them", before.length === 2 && before.every((c) => c.at.length === Math.trunc(c.hands * 0.3) && c.bodies === c.at.length), brief(before));
await shoot("other", "crew-other", 32, 16);
await shoot("own", "crew-own", 16, 9);
const after = await crews();
const moved = after.map((c, i) => c.at.filter((s: any, k: number) => Math.hypot(s[0] - before[i].at[k][0], s[2] - before[i].at[k][2]) > 0.2).length);
check("and they go about", moved.every((n) => n > 0), moved);
check("they are drawn up close", after.every((c) => c.seen > 0), after.map((c) => c.seen));
const far = await page.evaluate(() => {
  const g = (window as any).potc;
  g.testView = () => g.camera.position.set(g.helm.x + 600, 20, -g.helm.z);
  g.updateCrews(0.01);
  const seen = [...g.crews.values()].map((c: any) => c.group.children.filter((b: any) => b.visible).length);
  g.testView = null;
  return seen;
});
check("and not from six hundred metres", far.every((n) => n === 0), far);
const war = await page.evaluate(() => {
  const g = (window as any).potc;
  g.enemies[0].hostile = true;
  g.updateCrews(0.01);
  const count = (own: boolean) => [...g.crews].filter(([m]: any) => (m === g.shipModel) === own).map(([, c]: any) => [c.crew.sailors.length, c.crew.hands])[0];
  const at = [count(true), count(false)];
  g.toggleCamera();
  g.updateCrews(0.01);
  const deck = [!!g.deckView, g.crews.get(g.shipModel).group.visible, g.crews.get(g.enemies[0].model).group.visible];
  g.toggleCamera();
  g.enemies[0].war.sinking = true;
  g.updateCrews(0.01);
  return { at, deck, left: g.crews.size };
});
check("with an enemy near, half the player's hands come up, and the other ship's stay as they are", war.at[0][0] === Math.trunc(war.at[0][1] * 0.5) && war.at[1][0] === Math.trunc(war.at[1][1] * 0.3), war.at);
check("from the deck camera only the other ship's are drawn", war.deck[0] && !war.deck[1] && war.deck[2], war.deck);
check("a sinking ship loses hers", war.left === 1, war.left);
const cost = await page.evaluate(() => {
  const g = (window as any).potc;
  const own = g.crews.get(g.shipModel);
  g.testView = () => g.camera.position.set(g.helm.x + 20, 10, -g.helm.z);
  g.updateCrews(0.016);
  const seen = own.group.children.filter((b: any) => b.visible).length;
  const t = performance.now();
  for (let i = 0; i < 100; i++) g.updateCrews(0.016);
  return { ms: (performance.now() - t) / 100, sailors: own.crew.sailors.length, seen };
});
check("they cost little", cost.seen > 0 && cost.ms < 3, cost);
console.log("errors", errors);
console.log(failures || errors.length ? `${failures} failed` : "all passed");
await browser.close();
process.exit(failures || errors.length ? 1 : 0);

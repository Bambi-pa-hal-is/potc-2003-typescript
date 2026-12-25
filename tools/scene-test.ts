import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakePointerLock } from "./fake-lock";

/** Story scenes: the doors and the save button between StartQuestMovie and EndQuestMovie, and the artefact's plasma. */
const out = "shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !process.argv.includes("--show"),
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-webgl", "--window-size=1296,860"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (/ScriptError|THREE.*rror|not a function/.test(m.text())) errors.push(m.text().slice(0, 400)); });
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
};
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });

const doors = await page.evaluate(async () => {
  const g = (window as any).potc;
  g.shops.ui.close();
  await g.enter("Oxbay_town", "reload", "reload1");
  g.frame = () => {}; // still, so that nobody walks up meanwhile
  const { vm } = g.session;
  const link = g.location.reloads.find((r: any) => !r.auto && g.findLocator("reload", r.name) && vm.call("chrCheckReload", [vm.globals.get("locations")[vm.call("FindLocation", ["Oxbay_town"])], r.name]));
  const l = g.findLocator("reload", link.name);
  Object.assign(g.player.pos, { x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] });
  g.people.length = 0;
  const heard: string[] = [];
  const play = g.sound.play;
  g.sound.play = (n: string) => void heard.push(n);
  const look = async () => {
    g.updateNearby();
    const at = { door: g.nearbyDoor?.name ?? null, shut: g.shutDoor, save: g.canSave };
    if (!g.nearbyDoor) await g.interact();
    return { ...at, where: g.location.id, heard: heard.splice(0) };
  };
  const out: any = { before: await look() };
  vm.call("StartQuestMovie", [1, 0, 0]);
  out.scene = await look();
  vm.call("StartQuestMovie", [1, 1, 0]);
  out.inner = await look();
  vm.call("EndQuestMovie", []);
  vm.call("EndQuestMovie", []);
  out.after = await look();
  vm.call("chrEnableReloadLocator", ["Oxbay_town", link.name, 0]);
  out.closed = await look();
  vm.call("chrEnableReloadLocator", ["Oxbay_town", link.name, 1]);
  g.sound.play = play;
  delete g.frame;
  return out;
});
check("before the scene the door opens and the game can be saved", !!doors.before.door && doors.before.save && !doors.before.shut, doors.before);
check("in a scene every door is shut, with a knock, and nothing is saved", !doors.scene.door && doors.scene.shut && !doors.scene.save && doors.scene.heard.includes("knock") && doors.scene.where === "Oxbay_town", doors.scene);
check("a scene within it may let the player save", !doors.inner.door && doors.inner.save, doors.inner);
check("after it all is as before", JSON.stringify(doors.after) === JSON.stringify(doors.before), doors.after);
check("a door a quest has shut knocks too", !doors.closed.door && doors.closed.shut && doors.closed.heard.includes("knock"), doors.closed);

await page.evaluate(async () => {
  const g = (window as any).potc;
  g.session.player.path("quest", false).children.delete("story_leavingoxbay");
  await g.enterSea("Oxbay", g.shops.island("Oxbay").reloads[0].name);
  g.onVideo = (_: string, done: () => void) => setTimeout(done, 50);
  g.session.vm.entry("CompleteQuestName", ["post_use_artefact"]);
});
await page.waitForFunction(() => !!(window as any).potc.plasma, undefined, { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(3500);
const ball = await page.evaluate(() => {
  const g = (window as any).potc;
  if (!g.plasma) return null;
  const { ball, from } = g.plasma;
  const ship = g.shipModel.group.position;
  return { from: from.toArray(), up: ball.group.position.y - ship.y, box: g.shipModel.box.toArray(), motes: ball.clock.motes.length, light: g.lighting.lightFalloff[0].toArray() };
});
check("the artefact's plasma hangs over the ship, with its motes and light", !!ball && ball.motes > 20 && ball.up > ball.box[1] / 2 && ball.light[3] === 100, ball);
await page.screenshot({ path: `${out}/scene-plasma.png` });
const gone = await page.evaluate(async () => {
  const g = (window as any).potc;
  await g.enter("Oxbay_port", "reload", "reload1");
  return { plasma: !!g.plasma, at: g.location.id };
});
check("and is gone once ashore", !gone.plasma, gone);
check("no errors", errors.length === 0, errors.slice(0, 4));
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

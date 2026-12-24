import { chromium } from "playwright-core";

/** The player's real input path: click to lock the pointer, physical keys, mouse movement. */
const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 120000 });

const read = () =>
  page.evaluate(() => {
    const g = (window as any).potc;
    const p = g.player;
    return {
      x: p.pos.x,
      y: p.pos.y,
      z: p.pos.z,
      yaw: p.viewYaw,
      pitch: p.pitch,
      air: p.air,
      fp: p.firstPerson,
      fight: p.fighting,
      action: g.character.animator.actionName,
      prompt: g.status.prompt,
      id: g.location.id,
      speed: p.speed,
      locked: document.pointerLockElement?.id ?? null,
    };
  });

let failures = 0;
function check(name: string, ok: boolean, detail: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
}

await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => (window as any).potc.shops.ui.close()); // past the main menu
await page.waitForTimeout(400);
// Closing the menu takes the mouse by itself. A click after that would be an attack, which draws the sword.
if ((await page.evaluate(() => document.pointerLockElement)) === null) await page.mouse.click(640, 360);
await page.waitForTimeout(500);
const locked = await read();
check("click locks the pointer", locked.locked === "view", locked.locked);
check("overlay hides", await page.isHidden("#overlay"), null);

const a = await read();
await page.keyboard.down("KeyW");
await page.waitForTimeout(1200);
const running = await read();
await page.keyboard.up("KeyW");
check("W runs", Math.hypot(running.x - a.x, running.z - a.z) > 2, { speed: running.speed, action: running.action });
check("W plays the run clip", running.action === "run", running.action);

// The pier is narrow, so strafing and sprinting are measured on the wide deck by the town gate.
await page.evaluate(() => (window as any).potc.enter("Oxbay_port", "goto", "goto15"));
await page.waitForTimeout(300);
for (const [name, key] of [["D", "KeyD"], ["A", "KeyA"], ["S", "KeyS"]] as const) {
  await page.evaluate(() => (window as any).potc.enter("Oxbay_port", "goto", "goto15"));
  await page.waitForTimeout(200);
  await page.keyboard.down(key);
  await page.keyboard.down("Shift");
  await page.waitForTimeout(350);
  const sample = await read();
  await page.keyboard.up("Shift");
  await page.keyboard.up(key);
  check(`${name} with Shift sprints`, Math.abs(sample.speed - 6.46) < 0.1, sample.speed);
}
await page.evaluate(() => (window as any).potc.enter("Oxbay_port", "goto", "goto15"));
await page.waitForTimeout(200);
await page.keyboard.down("KeyD");
await page.waitForTimeout(350);
const strafe = await read();
await page.keyboard.up("KeyD");
check("D alone runs at the same speed as W", Math.abs(strafe.speed - 3.8) < 0.1, strafe.speed);

await page.waitForTimeout(300);
await page.mouse.move(640, 360); // no click put the cursor anywhere yet, and the first move has nothing to measure from
await page.waitForTimeout(100);
const b = await read();
await page.mouse.move(800, 300);
await page.mouse.move(820, 310);
await page.waitForTimeout(300);
const c = await read();
check("mouse turns the view", Math.abs(c.yaw - b.yaw) > 0.01, { from: b.yaw, to: c.yaw });

const ground = (await read()).y;
await page.keyboard.press("Space", { delay: 50 });
let peak = ground;
let wasAir = false;
for (let i = 0; i < 30; i++) {
  const s = await read();
  peak = Math.max(peak, s.y);
  wasAir ||= s.air;
  await page.waitForTimeout(25);
}
check("Space jumps", wasAir && peak > ground + 0.3, { rise: +(peak - ground).toFixed(2) });

await page.keyboard.press("Tab");
await page.waitForTimeout(150);
check("Tab leaves the camera alone", !(await read()).fp, null);
const scroll = async (notches: number) => {
  for (let i = 0; i < Math.abs(notches); i++) await page.mouse.wheel(0, 100 * Math.sign(notches));
  await page.waitForTimeout(1200);
  return page.evaluate(() => (window as any).potc.cameraGap as number);
};
const far = await scroll(30);
check("the wheel takes the camera out, no further than 8 m", far > 3 && far <= 8, far);
await scroll(-30);
check("all the way in is first person", (await read()).fp, null);
const near = await scroll(1);
check("and a notch out leaves it", !(await read()).fp && near < 1.5, near);
await scroll(5);

await page.keyboard.press("KeyR");
await page.waitForTimeout(200);
check("R draws", (await read()).fight, (await read()).action);
await page.waitForTimeout(1500);
await page.mouse.down();
await page.waitForTimeout(150);
await page.mouse.up();
check("left mouse attacks", /attack/i.test((await read()).action), (await read()).action);
await page.waitForTimeout(1500);
await page.keyboard.press("KeyR");
await page.waitForTimeout(1500);

await page.evaluate(() => (window as any).potc.enter("Oxbay_port", "reload", "reload1"));
await page.waitForTimeout(600);
const atDoor = await read();
check("a door shows its prompt", !!atDoor.prompt, atDoor.prompt);
await page.keyboard.press("KeyE");
await page.waitForFunction(() => (window as any).potc.location.id === "Oxbay_town", undefined, { timeout: 30000 }).catch(() => {});
const after = await read();
check("E goes through", after.id === "Oxbay_town", after.id);

await page.keyboard.press("Escape");
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);

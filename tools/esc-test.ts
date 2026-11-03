import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";

/** Real OS keys and clicks on a real window, because the browser treats those differently from automation. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--window-position=0,0", "--window-size=1280,800"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.addInitScript(`
  window.__name = (f) => f;
  window.log = [];
  const t0 = performance.now();
  const say = (s) => window.log.push(Math.round(performance.now() - t0) + " " + s);
  window.say = say;
  const req = Element.prototype.requestPointerLock;
  Element.prototype.requestPointerLock = function (...a) {
    say("requestPointerLock active=" + navigator.userActivation.isActive);
    const p = req.apply(this, a);
    return p && p.catch ? p.catch((e) => { say("rejected " + e.message); }) : p;
  };
  document.addEventListener("pointerlockerror", () => say("pointerlockerror"));
  document.addEventListener("pointerlockchange", () => say("change locked=" + !!document.pointerLockElement));
  addEventListener("keydown", (e) => say("keydown " + e.code + (e.repeat ? " repeat" : "")), true);
  addEventListener("keyup", (e) => say("keyup " + e.code), true);
`);
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.goto("http://127.0.0.1:5180/");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.waitForFunction(() => (window as any).potc.shops?.ui.open, undefined, { timeout: 60000 });
await page.evaluate(() => {
  new MutationObserver(() => (window as any).say("overlay hidden=" + (document.querySelector("#overlay") as HTMLElement).hidden)).observe(document.querySelector("#overlay")!, { attributes: true, attributeFilter: ["hidden"] });
});
const ps = (script: string) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" });
const PRELUDE = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")] public static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);
[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);}
'@
$p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Pirates*' } | Select-Object -First 1
if ($p) { [W]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }
Start-Sleep -Milliseconds 120
`;
const KEYS: Record<string, [number, number]> = { "{ESC}": [0x1b, 0x01], "{F2}": [0x71, 0x3c], "{E}": [0x45, 0x12] };
const key = (k: string) => { const [v, s] = KEYS[k]; ps(`${PRELUDE}[W]::keybd_event(${v},${s},0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 70; [W]::keybd_event(${v},${s},2,[UIntPtr]::Zero)`); };
const box = async () => page.evaluate(() => ({ x: window.screenX + (window.outerWidth - window.innerWidth) / 2, y: window.screenY + window.outerHeight - window.innerHeight - 8 }));
const click = async (x = 640, y = 360) => {
  const b = await box();
  ps(`${PRELUDE}[W]::SetCursorPos(${Math.round(b.x + x)},${Math.round(b.y + y)}); Start-Sleep -Milliseconds 80; [W]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 50; [W]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`);
};
const ui = () => page.evaluate(() => {
  const g = (window as any).potc;
  return { open: g.shops.ui.open, node: g.shops.ui.current, overlay: (document.querySelector("#overlay") as HTMLElement).hidden ? "hidden" : "SHOWN", locked: !!document.pointerLockElement };
});
const say = (s: string) => page.evaluate((x) => (window as any).say("--- " + x), s);
const wait = (ms: number) => page.waitForTimeout(ms);

await page.evaluate(() => (window as any).potc.shops.ui.close());
await wait(500);
await click();
await wait(1500);
const ENTER: [number, number] = [0x0d, 0x1c];
KEYS["{ENTER}"] = ENTER;
const REPS = Number(process.argv[2] ?? 5);
const results: string[] = [];
for (let run = 0; run < REPS; run++) {
  for (const gap of [1200, 180]) {
    await say(`run ${run} gap ${gap}`);
    key("{F2}");
    await wait(1200);
    key("{ENTER}"); // the select menu opens on Character
    await wait(1200);
    await wait(6000); // past transient activation: Esc must get by with none, as for a player reading the screen
    key("{ESC}"); // out of Character
    await wait(gap);
    key("{ESC}"); // out of the select menu
    await wait(300);
    // Click straight away, as someone would on seeing Click to play, and keep clicking until it takes.
    let clicks = 0;
    for (let i = 0; i < 6; i++) {
      const s = await page.evaluate(() => ({ overlay: !(document.querySelector("#overlay") as HTMLElement).hidden, locked: !!document.pointerLockElement, open: (window as any).potc.shops.ui.open }));
      if (s.locked) break;
      if (!s.overlay) { await wait(400); continue; }
      clicks++;
      await click();
      await wait(300);
    }
    await wait(2000);
    const end = await ui();
    results.push(`run ${run} gap ${gap}: clicks ${clicks}, ended ${JSON.stringify(end)}`);
    await wait(500);
  }
}
console.log(results.join(String.fromCharCode(10)));
const failed = results.filter((r) => !/clicks [01],.*"locked":true/.test(r)).length;
const log: string[] = await page.evaluate(() => (window as any).log);
console.log(log.filter((l) => /rejected|error|locked=/.test(l)).join(String.fromCharCode(10)));
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);

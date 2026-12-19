import { chromium } from "playwright-core";
import { createServer } from "node:http";
/**
 * A windowed Chrome on the walk that a second process can drive: POST JavaScript to http://127.0.0.1:5190/eval and it
 * runs in the page (awaited, JSON result back); GET /shot?name=x saves shots/remote-x.png. For watching a person's
 * play session while talking it through.
 */
const start = process.argv[2] ?? "";
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: false, args: ["--ignore-gpu-blocklist", "--window-size=1100,760", "--window-position=40,40"] });
const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
await page.goto(`http://127.0.0.1:5180/?walk${start ? `=${start}` : ""}`);
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
await page.waitForFunction(() => document.body.innerText.includes("PgDn"), undefined, { timeout: 180000 });
await page.evaluate(() => { const g = (window as any).potc; g.session.vm.entry("LAi_SetImmortal", [g.session.player, 1]); });
console.log("ready");
createServer(async (req, res) => {
  try {
    if (req.url?.startsWith("/shot")) {
      const name = new URL(req.url, "http://x").searchParams.get("name") ?? "now";
      await page.screenshot({ path: `shots/remote-${name}.png` });
      res.end(`shots/remote-${name}.png`);
      return;
    }
    let body = "";
    for await (const c of req) body += c;
    const out = await page.evaluate(`(async () => { ${body} })()`);
    res.end(JSON.stringify(out));
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e));
  }
}).listen(5190, "127.0.0.1");
await new Promise<void>((done) => page.on("close", () => done()));
await browser.close();
process.exit(0);

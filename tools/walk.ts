import { chromium } from "playwright-core";

/**
 * Opens the main-quest walk (src/dev/walkthrough.ts) in a real Chrome window: each step teleports to a place of the
 * story with the story set up as the scripts have it, and says what to do. Page Down moves on. Needs a running dev
 * server. Close the window to finish.
 */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  args: ["--ignore-gpu-blocklist", "--start-maximized"],
});
const page = await browser.newPage({ viewport: null });
const start = process.argv[2]; // npm run walk -- 9
await page.goto(`http://127.0.0.1:5180/?walk${start ? `=${start}` : ""}`);
console.log("The walk is open. Click in the window to play, Page Down for the next step. Close the window when done.");
await new Promise<void>((done) => page.on("close", () => done()));
await browser.close();

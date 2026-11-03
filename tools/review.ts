import { chromium } from "playwright-core";

/**
 * Opens the guided tour (src/dev/tour.ts) in a real Chrome window for a person to look the game over: each stop
 * says what to look at, and Page Down moves on. Needs a running dev server. Close the window to finish.
 */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  args: ["--ignore-gpu-blocklist", "--start-maximized"],
});
const page = await browser.newPage({ viewport: null });
await page.goto("http://127.0.0.1:5180/?tour");
console.log("The tour is open. Click in the window to play, Page Down for the next stop. Close the window when done.");
await new Promise<void>((done) => page.on("close", () => done()));
await browser.close();

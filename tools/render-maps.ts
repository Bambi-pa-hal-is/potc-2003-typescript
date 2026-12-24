import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import type { MapIndex } from "../src/engine/landmap";
import { fakePointerLock } from "./fake-lock";

/**
 * Draws every location, every island and the world from above into maps/, once: a picture for each place that looks different, and index.json with
 * what part of the world each one shows and where its doors are. They are made from the game's own models, so like
 * shirts/ the folder stays out of git. Give location ids to redo only those.
 */
const out = path.resolve(import.meta.dirname, "../maps");
const only = new Set(process.argv.slice(2).map((a) => a.toLowerCase()));
mkdirSync(out, { recursive: true });

// Its own server, so it neither needs nor disturbs the one the game is played on.
const root = path.resolve(import.meta.dirname, "..");
const url = "http://127.0.0.1:5191/";
const server = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "--port", "5191", "--logLevel", "warn"], { cwd: root, stdio: "inherit" });
for (let i = 0; ; i++) {
  if (await fetch(`${url}maps/none.png`).then(() => true, () => false)) break; // any answer will do
  if (i > 60 || server.exitCode !== null) throw new Error("the server did not start");
  await new Promise((r) => setTimeout(r, 500));
}
/** Tabs drawing side by side. Each runs the whole game, so not more. */
const TABS = 3;
const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--use-angle=d3d11"],
});
let failed = 0;
try {
  const indexFile = path.join(out, "index.json");
  const index: MapIndex = only.size && existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : { locations: {}, pictures: {} };
  let next = 0;
  let done = 0;
  const tab = async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
    await fakePointerLock(page);
    page.on("pageerror", (e) => console.log(`pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !m.text().includes("404") && console.log(`console: ${m.text()}`));
    await page.goto(url, { waitUntil: "commit" });
    await page.waitForFunction(() => document.querySelector("#overlay.ready, #overlay.error"), undefined, { timeout: 120000 });
    if (await page.$("#overlay.error")) throw new Error((await page.textContent("#overlay-text")) ?? "the game did not start");
    const all = await page.evaluate(async () => {
      const maps = await import(/* @vite-ignore */ "/src/dev/locationmaps.ts" as string);
      (window as any).maps = maps;
      (window as any).potc.frame = () => {}; // the game itself need not be drawn meanwhile
      return maps.mapJobs((window as any).potc) as { ids: string[] }[];
    });
    const jobs = all.filter(({ ids }) => !only.size || ids.some((id) => only.has(id)));
    while (next < jobs.length) {
      const { ids } = jobs[next++];
      const name = ids[0].replace(/[^a-z0-9_]+/g, "_");
      try {
        const made = await page.evaluate((id) => (window as any).maps.renderMap((window as any).potc, id), ids[0]);
        writeFileSync(path.join(out, `${name}.webp`), Buffer.from(made.image, "base64"));
        index.pictures[name] = { file: `${name}.webp`, ...made.picture };
        for (const id of ids) index.locations[id] = name;
        done++;
      } catch (e) {
        failed++;
        console.log(`failed  ${ids.join(", ")}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
  };
  await Promise.all(Array.from({ length: only.size ? 1 : TABS }, tab));
  writeFileSync(indexFile, JSON.stringify(index));
  console.log(`${done} pictures for ${Object.keys(index.locations).length} places in ${out}, ${failed} failed`);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);

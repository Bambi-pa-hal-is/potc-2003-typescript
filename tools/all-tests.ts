import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

/**
 * Every check, one after another, with the browser tests in real Chrome windows to watch. It starts the dev server if
 * none is running, carries on past a failure so all of it gets seen, and ends with a table.
 *
 *   npm run all-test               everything except test:input
 *   npm run all-test -- --input    test:input as well, which takes over the mouse and keyboard
 *   npm run all-test -- --from 11  on from step 11
 *   npm run all-test -- --quick    without the sweep through every location
 */
const root = path.resolve(import.meta.dirname, "..");
const SERVER = "http://127.0.0.1:5180/";
const args = process.argv.slice(2);

interface Step {
  name: string;
  command: string;
  /** Wants the dev server. */
  browser?: boolean;
}

const steps: Step[] = [
  { name: "Types", command: "npx tsc --noEmit" },
  { name: "Unit tests", command: "npx vitest run --reporter=verbose" },
  { name: "Shaders", command: "npx tsx tools/check-shaders.ts" },
  { name: "Scripts parse", command: "npx tsx tools/audit-scripts.ts" },
  { name: "Assets parse", command: "npx tsx tools/audit-assets.ts" },
  { name: "Game boots", command: "npx tsx tools/audit-boot.ts" },
  { name: "Shops and chests", command: "npx tsx tools/shop-test.ts shots --show", browser: true },
  { name: "World map and sea", command: "npx tsx tools/map-test.ts shots --show", browser: true },
  { name: "Talking and fighting", command: "npx tsx tools/play-test.ts shots --show", browser: true },
  { name: "The opening tutorial", command: "npx tsx tools/tutorial-test.ts shots --show", browser: true },
  { name: "Quest ships at sea", command: "npx tsx tools/quest-sea-test.ts shots --show", browser: true },
  { name: "Quest fights", command: "npx tsx tools/group-test.ts --show", browser: true },
  { name: "Taking a fort", command: "npx tsx tools/fort-test.ts --show", browser: true },
  { name: "Land encounters", command: "npx tsx tools/fantom-test.ts --show", browser: true },
  { name: "A battle met on the map", command: "npx tsx tools/battle-test.ts --show", browser: true },
  { name: "The bow and stern guns", command: "npx tsx tools/guns-test.ts shots --show", browser: true },
  { name: "The hands on deck", command: "npx tsx tools/crew-test.ts shots --show", browser: true },
  { name: "The other captains", command: "npx tsx tools/captains-test.ts --show", browser: true },
  { name: "The sea abilities", command: "npx tsx tools/sea-abilities-test.ts shots --show", browser: true },
  { name: "Smoke, explosions and cargo", command: "npx tsx tools/sea-effects-test.ts shots --show", browser: true },
  { name: "Fires, candles and smoke on land", command: "npx tsx tools/land-effects-test.ts shots --show", browser: true },
  { name: "Officers in boarding fights", command: "npx tsx tools/boarding-officers-test.ts shots --show", browser: true },
  { name: "Sharks, fish and the periscope", command: "npx tsx tools/sea-creatures-test.ts shots --show", browser: true },
  { name: "Lizards, rats, flies, splashes and blade streaks", command: "npx tsx tools/land-animals-test.ts shots --show", browser: true },
  { name: "The sails", command: "npx tsx tools/sails-test.ts shots --show", browser: true },
  { name: "Rain stays outdoors", command: "npx tsx tools/rain-test.ts --show", browser: true },
  { name: "The command menus", command: "npx tsx tools/command-test.ts shots --show", browser: true },
  { name: "The abilities screen", command: "npx tsx tools/abilities-test.ts shots --show", browser: true },
  { name: "How near talks begin", command: "npx tsx tools/talk-distance-test.ts --show", browser: true },
  { name: "Side quests, step by step", command: "npx tsx tools/side-quests-test.ts --show", browser: true },
  { name: "Side quests, played", command: "npx tsx tools/side-quest-play-test.ts --show", browser: true },
  { name: "What people do all day", command: "npx tsx tools/habits-test.ts shots", browser: true },
  { name: "Poison, the way on J, and pictures of saves", command: "npx tsx tools/physic-test.ts shots", browser: true },
  { name: "Massoni", command: "npx tsx tools/massoni-test.ts --show", browser: true },
  { name: "The main quest walk", command: "npx tsx tools/walkthrough-test.ts shots --show", browser: true },
];
if (!args.includes("--quick")) steps.push({ name: "Every location", command: "npx tsx tools/shot.ts shots --sweep --show", browser: true });
if (args.includes("--input")) steps.push({ name: "Real mouse and keys", command: "npx tsx tools/input-test.ts", browser: true });

// --from 11: on from step 11, as the headings number them.
const from = args.includes("--from") ? Number(args[args.indexOf("--from") + 1]) || 1 : 1;

const serving = async () => {
  try {
    return (await fetch(SERVER, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
};

function run(command: string): Promise<number> {
  return new Promise((done) => {
    const child = spawn(command, { cwd: root, shell: true, stdio: "inherit" });
    child.on("close", (code) => done(code ?? 1));
    child.on("error", () => done(1));
  });
}

let server: ChildProcess | null = null;
if (steps.some((s) => s.browser) && !(await serving())) {
  console.log("Starting the dev server");
  server = spawn("npx vite --logLevel warn", { cwd: root, shell: true, stdio: "ignore" });
  for (let i = 0; i < 40 && !(await serving()); i++) await new Promise((wait) => setTimeout(wait, 500));
}

const results: { name: string; ok: boolean; seconds: number }[] = [];
for (const [i, step] of steps.entries()) {
  if (i + 1 < from) continue;
  console.log(`\n=== ${i + 1}/${steps.length}  ${step.name} ===`);
  const start = performance.now();
  const code = await run(step.command);
  results.push({ name: step.name, ok: code === 0, seconds: (performance.now() - start) / 1000 });
}

if (server?.pid) {
  // Through the shell's whole tree on Windows, or vite outlives it and holds the port.
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  else server.kill();
}

console.log("\n=== Results ===");
for (const r of results) console.log(`${r.ok ? "pass" : "FAIL"}  ${r.name.padEnd(24)} ${r.seconds.toFixed(0).padStart(5)} s`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} of ${results.length} failed` : `\nAll ${results.length} passed`);
if (!args.includes("--input")) console.log("test:input was left out, as it takes the mouse: add -- --input to include it");
process.exit(failed ? 1 : 0);

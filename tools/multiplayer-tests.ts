import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * Every test of multiplayer, one after another, with both players' Chrome windows to watch. Carries on past a failure and
 * ends with a table. All that is said is kept in shots/multiplayer.log.
 *
 *   npm run test:multiplayer                 everything
 *   npm run test:multiplayer -- --from 4     on from step 4
 *   npm run test:multiplayer -- --hidden     without the windows
 */
const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const show = args.includes("--hidden") ? "" : " --show";
const from = args.includes("--from") ? Number(args[args.indexOf("--from") + 1]) || 1 : 1;
const steps = [
  { name: "Lobbies, rules and the shared story", command: "npx vitest run tests/lobby.test.ts tests/rules.test.ts tests/storysource.test.ts" },
  { name: "New Game, alone or together", command: `npx tsx tools/new-game-test.ts${show}` },
  { name: "Playing together", command: `npx tsx tools/together-test.ts${show}` },
  { name: "Where the story expects one player", command: `npx tsx tools/together-story-test.ts${show}` },
  { name: "Chapters of the main quest, played", command: `npx tsx tools/together-chapter-test.ts${show}` },
  { name: "Every stop of the main quest", command: `npx tsx tools/together-quest-test.ts${show}` },
];

mkdirSync(path.join(root, "shots"), { recursive: true });
const log = createWriteStream(path.join(root, "shots/multiplayer.log"));
const say = (text: string) => {
  process.stdout.write(text);
  log.write(text);
};

const run = (command: string): Promise<{ ok: boolean; failed: string[] }> => new Promise((done) => {
  const child = spawn(command, { cwd: root, shell: true, stdio: ["ignore", "pipe", "pipe"] });
  let all = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => {
    all += String(data);
    say(String(data));
  });
  child.on("close", (code) => done({ ok: code === 0, failed: all.split(/\r?\n/).filter((line) => line.startsWith("FAIL")).map((line) => line.slice(0, 160)) }));
  child.on("error", () => done({ ok: false, failed: [] }));
});

const results: { name: string; ok: boolean; seconds: number; failed: string[] }[] = [];
for (const [i, step] of steps.entries()) {
  if (i + 1 < from) continue;
  say(`\n=== ${i + 1}/${steps.length}  ${step.name} ===\n`);
  const start = performance.now();
  results.push({ name: step.name, ...(await run(step.command)), seconds: (performance.now() - start) / 1000 });
}

say("\n=== Results ===\n");
for (const r of results) {
  say(`${r.ok ? "pass" : "FAIL"}  ${r.name.padEnd(38)} ${r.seconds.toFixed(0).padStart(5)} s\n`);
  for (const line of r.failed) say(`        ${line}\n`);
}
const failed = results.filter((r) => !r.ok).length;
say(failed ? `\n${failed} of ${results.length} failed\n` : `\nAll ${results.length} passed\n`);
log.end(() => process.exit(failed ? 1 : 0));

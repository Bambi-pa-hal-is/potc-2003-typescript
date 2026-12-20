/** NPC entry/movement comparison. See tools/sbs/AI-TEST.md. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OriginalGame, ROOT } from "./sbs/original";
import { PortGame } from "./sbs/port";
import { followHarness, tileGames } from "./sbs/watch";
import { comparePeople } from "./sbs/ai-compare";
import { movementReport, repeatability, repeatabilityReport } from "./sbs/ai-report";

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1] ?? "";
};
const numeric = (name: string, fallback: string, min: number) => {
  const n = Number(option(name, fallback));
  if (!Number.isFinite(n) || n < min) throw new Error(`Invalid --${name}`);
  return n;
};
const watch = args.includes("--follow");
const target = option("npc", option("follow", "auto"));
const seconds = numeric("seconds", watch ? "90" : "20", 1), interval = numeric("interval", "1", 0.5);
if (interval > seconds) throw new Error("--interval must not exceed --seconds");
const tolerance = numeric("tolerance", "2", 0), hour = numeric("hour", "12", 0);
const seed = numeric("seed", "12345", 0), repeats = numeric("repeat", "1", 1);
const seeded = !args.includes("--unseeded") && (!watch || args.includes("--seed"));
if (!Number.isInteger(seed) || seed > 0xffffffff || !Number.isInteger(repeats)) throw new Error("--seed must be uint32 and --repeat a positive integer");
if (hour >= 24) throw new Error("--hour must be below 24");
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let original = new OriginalGame();
const port = new PortGame();
let server: ChildProcess | undefined;
const output = path.resolve(option("out", path.join(ROOT, "web", "sbs-sessions", `ai-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
mkdirSync(output, { recursive: true });
const runs: any[] = [];
const escape = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]!));
function save() {
  writeFileSync(path.join(output, "results.json"), JSON.stringify({ seconds, interval, tolerance, hour, seed: seeded ? seed : null, repeats, repeatability: repeatability(runs.filter(r => r.samples), tolerance), rngScope: "engine scripts and Location; other native modules excluded; walking algorithms and call order differ", runs }, null, 2));
  const sections = runs.map(run => `<h2>${escape(run.location)}</h2><p>${escape(run.error ?? run.entry)} ${run.follow ? " - Following " + escape(run.follow) : ""}</p>` + movementReport(run.samples ?? [], tolerance) + (run.samples ?? []).map((s: any) => `<details ${s.elapsed === 0 ? "open" : ""}><summary>${s.elapsed.toFixed(2)} seconds: ${s.rows.filter((r: any) => r.status !== "within tolerance").length} differences</summary><p>Original frame ${s.original.frame}; capture duration bound ${s.skewMs} ms</p><table><tr><th>Character</th><th>Original x,z,y (displacement)</th><th>Port x,z,y (displacement)</th><th>Distance</th><th>Result</th></tr>${s.rows.map((r: any) => `<tr class="${r.status === "within tolerance" ? "ok" : "diff"}"><td>${escape(r.id)}</td><td>${escape(r.original)} (${escape(r.originalDisplacement)})</td><td>${escape(r.port)} (${escape(r.portDisplacement)})</td><td>${r.distance?.toFixed(2) ?? "—"}</td><td>${escape(r.status)}</td></tr>`).join("")}</table></details>`).join("") + (run.screenshots ? `<div class="shots"><figure><figcaption>Original, end of observation</figcaption><img src="${run.index}-original.png"></figure><figure><figcaption>Port, end of observation</figcaption><img src="${run.index}-port.png"></figure></div>` : "")).join("");
  writeFileSync(path.join(output, "report.html"), `<!doctype html><meta charset="utf-8"><title>NPC AI comparison</title><style>body{font:15px system-ui;margin:30px;background:#171c23;color:#eee}table{border-collapse:collapse;width:100%}td,th{padding:5px;text-align:left;border-bottom:1px solid #444}.diff{color:#ffb397}details{margin:12px 0}.shots{display:flex}figure{width:50%;margin:5px}img{width:100%}</style><h1>NPC entry and movement comparison</h1><p>Coordinates: x,z,y in game units. Tolerance ${tolerance}. Samples use elapsed wall time after releasing both load holds. Integer telemetry and capture timing limit precision. Gameplay seed: ${seeded ? seed : "unseeded live view"}. Engine scripts and Location movement use separate MSVC streams. Matching seeds do not align different AI algorithms, draw order or simulation timing. A difference is evidence to inspect, not proof of an AI bug. Coverage: living, spawned NPCs in the tested fresh-game locations; no claim about other quest states.</p>${repeatabilityReport(runs.filter(r => r.samples), tolerance)}${sections}`);
}
async function both(command: string, ...values: (string | number | boolean)[]) {
  const result = await Promise.all([original.send(command, ...values.map(v => typeof v === "boolean" ? v ? "1" : "0" : String(v))), port.call(command, ...values)]);
  if (result.some(r => r !== "ok")) throw new Error(`${command}: ${JSON.stringify(result)}`);
}
async function seedBoth() {
  const result = spawnSync("python", [path.join(ROOT, "web/tools/sbs/seed-original.py"), String(original.pid), String(seed)], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`Original RNG seed failed: ${result.stderr}`);
  const metadata = JSON.parse(result.stdout);
  if (await port.call("seed", seed) !== "ok") throw new Error("Port RNG seed failed");
  return metadata;
}
async function main() {
  if (!await fetch("http://127.0.0.1:5180/").then(r => r.ok).catch(() => false)) {
    server = spawn(process.execPath, [path.join(ROOT, "web/node_modules/vite/bin/vite.js"), "--port", "5180", "--host", "127.0.0.1", "--strictPort"], { cwd: path.join(ROOT, "web"), stdio: "ignore", windowsHide: true });
    let up = false;
    for (let i = 0; i < 120; i++) {
      if (await fetch("http://127.0.0.1:5180/").then(r => r.ok).catch(() => false)) { up = true; break; }
      await wait(500);
    }
    if (!up) throw new Error("Vite did not start");
  }
  await port.start("http://127.0.0.1:5180/?sbs", 1040, 0, 1024, 768);
  const prepareHarness = (source: string) => {
    const harness = watch ? followHarness(source) : source;
    return harness.replace('string ppl = "";', 'string ppl = ""; string walkInfo = "";')
      .replace('ppl = ppl + Characters[c].id;', `ppl = ppl + Characters[c].id;
        if(CheckAttribute(&Characters[c], "chr_ai.tmpl.maxtime") && CheckAttribute(&Characters[c], "chr_ai.tmpl.state"))
        {
          walkInfo = walkInfo + Characters[c].id + "@" + Characters[c].chr_ai.tmpl + "," + Characters[c].chr_ai.tmpl.state + "," + Characters[c].chr_ai.tmpl.maxtime;
          if(CheckAttribute(&Characters[c], "chr_ai.tmpl.locator")) walkInfo = walkInfo + "," + Characters[c].chr_ai.tmpl.locator;
          walkInfo = walkInfo + ";";
        }`)
      .replace('s = s + "|people=" + ppl;', 's = s + "|people=" + ppl + "|walkInfo=" + walkInfo;');
  };
  const locations = await port.page.evaluate(() => {
    const table = [...(window as any).potc.table.values()] as any[];
    return table.filter(l => /^(port|town)$/i.test(l.attrs.str("type") ?? "") || /_(port|town)(_|$)/i.test(l.id)).map(l => {
      const incoming = table.flatMap(from => from.reloads.filter((r: any) => r.go.toLowerCase() === l.id.toLowerCase()).map((r: any) => r.emerge)).filter(Boolean);
      return { id: l.id as string, entries: [...new Set<string>(incoming)].sort() };
    }).sort((a, b) => a.id.localeCompare(b.id));
  });
  const requested = option("locations", watch ? "Oxbay_port" : "").split(",").filter(Boolean).map(s => s.toLowerCase());
  for (const id of requested) if (!locations.some(l => l.id.toLowerCase() === id)) throw new Error(`Unknown port/town: ${id}`);
  const selected = locations.filter(l => !requested.length || requested.includes(l.id.toLowerCase()));
  const entries = option("entries", "").split(",").filter(Boolean).map(s => s.toLowerCase());
  if (entries.length) for (const location of selected) location.entries = location.entries.filter(e => entries.includes(e.toLowerCase()));
  else if (watch) for (const location of selected) location.entries = location.entries.slice(0, 1);
  if (!selected.length) throw new Error("No port/town locations discovered");
  writeFileSync(path.join(output, "coverage.json"), JSON.stringify(locations, null, 2));
  for (const location of selected) for (const entry of location.entries) for (let repeat = 1; repeat <= repeats; repeat++) {
    const run: any = { index: runs.length, location: location.id, entry, repeat, seed: seeded ? seed : null, samples: [] };
    runs.push(run);
    console.log(`AI: ${location.id} via ${entry}`);
    try {
      // Reusing an active Storm session can initialize citizens before the new location
      // has locators, putting them in the script's 60-second missing-locator fallback.
      if (run.index) {
        original.stop();
        original = new OriginalGame();
      }
      await original.start(prepareHarness);
      console.log(tileGames(original.pid, port.pid));
      await port.call("holdloads", false);
      if (seeded) await port.call("seed", seed);
      await port.call("newgame");
      if (seeded) await seedBoth();
      if (await original.send("newgame") !== "ok") throw new Error("Original new game failed");
      await Promise.all([original.settled(), port.settled()]);
      await both("settime", hour);
      await both("holdloads", true);
      run.rng = seeded ? await seedBoth() : null;
      await both("sail", location.id, entry);
      const deadline = Date.now() + 60000;
      while (true) {
        const [o, p] = await Promise.all([original.look(), port.state()]);
        if (o.held && p.held && o.loc.toLowerCase() === location.id.toLowerCase() && p.loc.toLowerCase() === location.id.toLowerCase()) break;
        if (Date.now() > deadline) throw new Error("Both games did not hold at the requested entry");
        await wait(100);
      }
      const capture = async (elapsed: number) => {
        const start = Date.now();
        const [o, p] = await Promise.all([original.look(), port.state()]);
        if (o.loc.toLowerCase() !== location.id.toLowerCase() || p.loc.toLowerCase() !== location.id.toLowerCase()) throw new Error("Location changed during observation");
        if (run.samples.length && o.frame <= run.samples.at(-1).original.frame) throw new Error("Original telemetry stopped advancing");
        const rows = comparePeople(o.people, p.people, tolerance).map(row => {
          const initial = run.samples[0]?.rows.find((r: any) => r.id === row.id) ?? row;
          const delta = (now: number[] | null, before: number[] | null) => now && before ? now.map((v, i) => v - before[i]) : null;
          const originalDisplacement = delta(row.original, initial.original);
          const portDisplacement = delta(row.port, initial.port);
          return { ...row, originalDisplacement, portDisplacement,
            movementDifference: originalDisplacement && portDisplacement ? Math.hypot(...originalDisplacement.map((v, i) => v - portDisplacement[i])) : null };
        });
        run.samples.push({ elapsed, skewMs: Date.now() - start, original: o, port: p, rows, portRandom: await port.call("randomState") });
      };
      console.log(tileGames(original.pid, port.pid));
      await capture(0);
      await both("release");
      const start = Date.now();
      for (let t = interval; t <= seconds + 0.0001; t += interval) {
        await wait(Math.max(0, start + t * 1000 - Date.now()));
        await capture((Date.now() - start) / 1000);
        if (watch) {
          const sample = run.samples.at(-1);
          const common = sample.rows.filter((r: any) => r.original && r.port);
          if (!run.follow && target && target !== "auto" && !target.startsWith("--")) {
            run.follow = common.find((r: any) => r.id === target.toLowerCase())?.id;
            if (!run.follow) throw new Error("NPC absent from one or both games: " + target);
          }
          if (!run.follow) {
            const score = (r: any) => {
              const a = Math.hypot(...(r.originalDisplacement ?? []));
              const b = Math.hypot(...(r.portDisplacement ?? []));
              return Math.min(a, b) * 10 + a + b;
            };
            const best = common.sort((a: any, b: any) => score(b) - score(a))[0];
            if (best && (score(best) >= 10 || (t >= Math.min(3, seconds) && score(best) > 0))) run.follow = best.id;
          }
          if (run.follow && !run.tracking) {
            const id = sample.original.people.find((p: string) => p.split("@")[0].toLowerCase() === run.follow)?.split("@")[0];
            if (!id || /[{}\r\n]/.test(id)) throw new Error("Invalid follow target");
            console.log("Following " + id + " in both games");
            if (await original.send("watchnpc", id) !== "ok") throw new Error("Original follow failed");
            run.tracking = true;
          }
          if (run.tracking) {
            const tracked = common.find((r: any) => r.id === run.follow);
            if (!tracked) throw new Error("Lost follow target " + run.follow);
            await port.call("watchnpc", run.follow, sample.original.ay ?? 0,
              `${run.follow}  ·  ${sample.elapsed.toFixed(1)} s  ·  ${tracked.distance.toFixed(1)} units apart`);
          }
        }
      }
      if (watch && !run.tracking) throw new Error("No shared moving NPC found");
      await port.page.screenshot({ path: path.join(output, `${run.index}-port.png`) });
      const shot = spawnSync("python", [path.join(ROOT, "tools/gamectl.py"), "shot", path.join(output, `${run.index}-original.png`)], { encoding: "utf8", windowsHide: true });
      run.screenshots = shot.status === 0;
    } catch (error) { run.error = String(error); console.error(run.error); }
    if (watch && run.tracking) await Promise.all([original.send("watchnpc"), port.call("watchnpc", "", 0)]);
    save();
  }
  if (selected.some(l => !l.entries.length)) throw new Error("Some locations have no discovered entry; inspect coverage.json");
  const checks = repeatability(runs, tolerance).flatMap(r => r.sides);
  process.exitCode = runs.some(r => r.error) || checks.some(r => r.status === "incomplete") ? 2
    : checks.some(r => r.status === "differs") || runs.some(r => r.samples.some((s: any) => s.rows.some((r: any) => r.status !== "within tolerance"))) ? 1 : 0;
}
main().catch(error => { console.error(error); runs.push({ location: "Runner error", error: String(error) }); process.exitCode = 2; }).finally(async () => {
  save(); original.stop(); await port.stop(); server?.kill(); console.log(`Report: ${path.join(output, "report.html")}`);
});

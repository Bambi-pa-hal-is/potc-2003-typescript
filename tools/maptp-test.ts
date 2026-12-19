// Drives the original game only: pier -> sea -> world map -> mapsea to each island and back to the map.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { OriginalGame, ROOT } from "./sbs/original";

const orig = new OriginalGame();
const wait = (ms: number) => new Promise((d) => setTimeout(d, ms));
const front = () => spawnSync("python", [path.join(ROOT, "tools", "sbs_win.py"), "keepfront", "Storm Engine"], { encoding: "utf8" });
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
let keeper: NodeJS.Timeout | undefined;

async function until(what: string, ok: (s: Awaited<ReturnType<OriginalGame["look"]>>) => boolean, ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await orig.look();
    if (ok(s)) return s;
    await wait(500);
  }
  const s = await orig.look();
  throw new Error(`timed out waiting for ${what}: loc=${s.loc} sea=${s.sea} map=${s.map}`);
}

async function main() {
  const islands = process.argv.slice(2).length ? process.argv.slice(2) : ["Redmond", "FalaiseDeFleur", "IslaMuelle", "Douwesen", "Conceicao", "QuebradasCostillas", "KhaelRoa", "Oxbay"];
  log("starting the original");
  await orig.start();
  keeper = setInterval(front, 2000);
  log("newgame:", await orig.send("newgame"));
  await orig.settled(120000);
  log("god:", await orig.send("god", "1"));
  let s = await orig.settled();
  log("at", s.loc);
  log("tp to reload2:", await orig.send("tp", "reload", "reload2"));
  await wait(500);
  log("door reload2:", await orig.send("door", "reload2"));
  // leaving Oxbay at the start of the story goes straight to the world map
  s = await until("the sea or the map", (x) => x.sea || x.map);
  log(`left the pier: loc=${s.loc} sea=${s.sea} map=${s.map}`);
  await wait(10000);
  const results: string[] = [];
  for (const isl of islands) {
    if (!(await orig.look()).map) log("seamap:", await orig.send("seamap"));
    s = await until("the map", (x) => x.map && !!x.islands);
    await wait(3000);
    s = await orig.look();
    log(`on map, ship ${s.ship} over '${s.isle}'`);
    if ((process.env.MODE ?? "move") === "move") {
      const m = await orig.mapShipTo(isl);
      log(`mapShipTo ${isl}:`, m);
      if (m !== "ok") {
        results.push(`${isl}: FAIL (${m})`);
        continue;
      }
      await wait(3000);
      s = await orig.look();
      await wait(1500);
      s = await orig.look();
      log(`now ship ${s.ship} over '${s.isle}' sea=${s.sea}`);
      const key = isl.toLowerCase() === "falaisedefleur" ? "faledefler" : isl.toLowerCase();
      results.push(`${isl}: ${!s.sea && s.isle === key ? "PASS" : "FAIL"} ship=${s.ship} isle=${s.isle}`);
      continue;
    }
    const r = await orig.send("mapsea", isl);
    log(`mapsea ${isl}:`, r);
    if (r !== "ok") {
      results.push(`${isl}: FAIL (${r})`);
      continue;
    }
    s = await until(`the sea at ${isl}`, (x) => x.sea && !x.map);
    await wait(10000);
    s = await orig.look();
    log(`arrived: loc=${s.loc} sea=${s.sea}`);
    results.push(`${isl}: ok -> loc=${s.loc}`);
  }
  console.log("\nRESULTS\n" + results.join("\n"));
}

main()
  .catch((e) => console.error("FAILED:", e instanceof Error ? e.message : e))
  .finally(() => {
    clearInterval(keeper);
    orig.stop();
    process.exit(0);
  });

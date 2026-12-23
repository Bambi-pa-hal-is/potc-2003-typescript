import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, type OriginalGame } from "./original";
import type { PortGame } from "./port";

/** Reuse the AI comparison's two gameplay streams. The original helper checks
 * the test executable and module versions before touching the running game. */
export async function seedGames(seed: number, original?: OriginalGame, port?: PortGame) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Expected a uint32 gameplay seed");
  let metadata;
  if (original) {
    const result = spawnSync("python", [path.join(ROOT, "web/tools/sbs/seed-original.py"), String(original.pid), String(seed)],
      { encoding: "utf8", windowsHide: true });
    if (result.status !== 0) throw new Error(`Original RNG seed failed: ${result.error ?? result.stderr}`);
    metadata = JSON.parse(result.stdout);
    if (metadata.seed !== seed) throw new Error("Original RNG seed mismatch");
  }
  if (port && await port.call("seed", seed) !== "ok") throw new Error("Port RNG seed failed");
  return metadata;
}

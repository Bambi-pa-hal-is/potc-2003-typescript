import { createReadStream, existsSync, readdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Checkpoint } from "../src/net/starts";
import { STEPS } from "../tools/sbs/plan";

/** Every step a run has saved, in the story's order. The state before the step, or else the one taken on arriving at it. */
export function listCheckpoints(dir: string): Checkpoint[] {
  if (!existsSync(dir)) return [];
  const has = new Set(readdirSync(dir).filter((name) => existsSync(path.join(dir, name, "port.json"))));
  return STEPS.flatMap(({ title }, i) => {
    const id = `step-${String(i + 1).padStart(2, "0")}`;
    const found = [id, `${id}-arrived`].find((name) => has.has(name));
    return found ? [{ id: found, step: i + 1, title }] : [];
  });
}

/** `/checkpoints/` lists them, and `/checkpoints/<id>.json` is one, as a saved game. */
export function serveCheckpoints(dir: string): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const name = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    if (!name) return void res.end(JSON.stringify(listCheckpoints(dir)));
    const id = /^(step-\d+(?:-arrived)?)\.json$/.exec(name)?.[1];
    const file = id && path.join(dir, id, "port.json");
    if (!file || !existsSync(file)) {
      res.statusCode = 404;
      return void res.end();
    }
    createReadStream(file).pipe(res);
  };
}

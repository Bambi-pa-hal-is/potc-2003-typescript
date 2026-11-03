import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ScriptSyntaxError } from "../src/script/lexer";
import { parseScript } from "../src/script/parser";

const GAME_DIR =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(c|h)$/i.test(name)) yield full;
  }
}

let ok = 0;
let functions = 0;
let warnings = 0;
const failures: string[] = [];
const dir = path.join(GAME_DIR, "PROGRAM");
for (const file of walk(dir)) {
  const relative = path.relative(dir, file);
  if (relative === "ps.c") continue; // an unreferenced test file using a class syntax nothing else does
  try {
    const parsed = parseScript(readFileSync(file, "latin1"), relative);
    functions += parsed.functions.filter((f) => f.body).length;
    warnings += parsed.warnings.length;
    ok++;
  } catch (e) {
    if (!(e instanceof ScriptSyntaxError)) throw e;
    failures.push(e.message);
  }
}
console.log(`${ok} files parsed, ${failures.length} failed, ${functions} function bodies, ${warnings} tolerated syntax slips`);
for (const f of failures.slice(0, 25)) console.log(`  ${f}`);
process.exit(failures.length ? 1 : 0);

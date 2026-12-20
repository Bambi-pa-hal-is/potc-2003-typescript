/** Render existing telemetry without launching either game. */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { movementReport, repeatabilityReport } from "./sbs/ai-report";

const file = process.argv[2];
if (!file) throw new Error("Usage: npx tsx tools/ai-report.ts <results.json>");
const data = JSON.parse(readFileSync(file, "utf8"));
const escape = (v: unknown) => String(v ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const output = path.join(path.dirname(file), "movement.html");
writeFileSync(output, `<!doctype html><meta charset="utf-8"><title>NPC positions over time</title><style>body{font:15px system-ui;background:#171c23;color:#eee;margin:30px}table{border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #444;text-align:left}details{margin:18px 0}</style><h1>NPC positions over time</h1><p>Elapsed wall time after entry; integer position telemetry. Seed: ${escape(data.seed ?? "unseeded")}. Separate gameplay streams; AI algorithms and draw order can differ. Separation alone does not establish an AI bug.</p>${repeatabilityReport(data.runs.filter((r: any) => r.samples), data.tolerance)}${data.runs.map((r: any) => `<h2>${escape(r.location)} / ${escape(r.entry)}</h2>${r.error ? `<p>${escape(r.error)}</p>` : ""}${movementReport(r.samples ?? [], data.tolerance)}`).join("")}`);
console.log(output);

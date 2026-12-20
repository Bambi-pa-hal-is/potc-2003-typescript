export interface AiSample {
  elapsed: number;
  rows: { id: string; original: number[] | null; port: number[] | null; distance: number | null }[];
}
export function repeatability(runs: { location: string; entry: string; repeat?: number; error?: string; samples: AiSample[] }[], tolerance: number) {
  return runs.filter(r => (r.repeat ?? 1) > 1).map(run => {
    const first = runs.find(r => r.location === run.location && r.entry === run.entry && (r.repeat ?? 1) === 1);
    const sides = (["original", "port"] as const).map(side => {
      if (!first || first.error || run.error || !first.samples.length || first.samples.length !== run.samples.length) return { side, status: "incomplete", maxSeparation: null, missing: 0 };
      let maxSeparation = 0, missing = 0;
      run.samples.forEach((s, i) => {
        const prior = new Map(first.samples[i].rows.map(r => [r.id, r[side]]));
        const current = new Map(s.rows.map(r => [r.id, r[side]]));
        for (const id of new Set([...prior.keys(), ...current.keys()])) {
          const a = prior.get(id), b = current.get(id);
          if (!a && !b) continue;
          if (!a || !b) missing++;
          else maxSeparation = Math.max(maxSeparation, distance(a, b));
        }
      });
      return { side, status: missing || maxSeparation > tolerance ? "differs" : "within tolerance", maxSeparation, missing };
    });
    return { location: run.location, entry: run.entry, repeat: run.repeat, sides };
  });
}
export function repeatabilityReport(runs: Parameters<typeof repeatability>[0], tolerance: number) {
  const checks = repeatability(runs, tolerance);
  if (!checks.length) return "<p>Same-seed reproducibility has not been measured. Use --repeat 2.</p>";
  return `<h2>Same-seed repeats</h2><p>Each game is compared with its own first run at corresponding sample indices. Wall-time and frame timing can still differ.</p><table><tr><th>Entry / repeat</th><th>Game</th><th>Result</th><th>Maximum separation</th><th>Unmatched samples</th></tr>${checks.flatMap(c => c.sides.map(s => `<tr><td>${esc(c.location)} / ${esc(c.entry)} / ${c.repeat}</td><td>${s.side}</td><td>${s.status}</td><td>${s.maxSeparation?.toFixed(2) ?? "—"}</td><td>${s.missing}</td></tr>`)).join("")}</table>`;
}
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]!));
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

/** Preserve missing samples as gaps; never infer a path across a disappearance. */
export function trajectories(samples: AiSample[], tolerance: number) {
  const ids = [...new Set(samples.flatMap(s => s.rows.map(r => r.id)))].sort();
  return ids.map(id => {
    const points = samples.map(s => ({ time: s.elapsed, row: s.rows.find(r => r.id === id) }));
    const errors = points.filter(p => p.row?.distance != null);
    const length = (side: "original" | "port") => points.slice(1).reduce((sum, p, i) => {
      const a = points[i].row?.[side], b = p.row?.[side];
      return sum + (a && b ? distance(a, b) : 0);
    }, 0);
    return { id, points, originalTravel: length("original"), portTravel: length("port"),
      maxError: errors.length ? Math.max(...errors.map(p => p.row!.distance!)) : null,
      firstDivergence: points.find(p => p.row?.distance != null && p.row.distance > tolerance)?.time ?? null,
      missingSamples: points.filter(p => !p.row?.original || !p.row?.port).length };
  });
}

export function movementReport(samples: AiSample[], tolerance: number): string {
  if (!samples.length) return "<p>No trajectory samples captured.</p>";
  const lines = trajectories(samples, tolerance);
  const num = (n: number | null) => n == null ? "—" : n.toFixed(2);
  const rows = lines.map(l => `<tr><td>${esc(l.id)}</td><td>${num(l.originalTravel)}</td><td>${num(l.portTravel)}</td><td>${num(l.maxError)}</td><td>${l.firstDivergence == null ? "—" : num(l.firstDivergence) + " s"}</td><td>${l.missingSamples}</td></tr>`).join("");
  const charts = lines.map(l => {
    const positions = l.points.flatMap(p => [p.row?.original, p.row?.port].filter((v): v is number[] => !!v));
    if (!positions.length) return "";
    const minX = Math.min(...positions.map(p => p[0])) - 1, maxX = Math.max(...positions.map(p => p[0])) + 1;
    const minZ = Math.min(...positions.map(p => p[1])) - 1, maxZ = Math.max(...positions.map(p => p[1])) + 1;
    const scale = 240 / Math.max(maxX - minX, maxZ - minZ);
    const x = (n: number) => 35 + (n - minX) * scale, z = (n: number) => 275 - (n - minZ) * scale;
    const maxTime = Math.max(1, ...samples.map(s => s.elapsed));
    const maxError = Math.max(tolerance + 1, l.maxError ?? 0);
    const tx = (n: number) => 45 + n / maxTime * 480, ey = (n: number) => 265 - n / maxError * 225;
    const path = (side: "original" | "port", color: string) => {
      let active = false;
      const commands = l.points.map(p => {
        const pos = p.row?.[side];
        if (!pos) { active = false; return ""; }
        const command = `${active ? "L" : "M"}${x(pos[0])},${z(pos[1])}`;
        active = true; return command;
      }).join(" ");
      return `<path d="${commands}" fill="none" stroke="${color}" stroke-width="2"/>` + l.points.map(p => {
        const pos = p.row?.[side];
        return pos ? `<circle cx="${x(pos[0])}" cy="${z(pos[1])}" r="3" fill="${color}"><title>${esc(side)} ${num(p.time)}s: ${esc(pos)}</title></circle>` : "";
      }).join("");
    };
    let active = false;
    const errorPath = l.points.map(p => {
      const d = p.row?.distance;
      if (d == null) { active = false; return ""; }
      const command = `${active ? "L" : "M"}${tx(p.time)},${ey(d)}`;
      active = true; return command;
    }).join(" ");
    return `<details open><summary>${esc(l.id)} — maximum separation ${num(l.maxError)}</summary><div style="display:flex;flex-wrap:wrap;gap:12px"><svg role="img" aria-label="Overlaid top-down paths for ${esc(l.id)}" viewBox="0 0 320 310" style="width:320px;background:#232c37;color:white"><text x="12" y="20" fill="white">Top-down path: x / z</text>${path("original", "#62d5ff")}${path("port", "#ffc46b")}<text x="8" y="300" fill="white">x ${num(minX)}…${num(maxX)}; z ${num(minZ)}…${num(maxZ)}</text></svg><svg role="img" aria-label="Separation over time for ${esc(l.id)}" viewBox="0 0 560 310" style="width:560px;background:#232c37"><text x="15" y="20" fill="white">3D position separation over time</text><path d="M45,40V265H525" fill="none" stroke="#aaa"/><text x="5" y="45" fill="white">${num(maxError)}</text><text x="15" y="270" fill="white">0</text><text x="45" y="295" fill="white">0 seconds</text><text x="455" y="295" fill="white">${num(maxTime)} s</text><path d="M45,${ey(tolerance)}H525" stroke="#999" stroke-dasharray="5 4"/><path d="${errorPath}" fill="none" stroke="#ff8e9d" stroke-width="2"/>${l.points.map(p => p.row?.distance == null ? "" : `<circle cx="${tx(p.time)}" cy="${ey(p.row.distance)}" r="3" fill="#ff8e9d"><title>${num(p.time)}s: ${num(p.row.distance)} units</title></circle>`).join("")}</svg></div></details>`;
  }).join("");
  return `<h3>Positions over time</h3><p><span style="color:#62d5ff">Blue: original</span> · <span style="color:#ffc46b">Orange: port</span>. Hover a point for time and coordinates. Dashed line: ${tolerance}-unit tolerance. Path lengths sum distances between captured samples; missing samples break paths. These lengths underestimate movement between samples.</p><table><tr><th>Character</th><th>Original path length</th><th>Port path length</th><th>Maximum separation</th><th>First beyond tolerance</th><th>Missing samples</th></tr>${rows}</table>${charts}`;
}

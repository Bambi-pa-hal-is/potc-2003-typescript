/** Both existing bridges report id@x,z,y, truncated to whole game units. */
export function positions(people: string[]): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (const person of people) {
    const at = person.lastIndexOf("@");
    const xyz = person.slice(at + 1).split(",").map(Number);
    if (at < 1 || xyz.length !== 3 || !xyz.every(Number.isFinite)) throw new Error(`Invalid NPC telemetry: ${person}`);
    const id = person.slice(0, at).toLowerCase();
    if (result.has(id)) throw new Error(`Duplicate NPC identity: ${id}`);
    result.set(id, xyz);
  }
  return result;
}

export function comparePeople(original: string[], port: string[], tolerance: number) {
  const a = positions(original), b = positions(port);
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(id => {
    const original = a.get(id) ?? null, port = b.get(id) ?? null;
    const distance = original && port ? Math.hypot(...original.map((v, i) => v - port[i])) : null;
    return { id, original, port, distance, status: !original ? "extra in port" : !port ? "missing in port" : distance! > tolerance ? "position differs" : "within tolerance" };
  });
}

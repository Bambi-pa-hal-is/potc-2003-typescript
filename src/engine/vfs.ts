/** Game files, served read-only from the player's own install by the dev server. */
const cache = new Map<string, Promise<ArrayBuffer | null>>();

function normalise(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "");
}

export function gameFile(path: string): Promise<ArrayBuffer | null> {
  const key = normalise(path).toLowerCase();
  let hit = cache.get(key);
  if (!hit) {
    const url = `/game/${normalise(path).split("/").map(encodeURIComponent).join("/")}`;
    hit = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null));
    cache.set(key, hit);
  }
  return hit;
}

export async function gameText(path: string): Promise<string | null> {
  const buffer = await gameFile(path);
  return buffer ? new TextDecoder("latin1").decode(buffer) : null;
}

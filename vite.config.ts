import { spawn } from "node:child_process";
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

/** The retail install, read only. Override with POTC_GAME_DIR. */
export const GAME_DIR =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

const dirCache = new Map<string, Map<string, string>>();

function entries(dir: string): Map<string, string> {
  let map = dirCache.get(dir);
  if (!map) {
    map = new Map(readdirSync(dir).map((n) => [n.toLowerCase(), n]));
    dirCache.set(dir, map);
  }
  return map;
}

/** Game data mixes case freely and was written for Windows, so paths resolve case-insensitively. */
function resolveGamePath(relative: string): string | null {
  let current = GAME_DIR;
  for (const part of relative.split("/")) {
    if (!part || part === "." || part === "..") return null;
    try {
      const real = entries(current).get(part.toLowerCase());
      if (!real) return null;
      current = path.join(current, real);
    } catch {
      return null;
    }
  }
  return current;
}

/** Serves the player's own game files to the page, so nothing copyrighted enters this repository. */
function gameFiles(): Plugin {
  return {
    name: "potc-game-files",
    configureServer(server) {
      server.middlewares.use("/game/", (req, res) => {
        const relative = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/\\/g, "/").replace(/^\/+/, "");
        const file = resolveGamePath(relative);
        if (!file || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Cache-Control", "public, max-age=3600");
        createReadStream(file).pipe(res);
      });
      // The game's movies are WMV, which no browser plays. With ffmpeg on the machine they are converted as they are
      // watched, from the player's own install, and nothing is kept. Without it the request fails and the movie is skipped.
      server.middlewares.use("/video/", (req, res) => {
        const name = path.basename(decodeURIComponent((req.url ?? "").split("?")[0])).replace(/\.mp4$/i, "");
        const file = resolveGamePath(`RESOURCE/VIDEOS/${name}.wmv`);
        if (!file || !existsSync(file)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const ffmpeg = spawn("ffmpeg", ["-loglevel", "error", "-i", file, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"] });
        ffmpeg.stderr.resume(); // ignored outright, ffmpeg writes nothing at all on Windows
        ffmpeg.on("error", () => {
          res.statusCode = 404;
          res.end();
        });
        res.on("close", () => ffmpeg.kill());
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader("Cache-Control", "no-store");
        ffmpeg.stdout.pipe(res);
      });
      // The shirt images from tools/export-shirts.ts. They are made from a game texture, so like the game's own
      // files they stay out of the repository and the build. Never cached, so a saved edit shows on the next F6.
      server.middlewares.use("/shirts/", (req, res) => {
        const name = path.basename(decodeURIComponent((req.url ?? "").split("?")[0]));
        const file = path.join(import.meta.dirname, "shirts", name);
        if (!name.endsWith(".png") || !existsSync(file)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "no-store");
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [gameFiles()],
  server: { host: "127.0.0.1", port: 5180, strictPort: true },
});

import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { createServer as createVite } from "vite";
import { WebSocketServer } from "ws";
import { readRules } from "../src/net/rules";
import { Hall } from "./lobby";

/**
 * The game and its lobbies from one place: `npm run together`, then open the address it prints on each computer at home.
 * Everyone plays from this computer's own copy of the game. --port N for another port, --local to keep it to this computer.
 * It opens no way in from outside the home network by itself.
 */
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]) || 5190;
const local = args.includes("--local");
const root = path.join(import.meta.dirname, "..");

const rulesFile = path.join(import.meta.dirname, "rules.json");
let rules = readRules(null);
if (existsSync(rulesFile)) {
  try {
    rules = readRules(JSON.parse(readFileSync(rulesFile, "utf8")));
  } catch (e) {
    console.warn(`server/rules.json cannot be read, so the usual rules hold: ${e instanceof Error ? e.message : e}`);
  }
}

const http = createServer();
// No watching: a file saved while people play must not reload their game.
const vite = await createVite({ root, configFile: path.join(root, "vite.config.ts"), appType: "spa", server: { middlewareMode: true, hmr: { server: http }, watch: { ignored: ["**"] } }, cacheDir: path.join(root, "node_modules/.vite-together") });
http.on("request", vite.middlewares);

const hall = new Hall(rules);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
http.on("upgrade", (request, socket, head) => {
  if (request.headers["sec-websocket-protocol"]?.startsWith("vite-")) return; // the page's own tools, which Vite answers
  // Only pages this server gave out may talk to it, not any page open in the same browser.
  const from = request.headers.origin;
  const same = !from || (() => { try { return new URL(from).host === request.headers.host; } catch { return false; } })();
  if (new URL(request.url ?? "/", "http://x").pathname !== "/lobby" || !same) return void socket.destroy();
  sockets.handleUpgrade(request, socket, head, (ws) => {
    const line = hall.connect((message) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(message)));
    let answered = true;
    ws.on("pong", () => (answered = true));
    const pulse = setInterval(() => {
      if (!answered) {
        console.warn("lobby: a player's page has not answered for 10 s, and is let go");
        return ws.terminate(); // gone without a word: the others should not wait for them
      }
      answered = false;
      ws.ping();
    }, 10000);
    ws.on("message", (raw) => {
      try {
        line.receive(JSON.parse(String(raw)));
      } catch (e) {
        console.warn("lobby:", e instanceof Error ? e.message : e);
      }
    });
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      clearInterval(pulse);
      line.close();
    });
  });
});

http.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is taken: is it running already? Another one: npm run together -- --port ${port + 1}` : e.message);
  process.exit(1);
});
http.listen(port, local ? "127.0.0.1" : "0.0.0.0", () => {
  console.log(`Ready. On this computer: http://localhost:${port}/?together`);
  if (local) return;
  for (const list of Object.values(networkInterfaces())) {
    for (const at of list ?? []) if (at.family === "IPv4" && !at.internal) console.log(`On the others at home:  http://${at.address}:${port}/?together`);
  }
});

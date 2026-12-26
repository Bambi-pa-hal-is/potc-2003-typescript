import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { readRules, type Rules } from "../src/net/rules";
import { Hall } from "./lobby";

/** What a new lobby is played by: server/rules.json, or the usual rules without it. */
function usualRules(): Rules {
  const file = path.join(import.meta.dirname, "rules.json");
  if (!existsSync(file)) return readRules(null);
  try {
    return readRules(JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    console.warn(`server/rules.json cannot be read, so the usual rules hold: ${e instanceof Error ? e.message : e}`);
    return readRules(null);
  }
}

/** Where the others at home find this computer. */
export function homeAddresses(port: number): string[] {
  return Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((at) => at.family === "IPv4" && !at.internal).map((at) => `http://${at.address}:${port}`));
}

/**
 * The lobbies, answered at /lobby beside whatever else this server gives out: `npm run together` and the dev server both
 * have them. `addresses` is where others reach it, for the players to read; `other` gets what is not for the lobbies.
 */
export function attachLobbies(http: Pick<Server, "on">, addresses: string[], other?: (socket: Duplex) => void): Hall {
  const hall = new Hall(usualRules(), undefined, addresses);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  http.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (request.headers["sec-websocket-protocol"]?.startsWith("vite-")) return; // the page's own tools, which Vite answers
    if (new URL(request.url ?? "/", "http://x").pathname !== "/lobby") return other?.(socket);
    // Only pages this server gave out may talk to it, not any page open in the same browser.
    const from = request.headers.origin;
    const same = !from || (() => { try { return new URL(from).host === request.headers.host; } catch { return false; } })();
    if (!same) return void socket.destroy();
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
  return hall;
}

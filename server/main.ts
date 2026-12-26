import { createServer } from "node:http";
import path from "node:path";
import { createServer as createVite } from "vite";
import { attachLobbies, homeAddresses } from "./sockets";

/**
 * The game and its lobbies from one place: `npm run together`, then open the address it prints on each computer at home.
 * Everyone plays from this computer's own copy of the game. --port N for another port, --local to keep it to this computer.
 * It opens no way in from outside the home network by itself.
 */
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]) || 5190;
const local = args.includes("--local");
const root = path.join(import.meta.dirname, "..");

const http = createServer();
// No watching: a file saved while people play must not reload their game.
const vite = await createVite({ root, configFile: path.join(root, "vite.config.ts"), appType: "spa", server: { middlewareMode: true, hmr: { server: http }, watch: { ignored: ["**"] } }, cacheDir: path.join(root, "node_modules/.vite-together") });
http.on("request", vite.middlewares);

attachLobbies(http, local ? [] : homeAddresses(port), (socket) => socket.destroy());

http.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is taken: is it running already? Another one: npm run together -- --port ${port + 1}` : e.message);
  process.exit(1);
});
http.listen(port, local ? "127.0.0.1" : "0.0.0.0", () => {
  console.log(`Ready. On this computer: http://localhost:${port}/?together`);
  if (!local) for (const at of homeAddresses(port)) console.log(`On the others at home:  ${at}/?together`);
});

import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "./original";

export function tileGames(original: number, port: number | undefined) {
  if (!port) throw new Error("Missing browser process");
  return execFileSync("python", [path.join(ROOT, "web/tools/sbs/tile.py"), String(original), String(port)],
    { encoding: "utf8", windowsHide: true }).trim();
}

// Keep the NPC ahead of the actual view direction, including when the player turns the camera.
export function followHarness(source: string) {
  const command = 'if(cmd == "god")';
  if (!source.includes(command) || !source.includes("hnFrame++;")) throw new Error("Unsupported harness");
  return source.replace("void HarnessFrame()", `
string hnWatchId = "";
void HarnessWatch()
{
    if(hnWatchId == "") return;
    if(!HarnessLoc()) return;
    ref watcher = GetMainCharacter();
    ref watched = characterFromID(hnWatchId);
    float wx, wy, wz, wa;
    if(!GetCharacterPos(watched, &wx, &wy, &wz)) return;
    if(!GetCharacterAy(watcher, &wa)) return;
    float fx, fz, back, side, ax, ay, az;
    if(!GetCharacterPos(watcher, &ax, &ay, &az)) return;
    for(int attempt = 0; attempt < 8; attempt++)
    {
        back = 3.2 - 0.6 * makeint(attempt / 2);
        side = 1.15;
        if(attempt % 2 == 1) side = -1.15;
        fx = wx - back*sin(wa) + side*cos(wa);
        fz = wz - back*cos(wa) - side*sin(wa);
        if((ax-fx)*(ax-fx) + (az-fz)*(az-fz) < 0.04) return;
        if(CheckLocationPosition(loadedLocation, fx, wy, fz))
        {
            TeleportCharacterToPos(watcher, fx, wy, fz);
            return;
        }
    }
}
void HarnessFrame()`).replace("hnFrame++;", "hnFrame++; HarnessWatch();")
    .replace(command, 'if(cmd == "watchnpc") { hnWatchId = a1; return; }\r\n\t' + command);
}

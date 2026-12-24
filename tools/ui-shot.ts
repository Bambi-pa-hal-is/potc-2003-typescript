import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { DialogSession } from "../src/engine/dialog";
import { MemoryStore } from "../src/engine/savegame";
import { Obj } from "../src/script/vm";
import { parseFonts, parsePictures, UiRenderer, type OverlayView, type UiBackend } from "../src/ui/renderer";
import { Shops } from "../src/ui/shop";

/**
 * Draws interface screens to PNG on the CPU: one core, no browser, no window, so it is safe while
 * a game is being played. Usage: tsx tools/ui-shot.ts <out dir>
 */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const out = process.argv[2] ?? "shots";
mkdirSync(out, { recursive: true });
const W = 1280;
const H = 720;

function find(root: string, file: string): Buffer | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir);
}
const text = (root: string) => async (p: string) => find(root, p)?.toString("latin1") ?? null;

interface Tex {
  w: number;
  h: number;
  data: Uint8Array;
}

class SoftBackend implements UiBackend<Tex> {
  /** Stands in for the 3D view under the overlay. */
  sky = [0.45, 0.6, 0.72];
  readonly white: Tex = { w: 1, h: 1, data: new Uint8Array([255, 255, 255, 255]) };
  frame = new Float32Array(W * H * 3);

  resize(): void {}
  clear(transparent: boolean): void {
    const c = transparent ? this.sky : [0.01, 0.02, 0.08];
    for (let i = 0; i < this.frame.length; i += 3) {
      this.frame[i] = c[0];
      this.frame[i + 1] = c[1];
      this.frame[i + 2] = c[2];
    }
  }
  upload(w: number, h: number, data: Uint8Array): Tex {
    return { w, h, data };
  }
  quad(t: Tex, x: number[], y: number[], uv: number[], colors: number[][], gain: number): void {
    if (x[0] !== x[1] || y[0] !== y[2]) {
      // Turned pictures and wedges: two triangles, sampled by barycentric coordinates.
      const tri = (a: number, b: number, c: number) => {
        const area = (x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a]);
        if (Math.abs(area) < 1e-6) return;
        const left = Math.floor(Math.max(0, Math.min(x[a], x[b], x[c])));
        const right = Math.ceil(Math.min(W, Math.max(x[a], x[b], x[c])));
        const up = Math.floor(Math.max(0, Math.min(y[a], y[b], y[c])));
        const down = Math.ceil(Math.min(H, Math.max(y[a], y[b], y[c])));
        for (let py = up; py < down; py++) {
          for (let px = left; px < right; px++) {
            const qx = px + 0.5;
            const qy = py + 0.5;
            const wb = ((qx - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (qy - y[a])) / area;
            const wc = ((x[b] - x[a]) * (qy - y[a]) - (qx - x[a]) * (y[b] - y[a])) / area;
            const wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const u = uv[a * 2] * wa + uv[b * 2] * wb + uv[c * 2] * wc;
            const v = uv[a * 2 + 1] * wa + uv[b * 2 + 1] * wb + uv[c * 2 + 1] * wc;
            const tx = ((Math.floor(u * t.w) % t.w) + t.w) % t.w;
            const ty = ((Math.floor(v * t.h) % t.h) + t.h) % t.h;
            const o = (ty * t.w + tx) * 4;
            const col = colors[a];
            const alpha = (t.data[o + 3] / 255) * (col[0] / 255);
            const f = (py * W + px) * 3;
            for (let c2 = 0; c2 < 3; c2++) {
              const src = gain > 0 ? Math.min(1, (t.data[o + c2] / 255) * (col[c2 + 1] / 255) * gain) : col[c2 + 1] / 255;
              this.frame[f + c2] += (src - this.frame[f + c2]) * alpha;
            }
          }
        }
      };
      tri(0, 1, 2);
      tri(1, 3, 2);
      return;
    }
    const x0 = Math.floor(Math.max(0, Math.min(x[0], x[2])));
    const x1 = Math.ceil(Math.min(W, Math.max(x[0], x[2])));
    const y0 = Math.floor(Math.max(0, Math.min(y[0], y[1])));
    const y1 = Math.ceil(Math.min(H, Math.max(y[0], y[1])));
    for (let py = y0; py < y1; py++) {
      const b = (py + 0.5 - y[0]) / (y[1] - y[0]);
      if (b < 0 || b > 1) continue;
      for (let px = x0; px < x1; px++) {
        const a = (px + 0.5 - x[0]) / (x[2] - x[0]);
        if (a < 0 || a > 1) continue;
        const u = uv[0] + (uv[4] - uv[0]) * a;
        const v = uv[1] + (uv[3] - uv[1]) * b;
        const tx = ((Math.floor(u * t.w) % t.w) + t.w) % t.w;
        const ty = ((Math.floor(v * t.h) % t.h) + t.h) % t.h;
        const o = (ty * t.w + tx) * 4;
        const mix = (i: number) => {
          const top = colors[0][i] + (colors[2][i] - colors[0][i]) * a;
          const bottom = colors[1][i] + (colors[3][i] - colors[1][i]) * a;
          return (top + (bottom - top) * b) / 255;
        };
        const alpha = (t.data[o + 3] / 255) * mix(0);
        const f = (py * W + px) * 3;
        for (let c = 0; c < 3; c++) {
          const src = Math.min(1, (t.data[o + c] / 255) * mix(c + 1) * gain);
          this.frame[f + c] += (src - this.frame[f + c]) * alpha;
        }
      }
    }
  }
}

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(frame: Float32Array): Buffer {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    const row = y * (W * 3 + 1);
    for (let i = 0; i < W * 3; i++) raw[row + 1 + i] = Math.round(frame[y * W * 3 + i] * 255);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const session = new DialogSession(text(path.join(GAME, "PROGRAM")));
await session.init();
const common = find(GAME, "RESOURCE/INI/TEXTS/ENGLISH/common.ini")!.toString("latin1");
const { parseStrings } = await import("../src/engine/texts");
session.strings = parseStrings(common);
const shops = new Shops(session, text(GAME));
await shops.init();

const device = new SoftBackend();
const renderer = new UiRenderer(
  device,
  parseFonts(find(GAME, "RESOURCE/INI/fonts.ini")!.toString("latin1")),
  parsePictures(find(GAME, "RESOURCE/INI/INTERFACES/pictures.ini")!.toString("latin1")),
  async (p) => {
    const b = find(GAME, p);
    return b ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer : null;
  },
  (key) => session.strings.get(key.toLowerCase()) ?? key,
);

async function shot(name: string): Promise<void> {
  shops.ui.frame();
  renderer.draw(shops.ui, 0.016, W, H);
  await Promise.all(renderer.loading);
  renderer.draw(shops.ui, 0.016, W, H);
  writeFileSync(path.join(out, `${name}.png`), png(device.frame));
}

await shops.openStore(2);
await shot("store");
shops.ui.command("BUY_BUTTON", "click");
shops.ui.command("TRADEQUANTITY", "rightstep");
await shot("store-buy");
shops.ui.close();
const trader = new Obj().set("id", "trader").set("name", "Item").set("lastname", "Trader").set("index", 1);
for (const item of ["potion1", "potion2", "blade2", "pistol2", "cirass1"]) trader.set(`Items.${item}`, 3);
await shops.openItems(trader);
await shot("trader");
shops.ui.close();
session.player.set("FaceId", 16).set("Ship.HP", 250).set("Ship.SP", 100);
const prize = shops.fantom(shops.randomShip()!);
prize.set("Ship.Cargo.Goods.Rum", 40);
await shops.openRansack(prize);
await shot("ransack");
shops.ui.command("GOODS_BUTTON", "activate");
await shops.nextRansackScreen(prize);
await shot("ransack-goods");
shops.ui.command("GOODSLIST", "deactivate");
if (shops.ui.open) shops.ui.close();
await shops.openRansack(prize);
shops.ui.command("CREW_BUTTON", "activate");
await shops.nextRansackScreen(prize);
await shot("ransack-crew");
shops.ui.close();
const yard = new Obj().set("id", "yard").set("name", "David").set("lastname", "Fairweather");
session.addCharacter(yard);
yard.set("shipyard.ship1", session.vm.defines.get("ship_tartane") as number).set("shipyard.ship2", session.vm.defines.get("ship_lugger_england") as number);
await shops.openShipyard(yard);
await shot("shipyard");
shops.ui.command("SHIPSLIST", "activate");
await shot("shipyard-choose");
shops.ui.command("REPAIR_BUTTON", "activate");
await shot("shipyard-repair");
shops.ui.close();
shops.setLocation("Oxbay_tavern", "Oxbay");
await shops.openScreen("hirecrew");
await shot("hirecrew");
shops.ui.close();
await shops.openScreen("cannons");
await shot("cannons");
shops.ui.close();
const saveStore = new MemoryStore();
await saveStore.write({ name: "Oxbay Port", describe: "Oxbay Port@-1@-1@-1@-1@10:24  15.4.1630", time: "01.11.2026 22:10", size: 120000 }, "{}");
shops.store = saveStore;
await shops.openSaves(false);
await shot("load");
shops.ui.close();
for (const name of ["I_SELECTMENU", "I_CHARACTER", "I_SHIP", "I_SHIPHOLD", "I_ITEMS", "I_NATIONS", "I_TRADEBOOK", "I_QUESTBOOK", "I_PASSENGER"]) {
  await shops.openMenuScreen(name);
  await shot(name.toLowerCase());
  shops.ui.close();
}
await shops.openMenu(true);
await shot("menu");
console.log("menu:", shops.ui.current, [...session.vm.missing].slice(-12));


async function overlay(name: string, view: OverlayView): Promise<void> {
  renderer.drawOverlay(view, 0.5, W, H);
  await Promise.all(renderer.loading);
  renderer.drawOverlay(view, 0.5, W, H);
  writeFileSync(path.join(out, `${name}.png`), png(device.frame));
}
const hud = { portrait: "interfaces\\portraits\\64\\face_16.tga", health: 0.7, gun: 1, alarm: false, action: 1, prompt: "E  Oxbay town", message: "Your reputation has decreased to Neutral", labels: [{ text: "Oxbay", x: 0.6, y: 0.4 }] };
await overlay("hud", { dialog: null, hud });
for (const tex of ["indicators", "indicators_cannons_reload", "indicators_dark_and_center_ship", "compass", "small_cannons", "ships_16"]) {
  await overlay(`tex-${tex}`, { dialog: null, hud: { ...hud, portrait: `battle_interface\\${tex}.tga`, action: -1, labels: [], message: "", prompt: tex } });
}

await overlay("hud-board", {
  dialog: null,
  hud: {
    ...hud,
    action: -1,
    seaAction: 2,
    prompt: "",
    labels: [],
    shipIcon: { ...shops.shipIcon(session.player)!, hull: 0.8, sail: 0.6, crew: 0.5 },
    navigator: { yaw: 0.5, windAngle: 2, windSpeed: 11.5, speed: 7.4, speedRate: 12, cannonRange: 220, port: 1, starboard: 0.4, bow: 1, stern: 0.6, charge: 1, ships: [{ x: 150, z: 120, yaw: 2, dead: false }, { x: -100, z: 200, yaw: 0, dead: true }] },
  },
});
await overlay("dialog", {
  hud,
  dialog: {
    speaker: "Alan Milds",
    text: "Good day, Captain. Welcome to my store. We have a fine selection of goods at the best prices you will find anywhere on Oxbay, and I would be happy to show you what has come in on the latest ships.",
    links: ["I would like to see your wares.", "Do you have any items for sale?", "Goodbye."],
    selected: 1,
  },
});
console.log("written to", out);

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { dyeShirt, SHIRT_COLOURS } from "../src/engine/shirt";
import { parseTx } from "../src/formats/tx";

/**
 * Writes the player's texture to shirts/ as images to paint on: white.png, the original, and one per colour with the
 * code's dye as a start. The game uses these when they are there. Files already there are left alone, as they may
 * hold someone's work: pass --force to replace them.
 */
const GAME = process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";
const out = path.resolve(import.meta.dirname, "../shirts");
const force = process.argv.includes("--force");

function png(pixels: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = row + 1 + x * 4;
      raw[to] = pixels[from];
      raw[to + 1] = pixels[from + 1];
      raw[to + 2] = pixels[from + 2];
      raw[to + 3] = 255; // the model ignores alpha, and a browser would throw away the colour under a clear pixel
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const b = readFileSync(path.join(GAME, "RESOURCE/Textures/Characters/Blaze.tga.tx"));
const tx = parseTx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
const { data, width, height } = tx.mips[0];
mkdirSync(out, { recursive: true });

const write = (name: string, pixels: Uint8Array) => {
  const file = path.join(out, `${name}.png`);
  if (existsSync(file) && !force) return console.log(`kept    ${file}`);
  writeFileSync(file, png(pixels, width, height));
  console.log(`written ${file}`);
};
write("white", data);
for (const [name, colour] of Object.entries(SHIRT_COLOURS)) write(name, dyeShirt(data, width, height, colour));

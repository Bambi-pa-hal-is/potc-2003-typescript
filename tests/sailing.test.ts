import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DialogSession } from "../src/engine/dialog";
import { Helm, maxSpeedY, maxSpeedZ, sailForce, type ShipStats, type Wind } from "../src/engine/sailing";
import { parseFaces } from "../src/engine/texts";
import { islandAt, MapShip } from "../src/engine/worldmap";
import { parseGm } from "../src/formats/gm";
import { Shops } from "../src/ui/shop";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function find(root: string, file: string): Buffer | null {
  let dir = root;
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir);
}
const gm = (file: string) => {
  const b = find(GAME, file);
  if (!b) throw new Error(`no ${file}`);
  return parseGm(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};

const LUGGER: ShipStats = { speedRate: 16.8, turnRate: 60, capacity: 450, speedDependWeight: 0.3, turnDependWeight: 0.8, turnDependSpeed: 0, accelY: 12, brakeY: 8, accelZ: 6, brakeZ: 2 };
const astern: Wind = { angle: 0, speed: 20 };

describe("sail force", () => {
  it("is strongest before the wind and weakest into it", () => {
    const run = sailForce(0, astern);
    const reach = sailForce(Math.PI / 2, astern);
    const beat = sailForce(Math.PI, astern);
    expect(run).toBeGreaterThan(reach);
    expect(reach).toBeGreaterThan(beat);
    expect(beat).toBeGreaterThan(0);
  });

  it("matches the square sail rule at the ends", () => {
    expect(sailForce(0, astern, 1)).toBeCloseTo(1); // 0.4 + 0.6
    expect(sailForce(Math.PI, astern, 1)).toBeCloseTo(0.4);
  });

  it("treats port and starboard tacks alike", () => {
    expect(sailForce(1, astern)).toBeCloseTo(sailForce(-1, astern));
  });
});

describe("ship limits", () => {
  it("scales speed with wind and cargo, as Ship_UpdateParameters does", () => {
    expect(maxSpeedZ(LUGGER, { angle: 0, speed: 20 }, 0)).toBeCloseTo(16.8);
    expect(maxSpeedZ(LUGGER, { angle: 0, speed: 10 }, 0)).toBeCloseTo(8.4);
    expect(maxSpeedZ(LUGGER, { angle: 0, speed: 20 }, 450)).toBeCloseTo(16.8 * 0.7);
  });

  it("turns best at half sail", () => {
    const half = maxSpeedY(LUGGER, 0, 1, 0.5, 5);
    expect(half).toBeGreaterThan(maxSpeedY(LUGGER, 0, 1, 1, 5));
    expect(maxSpeedY(LUGGER, 0, 1, 1, 5)).toBeGreaterThan(maxSpeedY(LUGGER, 0, 1, 0, 5));
  });

  it("turns better with more skill and less cargo", () => {
    expect(maxSpeedY(LUGGER, 0, 10, 0.5, 5)).toBeGreaterThan(maxSpeedY(LUGGER, 0, 1, 0.5, 5));
    expect(maxSpeedY(LUGGER, 450, 1, 0.5, 5)).toBeLessThan(maxSpeedY(LUGGER, 0, 1, 0.5, 5));
  });
});

describe("the helm", () => {
  const sail = (h: Helm, seconds: number, rudder = 0) => {
    for (let i = 0; i < seconds * 60; i++) h.step(1 / 60, rudder, astern);
  };

  it("steps the sail order up and down", () => {
    const h = new Helm(LUGGER);
    h.sailUp();
    expect(h.sail).toBe(0.5);
    h.sailUp();
    h.sailUp();
    expect(h.sail).toBe(1);
    h.sailDown();
    h.sailDown();
    h.sailDown();
    expect(h.sail).toBe(0);
  });

  it("gathers way under sail and carries it after furling", () => {
    const h = new Helm(LUGGER);
    h.sail = 1;
    sail(h, 30);
    expect(h.speed).toBeGreaterThan(10);
    expect(h.z).toBeGreaterThan(50);
    expect(h.x).toBeCloseTo(0);
    const moving = h.speed;
    h.sail = 0;
    sail(h, 1);
    expect(h.speed).toBeGreaterThan(0);
    expect(h.speed).toBeLessThan(moving);
    sail(h, 60);
    expect(h.speed).toBeLessThan(0.1);
  });

  it("does not move with no sail set", () => {
    const h = new Helm(LUGGER);
    sail(h, 10);
    expect(h.speed).toBe(0);
    expect(h.z).toBe(0);
  });

  it("answers the helm, then steadies when it is let go", () => {
    const h = new Helm(LUGGER);
    h.sail = 0.5;
    sail(h, 10, 1);
    expect(h.yaw).toBeGreaterThan(0.05);
    const turning = h.rotate;
    sail(h, 10, 0);
    expect(Math.abs(h.rotate)).toBeLessThan(Math.abs(turning));
  });

  it("stays put aground", () => {
    const h = new Helm(LUGGER);
    h.sail = 1;
    h.aground = true;
    sail(h, 10);
    expect(h.speed).toBe(0);
  });
});

describe("the game's ship and island data", () => {
  let shops: Shops;

  beforeAll(async () => {
    const text = (root: string) => async (p: string) => find(root, p)?.toString("latin1") ?? null;
    const session = new DialogSession(text(path.join(GAME, "PROGRAM")));
    await session.init();
    shops = new Shops(session, text(GAME));
    await shops.init();
  });

  it("gives the player the lugger from Ships_init.c", () => {
    expect(shops.ship()).toMatchObject({ model: "Lugger1", sailing: 1, stats: { ...LUGGER, accelY: 2 } }); // the script divides Y by 6
  });

  it("finds Oxbay with its ports and files", () => {
    const island = shops.island("Oxbay")!;
    expect(island.folder).toBe("islands/Oxbay");
    expect(island.reloads.find((r) => r.go === "Oxbay_port")).toMatchObject({ name: "reload_2", emerge: "reload2", radius: 200 });
    expect(find(GAME, `RESOURCE/MODELS/${island.folder}/${island.model}.gm`)).not.toBeNull();
    const groups = new Set(gm(`RESOURCE/MODELS/${island.folder}/${island.locators}.gm`).labels.map((l) => l.groupName.toLowerCase()));
    expect(groups.has("reload")).toBe(true);
    expect(groups.has("reload_2")).toBe(true);
  });

  it("knows every island, so doors to the sea work everywhere", () => {
    for (const id of ["Oxbay", "Redmond", "Conceicao", "FalaiseDeFleur", "IslaMuelle", "Douwesen"]) {
      expect(shops.island(id), id).not.toBeNull();
    }
    expect(shops.island("Oxbay_port")).toBeNull();
  });

  it("has a model for every part the lugger names, and sails to hang", () => {
    const dir = "RESOURCE/MODELS/Ships/Lugger1";
    let sails = 0;
    const visit = (file: string) => {
      const model = gm(`${dir}/${file}.gm`);
      const groups = new Map<string, number>();
      for (const l of model.labels) {
        if (/^sail\d/i.test(l.name)) groups.set(l.groupName, (groups.get(l.groupName) ?? 0) + 1);
        if (l.groupName.toLowerCase() === "geometry" && !/^path$/i.test(l.name)) visit(`lugger1_${l.name.toLowerCase()}`);
      }
      sails += groups.size;
    };
    visit("lugger1");
    expect(sails).toBeGreaterThanOrEqual(5);
  });

  it("has a berth for the ship in Oxbay's port", () => {
    const groups = new Set(gm("RESOURCE/MODELS/Locations/Town_Oxbay/Port/OXport_l.gm").labels.map((l) => l.groupName.toLowerCase()));
    expect(groups.has("ships")).toBe(true);
  });
});

describe("the world map", () => {
  const still = { forward: false, back: false, left: false, right: false };
  const run = (ship: MapShip, seconds: number, c = still) => {
    for (let i = 0; i < seconds * 30; i++) ship.step(1 / 30, c);
  };

  it("keeps going after one press of W, and S takes her out of it and astern", () => {
    const ship = new MapShip(0, 0, 0);
    ship.step(1 / 30, { ...still, forward: true });
    run(ship, 10);
    expect(ship.speed).toBeGreaterThan(15);
    expect(ship.z).toBeGreaterThan(100);
    const z = ship.z;
    run(ship, 3, { ...still, back: true });
    expect(ship.goForward).toBe(false);
    expect(ship.speed).toBeLessThan(0);
    expect(ship.speed).toBeGreaterThanOrEqual(-10); // held at -8, with this frame's thrust on top
    run(ship, 10, { ...still, back: true });
    expect(ship.z).toBeLessThan(z);
    run(ship, 5);
    expect(Math.abs(ship.speed)).toBeLessThan(0.01); // with neither key she drifts to a stop
  });

  it("steers while A or D is held and straightens after", () => {
    const ship = new MapShip(0, 0, 0);
    run(ship, 2, { ...still, right: true });
    expect(ship.yaw).toBeGreaterThan(0.2);
    const yaw = ship.yaw;
    run(ship, 5);
    expect(ship.yaw).toBeLessThan(yaw + 1);
    expect(ship.turn).toBeCloseTo(0, 1);
  });

  it("stays inside the edge of the world", () => {
    const ship = new MapShip(990, 0, Math.PI / 2);
    ship.goForward = true;
    run(ship, 5);
    expect(ship.x).toBe(1000);
  });

  it("rocks without leaving its heading", () => {
    const ship = new MapShip(0, 0, 1);
    let most = 0;
    for (let i = 0; i < 300; i++) {
      ship.step(1 / 30, still);
      most = Math.max(most, Math.abs(ship.pitch));
    }
    expect(most).toBeGreaterThan(0.05);
    expect(most).toBeLessThanOrEqual(0.1);
    expect(ship.yaw).toBe(1);
  });

  it("stops at a coast", () => {
    const ship = new MapShip(0, 0, 0);
    ship.goForward = true;
    run(ship, 5);
    ship.collide();
    expect(ship.speed).toBe(0);
    expect(ship.goForward).toBe(false);
  });

  it("finds the nearest island whose waters the ship is in", () => {
    const islands = [
      { id: "A", label: "A", x: 0, z: 0, radius: 100, centreX: 0, centreZ: 0, kRadius: 0.75 },
      { id: "B", label: "B", x: 150, z: 0, radius: 100, centreX: 150, centreZ: 0, kRadius: 0.75 },
    ];
    expect(islandAt(islands, 90, 0)?.id).toBe("B");
    expect(islandAt(islands, 40, 0)?.id).toBe("A");
    expect(islandAt(islands, 500, 0)).toBeNull();
  });

  it("measures an island's waters from its centre, not from its own sea's origin", () => {
    // Isla Muelle as worldmap_init.c has it: position.x, z and rx, rz lie 80 apart (WorldMap.dll 0x10009848 uses x, z)
    const muelle = [{ id: "IslaMuelle", label: "Isla Muelle", x: -669.1, z: -70.5, radius: 185, centreX: -590, centreZ: -80, kRadius: 0.75 }];
    expect(islandAt(muelle, -484.5, -114.5)?.id).toBe("IslaMuelle");
    expect(islandAt(muelle, -830, -70)).toBeNull();
  });
});

describe("the game's map and faces", () => {
  it("lays out the islands from wdmInitWorldMap, each one a real island", async () => {
    const text = (root: string) => async (p: string) => find(root, p)?.toString("latin1") ?? null;
    const session = new DialogSession(text(path.join(GAME, "PROGRAM")));
    await session.init();
    const shops = new Shops(session, text(GAME));
    await shops.init();
    const islands = await shops.mapIslands();
    expect(islands.find((i) => i.id === "Oxbay")).toMatchObject({ label: "Oxbay", x: 263.9, z: -6.2, radius: 130 });
    expect(islands.length).toBeGreaterThanOrEqual(8);
    for (const i of islands) expect(shops.island(i.id), i.id).not.toBeNull();
  });

  it("gives Nathaniel his face from the model table, and has an image for every face", () => {
    const faces = parseFaces(find(GAME, "PROGRAM/Characters/characters_init.c")!.toString("latin1"));
    expect(faces.get("blaze")).toBe(16);
    expect(faces.get("bocman3")).toBe(2);
    expect(faces.size).toBeGreaterThan(30);
    for (const face of new Set(faces.values())) {
      expect(find(GAME, `RESOURCE/Textures/Interfaces/portraits/128/face_${face}.tga.tx`), String(face)).not.toBeNull();
    }
  });
});

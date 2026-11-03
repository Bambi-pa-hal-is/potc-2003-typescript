import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { applySkills, ATTACK_DISTANCE, bladeHit, blockSeconds, bodyOnLine, fightLevel, gunHit, gunHitChance, gunReloadSeconds, hitExperience, inAttackArc, makeFighter, npcRates, piercingChance, reputationLoss } from "../src/engine/combat";
import { PlayerAlarm } from "../src/engine/alarm";
import { DialogSession } from "../src/engine/dialog";
import { parseStrings } from "../src/engine/texts";
import { applyPatchActions } from "../src/engine/patchActions";
import { distanceFade, lightTravel, shadowReach, stepShading, takesShadow, type V3 } from "../src/engine/shadows";
import { parseAliases, parseSchemes, schemesFor } from "../src/engine/sound";
import { parseAni } from "../src/formats/an";
import { Obj, Vm } from "../src/script/vm";

const GAME =
  process.env.POTC_GAME_DIR ?? "C:\\Program Files (x86)\\Bethesda Softworks\\Pirates of the Caribbean";

function read(file: string): string | null {
  let dir = path.join(GAME, "PROGRAM");
  for (const part of file.replace(/\\/g, "/").split("/")) {
    const hit = existsSync(dir) ? readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    if (!hit) return null;
    dir = path.join(dir, hit);
  }
  return readFileSync(dir, "latin1");
}

describe("script VM", () => {
  const run = (source: string, call = "Main") => {
    const vm = new Vm();
    vm.load(source, "test.c");
    return vm.entry(call);
  };

  it("does arithmetic the way the engine does", () => {
    expect(run(`int Main() { return 7 / 2; }`)).toBe(3);
    expect(run(`float Main() { return 7.0 / 2; }`)).toBe(3.5);
    expect(run(`string Main() { return "a" + 1 + "b"; }`)).toBe("a1b");
  });

  it("runs loops, switches on strings and fallthrough", () => {
    expect(run(`int Main() { int t = 0; for (int i = 0; i < 5; i++) { if (i == 3) continue; t += i; } return t; }`)).toBe(7);
    expect(
      run(`int Main() { int r = 0; switch ("b") { case "a": r = 1; break; case "b": r = 2; case "c": r = r + 10; break; default: r = 99; } return r; }`),
    ).toBe(12);
  });

  it("compares strings without regard to case, as iEquals does", () => {
    expect(run(`int Main() { switch ("exit") { case "Exit": return 1; } return 0; }`)).toBe(1);
    expect(run(`int Main() { if ("Meeting" == "meeting") return 1; return 0; }`)).toBe(1);
    expect(run(`int Main() { if ("a" != "A") return 1; return 0; }`)).toBe(0);
  });

  it("treats a computed attribute name as a path", () => {
    expect(run(`object o; string Main() { o.a.b = "x"; string p = "a.b"; string r = o.(p); return r; }`)).toBe("x");
  });

  it("keeps attributes as strings on a tree, reached through refs", () => {
    expect(
      run(`object o; string Main() { ref r; makeref(r, o); r.a.b = 5; aref x; makearef(x, o.a); return x.b + "!"; }`),
    ).toBe("5!");
  });

  it("records calls with nothing behind them and keeps going", () => {
    const vm = new Vm();
    vm.load(`int Main() { NotPorted(1); return 4; }`, "test.c");
    expect(vm.entry("Main")).toBe(4);
    expect(vm.missing.get("NotPorted")).toBe(1);
  });

  it("stops a runaway loop instead of hanging", () => {
    expect(() => run(`void Main() { while (true) { } }`)).toThrow(/too long/);
  });
});

describe("the game's own dialogs", () => {
  let session: DialogSession;

  beforeAll(async () => {
    session = new DialogSession(async (p) => read(p));
    await session.init();
  });

  const npc = (file: string) =>
    new Obj()
      .set("id", "t")
      .set("name", "Olyver")
      .set("lastname", "Blaxter")
      .set("sex", "man")
      .set("quest.meeting", "0")
      .set("Dialog.Filename", file);

  it("greets you with real text and answers", async () => {
    const line = await session.start(npc("Oxbay citizen_dialog.c"));
    expect(line!.text).toContain("Olyver Blaxter");
    expect(line!.links.length).toBeGreaterThan(0);
    expect(line!.links[0].text).toContain("Nathaniel");
  });

  it("moves through answers and closes on the script's exit", async () => {
    const first = await session.start(npc("Oxbay citizen_dialog.c"));
    const second = session.choose(first!.links[0].go);
    expect(second!.text.length).toBeGreaterThan(0);
    expect(second!.text).not.toBe(first!.text);
    expect(session.choose("exit")).toBeNull();
  });

  it("leaves through an exit link when the script spells it Exit", async () => {
    await session.start(npc("Alistair Garcilaso_dialog.c"));
    expect(session.choose("exit")).toBeNull();
  });

  it("restores the shipped text table when returning to a dialog", async () => {
    const session = new DialogSession(async (p) => read(p));
    await session.init();
    session.vm.native("rand", () => 0);
    const citizen = "Oxbay citizen_dialog.c";
    const first = await session.start(npc(citizen));
    session.choose("exit");
    await session.start(npc("Alistair Garcilaso_dialog.c"));
    session.choose("exit");
    expect(await session.start(npc(citizen))).toEqual(first);
    session.choose("exit");
  });

  it("remembers meeting someone, as the script stores it on the character", async () => {
    const person = npc("Oxbay citizen_dialog.c");
    const first = await session.start(person);
    session.choose(first!.links[0].go);
    session.choose("exit");
    expect(person.get("quest.meeting")).not.toBe("0");
  });
});

describe("how NPCs fight", () => {
  it("attacks and parries more as it gets better", () => {
    const novice = npcRates(makeFighter(40, 40, 0));
    const master = npcRates(makeFighter(40, 40, 10));
    expect(novice).toEqual({ attack: 0.3, defence: 0.008, fire: 0.001, canFire: false });
    expect(master.attack).toBeCloseTo(1);
    expect(master.defence).toBeCloseTo(0.088);
    expect(master.fire).toBeCloseTo(0.061);
    expect(master.canFire).toBe(true);
  });

  it("will not fire at fencing level 1 or below", () => {
    expect(npcRates(makeFighter(40, 40, 1)).canFire).toBe(false);
    expect(npcRates(makeFighter(40, 40, 2)).canFire).toBe(true);
  });
});

describe("perks and experience in a fight", () => {
  const sword = { damageMin: 20, damageMax: 20 };
  const fighter = (perks: string[] = [], rank = 1) => ({ ...makeFighter(1000, 1000, 5), blade: sword, rank, perks: new Set(perks) });
  const never = () => 0.999;
  const always = () => 0;

  it("Rush adds half the damage", () => {
    expect(bladeHit(fighter(["Rush"]), fighter(), false, 1, never).raw).toBe(30);
  });

  it("defence perks take from it, the best one only", () => {
    expect(bladeHit(fighter(), fighter(["BasicDefense"]), false, 1, never).raw).toBe(18);
    expect(bladeHit(fighter(), fighter(["BasicDefense", "AdvancedDefense"]), false, 1, never).raw).toBe(16);
    expect(bladeHit(fighter(), fighter(["SwordplayProfessional"]), false, 1, never).raw).toBe(12);
  });

  it("a critical adds by the enemy's rank, and only with the perk", () => {
    const enemy = fighter([], 10);
    const hit = bladeHit(fighter(["CriticalHit"]), enemy, false, 1, always);
    expect(hit.critical).toBe(true);
    expect(hit.damage).toBe(20 + 20 + 10 * 1.5);
    expect(bladeHit(fighter(), fighter([], 10), false, 1, always).critical).toBe(false);
  });

  it("a professional breaks a quarter of the blocks a plain fighter cannot", () => {
    const a = fighter();
    a.piercing = a.block = 0;
    const b = { ...a };
    expect(piercingChance(a, b, 1)).toBe(0);
    expect(bladeHit({ ...a, perks: new Set(["SwordplayProfessional"]) }, { ...b }, true, 1, () => 0.2).damage).toBeGreaterThan(0);
  });

  it("guns: Gunman and the professional shoot straighter and load quicker", () => {
    const plain = fighter();
    expect(gunHitChance(fighter(["Gunman"]), 0.5) - gunHitChance(plain, 0.5)).toBeCloseTo(0.1);
    expect(gunHitChance(fighter(["GunProfessional"]), 0.5) - gunHitChance(plain, 0.5)).toBeCloseTo(0.25);
    expect(gunReloadSeconds(fighter(["GunProfessional"]))).toBeCloseTo(gunReloadSeconds(plain) / 1.5);
  });

  it("pays by the two ranks, more for a kill, and nothing against an unarmed target", () => {
    const hit = { damage: 10, killed: false, raw: 10, critical: false };
    expect(hitExperience(fighter(), fighter(), hit, true)).toBe(5);
    expect(hitExperience(fighter([], 1), fighter([], 11), hit, true)).toBeGreaterThan(hitExperience(fighter([], 11), fighter([], 1), hit, true));
    expect(hitExperience(fighter(), fighter(), { ...hit, killed: true }, true)).toBeGreaterThan(5);
    expect(hitExperience(fighter(), fighter(), { ...hit, killed: true }, false)).toBe(0);
  });
});

describe("fight rules", () => {
  const steady = () => 0.5;

  it("reads fight level as skill over ten", () => {
    expect(fightLevel(makeFighter(40, 40, 5))).toBe(0.5);
    expect(fightLevel(makeFighter(40, 40, 99))).toBe(1);
  });

  it("scales damage by the skill gap, harder upward than downward", () => {
    const strong = makeFighter(40, 40, 10);
    const weak = makeFighter(40, 40, 0);
    expect(applySkills(strong, weak, 10)).toBe(30);
    expect(applySkills(weak, strong, 10)).toBe(5);
  });

  it("deals blade1's damage on an open hit", () => {
    const a = makeFighter(40, 40, 1);
    const b = makeFighter(40, 40, 1);
    expect(bladeHit(a, b, false, 1, steady).damage).toBe(13); // 10 + 5 * 0.5, rounded
    expect(b.hp).toBe(27);
  });

  it("stops equal fighters' blocked hits, as piercing cancels block", () => {
    const a = makeFighter(40, 40, 1);
    const b = makeFighter(40, 40, 1);
    expect(piercingChance(a, b, 1)).toBe(0);
    expect(bladeHit(a, b, true, 1, () => 0.999).damage).toBe(0);
  });

  it("lets 30% through when a skilled blow pierces a block", () => {
    const a = makeFighter(40, 40, 10);
    const b = makeFighter(40, 40, 0);
    expect(bladeHit(a, b, true, 1, () => 0).damage).toBe(Math.trunc(10 * 3 * 0.3 + 0.5));
  });

  it("always hits with the pistol up close, and less far away", () => {
    const a = makeFighter(40, 40, 1);
    expect(gunHitChance(a, 0.95)).toBe(1);
    expect(gunHitChance(a, 0.1)).toBeLessThan(gunHitChance(a, 0.6));
  });

  it("deals pistol1's damage", () => {
    const b = makeFighter(80, 80, 1);
    expect(gunHit(makeFighter(40, 40, 1), b, 1, steady).damage).toBe(38);
  });

  it("kills at zero health", () => {
    const b = makeFighter(5, 40, 1);
    expect(bladeHit(makeFighter(40, 40, 1), b, false, 1, steady).killed).toBe(true);
    expect(b.hp).toBe(0);
  });

  it("holds an NPC block for DoFightBlock's time, longer for weak fighters", () => {
    expect(blockSeconds(makeFighter(40, 40, 10), () => 0)).toBeCloseTo(0.8);
    expect(blockSeconds(makeFighter(40, 40, 10), () => 1)).toBeCloseTo(1.05);
    expect(blockSeconds(makeFighter(40, 40, 0), () => 1)).toBeCloseTo(4.35);
  });

  it("reaches 2.4 m in a 60 degree arc either side of the facing", () => {
    expect(inAttackArc(0, 0, 0, 0, ATTACK_DISTANCE - 0.1)).toBe(true);
    expect(inAttackArc(0, 0, 0, 0, ATTACK_DISTANCE + 0.1)).toBe(false);
    expect(inAttackArc(0, 0, 0, 0, -1)).toBe(false);
    expect(inAttackArc(0, 0, 0, 1.5, 0.5)).toBe(false);
    expect(inAttackArc(0, 0, 0, 0.5, 1.5)).toBe(true);
  });
});


describe("the player's standing", () => {
  it("stays on for 35 seconds after the last contact, as the group relation does", () => {
    const alarm = new PlayerAlarm();
    alarm.raise();
    alarm.update(34.9);
    expect(alarm.active).toBe(true);
    alarm.update(0.2);
    expect(alarm.active).toBe(false);
    expect(alarm.level).toBeCloseTo(0.298, 3);
  });

  it("costs nothing to fight someone armed, and 1 or 4 otherwise", () => {
    expect(reputationLoss(true, true)).toBe(0);
    expect(reputationLoss(false, false)).toBe(-1);
    expect(reputationLoss(false, true)).toBe(-4);
  });

  it("runs the script's reputation rule and logs a new title", async () => {
    const session = new DialogSession(async (p) => read(p));
    await session.init();
    session.strings = parseStrings(readFileSync(path.join(GAME, "RESOURCE/INI/TEXTS/ENGLISH/common.ini"), "latin1"));
    const log: string[] = [];
    session.onLog = (text) => log.push(text);
    session.player.set("reputation", 41);
    session.changeReputation(-1);
    expect(session.player.get("reputation")).toBe("40");
    session.player.set("reputation", 11);
    session.changeReputation(-4);
    expect(session.player.get("reputation")).toBe("7");
    expect(log.at(-1)).toBe("Your reputation has decreased to Horror of High Seas");
    session.player.set("reputation", 2);
    session.changeReputation(-4);
    expect(session.player.get("reputation")).toBe("1");
  });
});

describe("the patch's clip changes", () => {
  const man = () => {
    const ani = parseAni(readFileSync(path.join(GAME, "RESOURCE/animation/man.ani"), "latin1"));
    applyPatchActions(ani, "man");
    return ani;
  };

  it("holds the raised pistol frames before Shot's Fire event", () => {
    const aim = man().actions.get("aim")!;
    expect(aim).toMatchObject({ start: 3131, end: 3132, rate: 0.01, loop: true }); // Fire is 3133
  });

  it("fires at once with ShotFast", () => {
    const fast = man().actions.get("shotfast")!;
    expect(fast.start).toBe(3132);
    expect(fast.loop).toBe(false);
    expect(fast.events.find((e) => e.name === "Fire")!.frame).toBe(3133);
  });

  it("speeds the jump clip to fit the patch's air time", () => {
    expect(man().actions.get("jump")!.rate).toBe(1.85);
  });
});


describe("sound data", () => {
  const ini = (f: string) => readFileSync(path.join(GAME, "RESOURCE/INI", f), "latin1");

  it("resolves every sound the combat and footstep code plays", () => {
    const aliases = parseAliases(ini("ALIASES/sound_alias.ini"));
    const used = ["step_wood", "step_sand", "step_stone", "step_grass", "step_ground", "sword_wind", "sword_out", "sword_sh", "sword_inbody", "blade", "man_hit", "woman_hit", "man_attack", "woman_attack", "dead", "dead_wom", "body", "pistol_shot", "pistol_out", "jump", "clothes", "swiming"];
    for (const name of used) expect(aliases.get(name)?.files.length, name).toBeGreaterThan(0);
  });

  it("points at files that exist", () => {
    const aliases = parseAliases(ini("ALIASES/sound_alias.ini"));
    const f = aliases.get("step_stone")!;
    expect(f.files).toHaveLength(3);
    expect(f.volume).toBe(0.75);
    const file = path.join(GAME, "RESOURCE/Sounds", f.files[0].file.replace(/\\/g, "/"));
    expect(existsSync(file)).toBe(true);
  });

  it("reads scheme channels as a delay range and a volume", () => {
    const schemes = parseSchemes(ini("sound_scheme.ini"));
    expect(schemes.get("land")![0]).toMatchObject({ sound: "NATURE\\wind.wav", min: 9, max: 13, volume: 0.78, loop: false });
    expect(schemes.get("seashore_weather")![0].loop).toBe(true);
  });

  it("maps location types as sound.c does", () => {
    const music = parseAliases(ini("ALIASES/music_alias.ini"));
    for (const type of ["port", "town", "jungle", "cave", "tavern", "shop", "residence", "church", "jail"]) {
      const { music: name } = schemesFor(type);
      expect(music.has(name!), type).toBe(true);
    }
    expect(music.has("music_bitva")).toBe(true);
  });
});

describe("character shadows, from Shadow::Realize", () => {
  it("never lets the sun sit lower than the engine allows", () => {
    expect(lightTravel([0, 1, 0])).toEqual([-0, -1, -0]);
    const low = lightTravel([1, 0.1, 0]);
    expect(low[1] / Math.hypot(low[0], low[2])).toBeCloseTo(-0.6 / 0.995, 1);
  });

  it("searches a sphere round where the ground was hit", () => {
    const down: V3 = [0, -1, 0];
    expect(shadowReach([0, 2, 0], down, 0.02)).toEqual({ center: [0, 0, 0], radius: 2 });
    expect(shadowReach([0, 2, 0], down, 0.5).radius).toBeCloseTo(5);
    expect(shadowReach([0, 2, 0], down, 2)).toEqual({ center: [0, -2, 0], radius: 8 });
  });

  it("fades out in the shade of a building, but not entirely", () => {
    expect(stepShading(1, 0, 0.5)).toBe(0.5);
    expect(stepShading(0.3, 0, 1)).toBe(0.2);
    expect(stepShading(0.5, 1, 0.1)).toBe(1);
    expect(stepShading(0.2, 0.6, 0.1)).toBeCloseTo(0.6);
  });

  it("blends away between 8 and 16 metres", () => {
    expect(distanceFade(5)).toBe(1);
    expect(distanceFade(12)).toBe(0.5);
    expect(distanceFade(17)).toBeNull();
  });

  it("takes only polygons with the camera, the light and the model on one side", () => {
    const a: V3 = [0, 0, 0];
    const b: V3 = [0, 0, 1];
    const c: V3 = [1, 0, 0];
    const above: V3 = [0, 5, 0];
    const below: V3 = [0, -5, 0];
    expect(takesShadow(a, b, c, above, above, above)).toBe(true);
    expect(takesShadow(a, b, c, below, above, above)).toBe(false);
    expect(takesShadow(a, b, c, above, above, below)).toBe(false);
  });
});

describe("the pistol's aim", () => {
  const camera = { x: 0, y: 2.5, z: -4 };
  const ahead = (y: number) => {
    const length = Math.hypot(y, 1);
    return { x: 0, y: y / length, z: 1 / length };
  };

  it("hits the body the line of the crosshair passes through", () => {
    const hit = bodyOnLine(camera, ahead(-0.08), [{ x: 0, y: 0, z: 6 }], 40);
    expect(hit.index).toBe(0);
    expect(hit.distance).toBeGreaterThan(9);
  });

  it("misses over a head, under the feet and to the side", () => {
    expect(bodyOnLine(camera, ahead(0.1), [{ x: 0, y: 0, z: 6 }], 40).index).toBe(-1);
    expect(bodyOnLine(camera, ahead(-0.4), [{ x: 0, y: 0, z: 6 }], 40).index).toBe(-1);
    expect(bodyOnLine(camera, ahead(-0.08), [{ x: 0.6, y: 0, z: 6 }], 40).index).toBe(-1);
  });

  it("stops at the nearest of two in line, and at its reach", () => {
    const bodies = [{ x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: 6 }];
    expect(bodyOnLine(camera, ahead(-0.08), bodies, 40).index).toBe(1);
    expect(bodyOnLine(camera, ahead(-0.08), [{ x: 0, y: 0, z: 6 }], 5).index).toBe(-1);
  });

  it("does not shoot backwards", () => {
    expect(bodyOnLine(camera, ahead(0), [{ x: 0, y: 1, z: -9 }], 40).index).toBe(-1);
  });

  it("reloads in the pistol's eight seconds, faster with skill", () => {
    expect(gunReloadSeconds(makeFighter(40, 40, 0))).toBe(8);
    expect(gunReloadSeconds(makeFighter(40, 40, 10))).toBeCloseTo(6.4);
  });
});
